import '../test-utils/test-env.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { exportSmartsheetWorkbook, withSmartsheetAttachments } from './wecom-doc-service.js';

type ToolCall = { name: string; args: Record<string, unknown> };

describe('exportSmartsheetWorkbook', { concurrency: false }, () => {
  const calls: ToolCall[] = [];
  let invoke: Parameters<typeof exportSmartsheetWorkbook>[0];

  function mockCli(handler: (call: ToolCall) => Record<string, unknown>) {
    calls.length = 0;
    invoke = async (name, args) => {
      calls.push({ name, args });
      return handler({ name, args });
    };
  }

  async function loadWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    return wb;
  }

  it('exports only entries whose type is smartsheet', async () => {
    mockCli((call) => {
      if (call.name === 'smartsheet.sheets.list') {
        return {
          errcode: 0,
          sheets: [
            { sheet_id: 'S1', title: 'Data', type: 'smartsheet' },
            { sheet_id: 'S2', title: 'A Doc', type: 'document' },
          ],
        };
      }
      if (call.name === 'smartsheet.fields.list') {
        return { errcode: 0, fields: [{ field_id: 'f1', field_title: 'Name', field_type: 'FIELD_TYPE_TEXT' }] };
      }
      if (call.name === 'smartsheet.records.list') {
        return { errcode: 0, records: [{ record_id: 'r1', values: { f1: 'Alice' } }], has_more: false };
      }
      throw new Error(`unexpected tool ${call.name}`);
    });

    const buffer = await exportSmartsheetWorkbook(invoke, 'DOC1');
    const wb = await loadWorkbook(buffer);
    assert.deepStrictEqual(wb.worksheets.map((w) => w.name), ['Data']);
  });

  it('sends key_type CELL_VALUE_KEY_TYPE_FIELD_ID on record calls', async () => {
    mockCli((call) => {
      if (call.name === 'smartsheet.sheets.list') {
        return { errcode: 0, sheets: [{ sheet_id: 'S1', title: 'Data', type: 'smartsheet' }] };
      }
      if (call.name === 'smartsheet.fields.list') {
        return { errcode: 0, fields: [{ field_id: 'f1', field_title: 'Name' }] };
      }
      return { errcode: 0, records: [], has_more: false };
    });

    await exportSmartsheetWorkbook(invoke, 'DOC1');
    const recordCall = calls.find((c) => c.name === 'smartsheet.records.list');
    assert.ok(recordCall);
    assert.strictEqual(recordCall.args.key_type, 'CELL_VALUE_KEY_TYPE_FIELD_ID');
  });

  it('paginates records by cursor (the API ignores offset)', async () => {
    // The WeCom smartsheet.records.list API ignores `offset` and advances only
    // via the opaque `cursor` seeded from a prior response's `next_cursor`.
    // A mock that keyed off `offset` masked a hang where the export re-fetched
    // page 1 up to SMARTSHEET_MAX_PAGES times. See data/paulinexu regression.
    const page1 = Array.from({ length: 1000 }, (_, i) => ({
      record_id: `r${i}`,
      values: { f1: `Name ${i}` },
    }));
    const page2 = [{ record_id: 'r1000', values: { f1: 'Last' } }];
    let noCursorCalls = 0;

    mockCli((call) => {
      if (call.name === 'smartsheet.sheets.list') {
        return { errcode: 0, sheets: [{ sheet_id: 'S1', title: 'Data', type: 'smartsheet' }] };
      }
      if (call.name === 'smartsheet.fields.list') {
        return { errcode: 0, fields: [{ field_id: 'f1', field_title: 'Name' }] };
      }
      // records: real API ignores offset; only the cursor advances the page.
      const cursor = call.args.cursor;
      if (!cursor) {
        noCursorCalls += 1;
        if (noCursorCalls > 1) {
          throw new Error('offset pagination bug: records re-queried without advancing the cursor');
        }
        return { errcode: 0, records: page1, has_more: true, next_cursor: 'CURSOR_1' };
      }
      if (cursor === 'CURSOR_1') {
        return { errcode: 0, records: page2, has_more: false };
      }
      throw new Error(`unexpected cursor ${String(cursor)}`);
    });

    const buffer = await exportSmartsheetWorkbook(invoke, 'DOC1');
    const wb = await loadWorkbook(buffer);
    const ws = wb.getWorksheet('Data');
    assert.ok(ws);
    // header + 1001 records
    assert.strictEqual(ws.rowCount, 1002);
    const recordCalls = calls.filter((c) => c.name === 'smartsheet.records.list');
    assert.strictEqual(recordCalls.length, 2);
    assert.strictEqual(recordCalls[1].args.cursor, 'CURSOR_1');
  });

  it('maps cell types and flattens complex values', async () => {
    mockCli((call) => {
      if (call.name === 'smartsheet.sheets.list') {
        return { errcode: 0, sheets: [{ sheet_id: 'S1', title: 'Mixed', type: 'smartsheet' }] };
      }
      if (call.name === 'smartsheet.fields.list') {
        return {
          errcode: 0,
          fields: [
            { field_id: 'f1', field_title: 'Count', field_type: 'FIELD_TYPE_NUMBER' },
            { field_id: 'f2', field_title: 'Owner', field_type: 'FIELD_TYPE_USER' },
          ],
        };
      }
      return {
        errcode: 0,
        records: [{ record_id: 'r1', values: { f1: 7, f2: [{ user_id: 'u1', name: 'Alice' }] } }],
        has_more: false,
      };
    });

    const buffer = await exportSmartsheetWorkbook(invoke, 'DOC1');
    const wb = await loadWorkbook(buffer);
    const ws = wb.getWorksheet('Mixed');
    assert.ok(ws);
    assert.strictEqual(ws.getRow(2).getCell(1).value, 7);
    assert.strictEqual(ws.getRow(2).getCell(2).value, 'Alice');
  });

  it('rejects non-advancing cursors instead of exporting incomplete data', async () => {
    mockCli(({ name }) => name === 'smartsheet.sheets.list'
      ? { sheets: [{ sheet_id: 's', type: 'smartsheet' }] }
      : { fields: [], has_more: true, next_cursor: 'stuck' });
    await assert.rejects(exportSmartsheetWorkbook(invoke, 'DOC1'), /cursor/);
  });

  it('uploads each cell attachment once with the official URL format', async () => {
    mockCli(({ name }) => ({ url: 'https://example.com/' + name }));
    const values = { image: [{ image_path: 'photo.png' }], file: [{ file_path: 'report.pdf' }] };
    const result = await withSmartsheetAttachments(invoke, { docid: 'DOC1', records: [{ values }, { values }] });
    assert.equal(calls.length, 2);
    assert.deepEqual((result.records as {values: unknown}[])[0].values, {
      image: [{ title: 'photo.png', imageUrl: 'https://example.com/smartsheet.images.upload' }],
      file: [{ title: 'report.pdf', fileUrl: 'https://example.com/smartsheet.files.upload' }],
    });
  });
});

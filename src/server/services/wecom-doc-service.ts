import path from 'node:path';
import { buildSmartsheetWorkbook, type SmartsheetData } from './smartsheet-workbook.js';

type Params = Record<string, unknown>;
type Invoke = (method: string, params: Params) => Promise<Params>;

function objects(input: unknown): Params[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw new Error('Unexpected smartsheet data');
  return input.filter(item => item && typeof item === 'object');
}

// Both field and record lists use opaque cursors. Fail rather than deliver a
// truncated workbook if the server stops advancing.
async function list(invoke: Invoke, resource: 'fields' | 'records', params: Params) {
  const rows: Params[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const response = await invoke(`smartsheet.${resource}.list`, { ...params, ...(cursor ? { cursor } : {}) });
    rows.push(...objects(response[resource]));
    if (response.has_more === false || (!response.has_more && !response.next_cursor)) return rows;
    if (typeof response.next_cursor !== 'string' || !response.next_cursor || seen.has(response.next_cursor)) {
      throw new Error('Invalid smartsheet pagination cursor');
    }
    cursor = response.next_cursor;
    seen.add(cursor);
  }
  throw new Error('Smartsheet pagination limit exceeded');
}

export async function exportSmartsheetWorkbook(invoke: Invoke, docid: string): Promise<Buffer> {
  const response = await invoke('smartsheet.sheets.list', { docid });
  const sheets: SmartsheetData[] = [];
  for (const sheet of objects(response.sheets)) {
    if (sheet.type !== 'smartsheet' || !sheet.sheet_id) continue;
    const params = { docid, sheet_id: sheet.sheet_id };
    const fields = (await list(invoke, 'fields', { ...params, limit: 1000 })).map(f => ({
      fieldId: String(f.field_id ?? f.field_title), title: String(f.field_title ?? f.title ?? ''),
      type: typeof f.field_type === 'string' ? f.field_type : undefined,
    }));
    // Official records.list requires limit * column_count < 10000.
    const limit = Math.min(1000, Math.floor(9999 / Math.max(fields.length, 1)));
    const records = await list(invoke, 'records', { ...params, key_type: 'CELL_VALUE_KEY_TYPE_FIELD_ID', limit });
    sheets.push({
      title: String(sheet.title ?? ''),
      fields,
      records: records.map(record => (record.values ?? record.field_values ?? {}) as Params),
    });
  }
  if (!sheets.length) throw new Error('未找到可导出的智能表格');
  return buildSmartsheetWorkbook(sheets);
}

// Retain automatic upload for local image/file cells. Official CLI returns
// URLs, and records.add/update accept imageUrl/fileUrl inside values.
export async function withSmartsheetAttachments(invoke: Invoke, input: Params): Promise<Params> {
  const params = structuredClone(input);
  const uploads = new Map<string, string>();
  for (const record of objects(params.records)) {
    for (const cell of Object.values(record.values ?? {})) {
      for (const item of objects(Array.isArray(cell) ? cell : [cell])) {
        for (const key of ['image_path', 'file_path']) {
          const file = item[key];
          if (typeof file !== 'string') continue;
          const cacheKey = key + ':' + file;
          const image = key === 'image_path';
          if (!uploads.has(cacheKey)) {
            const { url } = await invoke(image ? 'smartsheet.images.upload' : 'smartsheet.files.upload',
              { docid: params.docid, file_path: file });
            if (typeof url !== 'string' || !url) throw new Error('企微上传未返回附件 URL');
            uploads.set(cacheKey, url);
          }
          item[image ? 'imageUrl' : 'fileUrl'] = uploads.get(cacheKey);
          item.title ??= path.basename(file);
          delete item[key];
        }
      }
    }
  }
  return params;
}

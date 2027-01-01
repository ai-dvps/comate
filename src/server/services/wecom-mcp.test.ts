import '../test-utils/test-env.js';
import { afterEach, beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { store } from '../storage/sqlite-store.js';
import { botService } from './bot-service.js';
import { sessionCapabilityService as capabilities } from './session-capability-service.js';
import { wecomBotService } from './wecom-bot-service.js';
import { createWecomMcpRouter } from './wecom-mcp.js';
import { wecomOfficialCli } from './wecom-official-cli.js';

let root: string, botId: string, workspaceId: string, sessionId: string, token: string, base: string;
let server: Server;
let onApproval: (tool: string) => void;

function participant(name: string) {
  const user = store.createBotUser({
    botId, channelId: store.getBotChannelByKey(botId, 'wecom')!.id,
    channelUserId: 'enc-' + name, plaintextUserId: name, roleId: store.getBotRoleByKey(botId, 'normal')!.id,
  });
  const session = store.createLocalSession(workspaceId, 'test', undefined, undefined, 'wecom', undefined, botId);
  store.addUserSession(workspaceId, session.id, user.id);
  store.setActiveUserSession(user.id, session.id);
  return session.id;
}

beforeEach(async () => {
  store.resetData();
  root = await mkdtemp(path.join(tmpdir(), 'wecom-mcp-'));
  workspaceId = (await store.create({ name: 'test', folderPath: root })).id;
  botId = store.createBot({ name: 'test', activeWorkspaceId: workspaceId }).id;
  botService.updateChannelSettings(botId, 'wecom', { enabled: true, botId: 'official', botSecret: 'fixture-secret' });
  sessionId = participant('alice');
  token = capabilities.mintForSession({ sessionId, botId, workspaceId, kind: 'wecom', audiences: ['wecom-mcp'] }).token;
  onApproval = () => {};
  const app = express();
  app.use('/mcp/wecom', createWecomMcpRouter(async (id, tool) => {
    assert.equal(id, sessionId);
    onApproval(tool);
  }));
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp/wecom/`;
});

afterEach(async () => {
  capabilities.revokeKind(sessionId, 'wecom');
  server.close();
  await rm(root, { recursive: true, force: true });
});

async function post(name?: string, args = {}, session = sessionId, bearer = token, origin?: string) {
  const response = await fetch(base + session, {
    method: 'POST', headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      Authorization: 'Bearer ' + bearer, ...(origin && { Origin: origin }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: name ? 'tools/call' : 'tools/list',
      params: name ? { name, arguments: args } : {} }),
  });
  const line = (await response.text()).split('\n').find(s => s.startsWith('data:'));
  const result = line && JSON.parse(line.slice(5)).result;
  return { status: response.status, result, text: result?.content?.[0]?.text };
}

it('rejects cross-session, wrong audience, origin, revoked and disabled bot requests', async () => {
  const task = capabilities.mintForSession({ sessionId, botId: null, workspaceId, kind: 'task', audiences: ['browser-mcp'] });
  assert.equal((await post(undefined, {}, participant('bob'))).status, 401);
  assert.equal((await post(undefined, {}, sessionId, task.token)).status, 401);
  assert.equal((await post(undefined, {}, sessionId, token, 'https://example.org')).status, 403);
  botService.updateChannelSettings(botId, 'wecom', { enabled: false });
  assert.equal((await post()).status, 404);
  capabilities.revokeKind(sessionId, 'wecom');
  assert.equal((await post()).status, 401);
});

it('discovers the pinned official CLI without login and rejects method and write smuggling', async () => {
  const { result } = await post();
  assert.deepEqual(result.tools.map((t: { name: string }) => t.name).sort(),
    ['current_user', 'discover', 'execute', 'export_excel', 'query', 'send', 'send_file']);
  const { text } = await post('discover', { name: 'contact' });
  assert.match(text, /contact.users.search/);
  assert.match((await post('discover', { name: 'contact.users.search' })).text, /keywords/);
  const nested = await post('discover', { name: 'smartsheet.records.add', definition: 'OaRecordParam' });
  assert.ok(JSON.parse(nested.text).parameters.properties.values);
  for (const method of ['auth.init', '--version', 'message.aibot.send', 'doc.create', 'disk.files.download']) {
    assert.equal((await post('query', { method, params: {} })).result.isError, true);
  }
});

it('binds the real bot credentials and passes structured arguments to the official runner', async t => {
  const invoke = t.mock.method(wecomOfficialCli, 'invoke', async () => ({ users: ['fixture'] }));
  const params = { keywords: ['someone'] };
  const response = await post('query', { method: 'contact.users.search', params });
  assert.deepEqual(JSON.parse(response.text), { users: ['fixture'] });
  const [ctx, method, input] = invoke.mock.calls[0].arguments;
  assert.equal(ctx.botId, 'official');
  assert.equal(ctx.botSecret, 'fixture-secret');
  assert.equal(method, 'contact.users.search');
  assert.deepEqual(input, params);
});

it('enforces per-bot CLI service limits before approval, during approval and for exports', async t => {
  const invoke = t.mock.method(wecomOfficialCli, 'invoke', async () => ({}));
  const config = botService.getChannelSettings(botId).wecom!;
  function restrict() {
    botService.updateChannelSettings(botId, 'wecom', { ...config, disabledServices: ['contact', 'smartsheet'] });
  }
  const contact = { method: 'contact.users.search', params: { keywords: ['person'] } };
  onApproval = restrict;
  assert.equal((await post('query', contact)).result.isError, true);
  onApproval = () => {};
  const services = JSON.parse((await post('discover')).text);
  assert.equal(services.some((service: { name: string }) => service.name === 'contact'), false);
  assert.equal((await post('discover', { name: 'contact.users.search' })).result.isError, true);
  assert.equal((await post('export_excel', { docid: 'fixture' })).result.isError, true);
  assert.equal((await post('execute', { method: 'smartsheet.records.add', params: {} })).result.isError, true);
  assert.equal((await post('query', contact)).result.isError, true);
  assert.equal(invoke.mock.callCount(), 0);
  botService.updateChannelSettings(botId, 'wecom', config);
  await post('query', contact);
  assert.equal(invoke.mock.callCount(), 1);
});

it('uses the authenticated sender, sends to self and queues cross-user messages', async t => {
  const send = t.mock.method(wecomBotService, 'sendDirectMessage', async () => {});
  const bob = participant('bob');
  assert.deepEqual(JSON.parse((await post('current_user', { sessionId: bob })).text), { userId: 'alice' });
  assert.equal(JSON.parse((await post('send', { message: 'hello' })).text).sent, true);
  assert.deepEqual(send.mock.calls[0].arguments, [workspaceId, 'enc-alice', 'hello', botId]);
  const queued = JSON.parse((await post('send', { message: 'hi', toUser: 'bob' })).text);
  assert.equal(queued.sent, false);
  assert.equal(store.getProactiveMessage(queued.entryId)?.senderSessionId, sessionId);
  assert.equal(store.getProactiveMessage(queued.entryId)?.recipientEncryptedUserId, 'enc-bob');
  assert.match((await post('send', { message: 'hi', toUser: 'unknown' })).text, /recipient_not_resolved/);
  assert.equal(send.mock.callCount(), 1);
});

it('exports every sheet into the bound user directory and refuses symlink redirects', async t => {
  t.mock.method(wecomOfficialCli, 'invoke', async (_ctx: unknown, method: string) => {
    if (method === 'smartsheet.sheets.list') return { sheets: [{ type: 'smartsheet', title: 'Report', sheet_id: 'test1' }] };
    if (method === 'smartsheet.fields.list') return { fields: [{ field_id: 'field1', field_title: 'Name' }] };
    return { records: [{ values: { field1: 'hello' } }] };
  });
  const response = await post('export_excel', { docid: 'example-id' });
  const file = JSON.parse(response.text);
  assert.equal(path.dirname(file.filePath), path.join('data', 'alice'));
  const bytes = await readFile(path.join(root, file.filePath));
  assert.equal(bytes.length, file.bytes);
  assert.equal(bytes.toString('ascii', 0, 2), 'PK');
  if (process.platform !== 'win32') {
    await rm(path.join(root, 'data/alice'), { recursive: true });
    await mkdir(path.join(root, 'data/bob'));
    await symlink('bob', path.join(root, 'data/alice'));
    assert.equal((await post('export_excel', { docid: 'example-id' })).result.isError, true);
  }
});

it('checks approvals and revocation at dispatch even on direct HTTP requests', async t => {
  const send = t.mock.method(wecomBotService, 'sendDirectMessage', async () => {});
  onApproval = () => { throw new Error('denied'); };
  assert.match((await post('send', { message: 'hi' })).text, /denied/);
  onApproval = () => { capabilities.revokeKind(sessionId, 'wecom'); };
  assert.equal((await post('send', { message: 'hi' })).result.isError, true);
  assert.equal(send.mock.callCount(), 0);
});

it('denies file escapes and enforces sender isolation even for another recipient', async t => {
  const send = t.mock.method(wecomBotService, 'sendFile', async () => {});
  participant('bob');
  await mkdir(path.join(root, 'data', 'bob'), { recursive: true });
  await writeFile(path.join(root, 'data/bob/report.txt'), 'private');
  await writeFile(path.join(root, 'shared.txt'), 'public');
  await writeFile(path.join(root, '.env'), 'private');
  const files = ['data/bob/report.txt', '../secret', 'missing', '.env'];
  if (process.platform !== 'win32') {
    await symlink('data/bob/report.txt', path.join(root, 'link'));
    files.push('link');
  }
  for (const filePath of files) {
    assert.equal((await post('send_file', { filePath, toUser: 'bob' })).result.isError, true);
  }
  assert.equal(JSON.parse((await post('send_file', { filePath: 'shared.txt' })).text).sent, true);
  assert.equal(send.mock.callCount(), 1);
});

import '../test-utils/test-env.js';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { sha256Hex } from '../utils/sha256.js';
import { wecomNameFromIdentity, WecomOfficialCli, type WecomCliContext } from './wecom-official-cli.js';

it('extracts only the bot name tied to the expected ID, never the operator or fallback prose', () => {
  const bot = '机器人身份：\n名字： 客服 A · 值班 🤖 \nID：aib123';
  const operator = '授权用户身份：\n名字：管理员\nID：user123';
  const context = '<extra_identity_context>\n' + bot + '\n' + operator + '\n</extra_identity_context>';
  assert.equal(wecomNameFromIdentity(context, 'aib123'), '客服 A · 值班 🤖');
  assert.equal(wecomNameFromIdentity(bot.replaceAll('：', ': ').replaceAll('\n', '\r\n'), 'aib123'), '客服 A · 值班 🤖');
  assert.equal(wecomNameFromIdentity(context, 'user123'), undefined);
  assert.equal(wecomNameFromIdentity(operator, 'user123'), undefined);
  for (const malformed of [null, '', '名字：管理员', '机器人身份：\n' + operator, bot.replace('aib123', 'aib1234'),
    ...['', '\u202e', 'X'.repeat(129), '[REDACTED]', 'A\n名字：B'].map(name => bot.replace('客服 A · 值班 🤖', name))]) {
    assert.equal(wecomNameFromIdentity(malformed, 'aib123'), undefined);
  }
});

it('isolates the official CLI, stages only authorized files and rotates tokens per bot', {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'wecom-fixture-'));
  const prior = process.env.TAURI_RESOURCE_DIR;
  process.env.TAURI_RESOURCE_DIR = root;
  t.after(async () => {
    if (prior === undefined) delete process.env.TAURI_RESOURCE_DIR;
    else process.env.TAURI_RESOURCE_DIR = prior;
    await rm(root, { recursive: true, force: true });
  });

  await writeFile(path.join(root, 'report.md'), 'fixture-content');
  await writeFile(path.join(root, 'wecom-cli'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const token = process.env.WECOM_CLI_ACCESS_TOKEN;
if (args[0] === 'schema') {
  console.log(JSON.stringify([{ name:'mail', methods:[{ name:'mail.send' }] }]));
} else if (args[0] === 'identity' && args[1] === 'whoami') {
  console.log(JSON.stringify({ extra_identity_context: 'Bot example ' + token + ' bot-secret' }));
} else if (token === 'fixture-1') {
  console.log(JSON.stringify({ error: { code: 853004 } }));
  process.exitCode = 1;
} else {
  const params = JSON.parse(args.at(-1));
  const file = params.attachments[0].file_path;
  console.log(JSON.stringify({
    args: args.slice(0,-1), cwd: process.cwd(), token, body: params.content,
    staged: file.startsWith(process.env.HOME) && fs.readFileSync(file,'utf8'),
    leaked: args.join('').includes('bot-secret') || Boolean(process.env.COMATE_DATA_DIR)
  }));
}
`, { mode: 0o700 });

  let authCount = 0;
  const secrets: Record<string, string> = { a: 'bot-secret', b: 'second' };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://qyapi.weixin.qq.com/cgi-bin/aibot/cli/get_cli_config');
    const { signature, bot_id, time, nonce, bind_source } = JSON.parse(String(init.body));
    assert.equal(bind_source, 1);
    assert.equal(signature, sha256Hex(secrets[bot_id] + bot_id + time + nonce));
    return Response.json({ errcode: 0, token: 'fixture-' + ++authCount });
  });
  const cli = new WecomOfficialCli();
  const ctx: WecomCliContext = {
    botId: 'a', botSecret: secrets.a, signal: new AbortController().signal, checkCurrent() {},
    resolveFile(file) {
      if (file !== 'report.md') throw new Error('forbidden file');
      return path.join(root, file);
    },
  };
  const params = { attachments: [{ file_path: 'report.md' }], content: 'quotes " ; $HOME --help' };
  const send = () => cli.invoke(ctx, 'mail.send', params);
  const result = await send();
  assert.equal(authCount, 2);
  assert.equal(result.staged, 'fixture-content');
  assert.equal(result.body, params.content);
  assert.equal(result.leaked, false);
  assert.equal(result.token, '[REDACTED]');
  assert.deepEqual(result.args, ['mail', 'send', '--json']);
  assert.equal(existsSync(String(result.cwd)), false);

  await send();
  assert.equal(authCount, 2);
  ctx.botId = 'b';
  ctx.botSecret = secrets.b;
  await Promise.all([send(), send()]);
  assert.equal(authCount, 3);
  ctx.botSecret = secrets.b = 'rotated';
  await send();
  assert.equal(authCount, 4);
  await assert.rejects(cli.invoke(ctx, 'mail.send', { attachments: [{ file_path: '../secret' }] }), /forbidden file/);
  await assert.rejects(cli.invoke(ctx, 'mail.send', { output: '/tmp/file' }), /路径/);
  const [summary, concurrent] = await Promise.all([cli.authorization('a', secrets.a), cli.authorization('a', secrets.a)]);
  assert.equal(summary, 'Bot example [REDACTED] [REDACTED]');
  assert.equal(concurrent, summary);
  assert.equal(authCount, 5);
  await cli.authorization('a', secrets.a);
  assert.equal(authCount, 6);
});

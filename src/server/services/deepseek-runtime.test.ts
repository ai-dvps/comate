import '../test-utils/test-env.js';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  captureDeepSeekCredential, deepseekChildEnvironment, redactDeepSeekCredential,
  resolveDeepSeekInstallation, stripDeepSeekCredential,
} from './deepseek-runtime.js';

test('resolves only matching SDK and CLI packages from the configured install', () => {
  const root = mkdtempSync(join(tmpdir(), 'comate-dsh-resolution-'));
  try {
    const packages = join(root, 'node_modules', '@deepseek-ai');
    for (const name of ['dsh-sdk-client', 'dsh']) {
      const directory = join(packages, name);
      mkdirSync(join(directory, 'lib'), { recursive: true });
      writeFileSync(join(directory, 'package.json'), JSON.stringify({
        version: '0.2.2-rc.5', main: './lib/index.js', bin: { dsh: './lib/bin.js' },
        exports: { './package.json': './package.json' },
      }));
      writeFileSync(join(directory, 'lib', name === 'dsh' ? 'bin.js' : 'index.js'), '');
    }
    assert.match(resolveDeepSeekInstallation(root).cliEntry, /dsh[/\\]lib[/\\]bin\.js$/);
    assert.throws(() => resolveDeepSeekInstallation('relative-install'), /absolute/i);
    writeFileSync(join(packages, 'dsh', 'package.json'), '{"version":"0.2.1","exports":{"./package.json":"./package.json"}}');
    assert.throws(() => resolveDeepSeekInstallation(root), /0\.2\.2-rc\.5/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('gives DSH only the required platform environment and fixed policy', () => {
  const env = deepseekChildEnvironment('fixture-key', {
    PATH: '/bin', GITHUB_TOKEN: 'unrelated', NODE_OPTIONS: '--import bad', DSH_PERMISSION_MODE: 'danger-full-access',
  });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.DEEPSEEK_API_KEY, 'fixture-key');
  assert.equal(env.DSH_PERMISSION_MODE, 'workspace-write');
  assert.equal(env.DSH_TELEMETRY_MODE, 'DISABLED');
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
});

test('removes the opted-in key from inherited environments without stripping an unrelated key', () => {
  const directory = process.env.COMATE_DEEPSEEK_RUNTIME_DIR;
  const credential = process.env.DEEPSEEK_API_KEY;
  try {
    process.env.COMATE_DEEPSEEK_RUNTIME_DIR = tmpdir();
    process.env.DEEPSEEK_API_KEY = 'fixture-dsh-token';
    captureDeepSeekCredential();
    assert.equal(process.env.DEEPSEEK_API_KEY, undefined);
    assert.equal(redactDeepSeekCredential('token fixture-dsh-token'), 'token [REDACTED]');
    const sameKey = { DEEPSEEK_API_KEY: 'fixture-dsh-token' };
    stripDeepSeekCredential(sameKey);
    assert.deepEqual(sameKey, {});
    const otherKey = { DEEPSEEK_API_KEY: 'different-token' };
    stripDeepSeekCredential(otherKey);
    assert.deepEqual(otherKey, { DEEPSEEK_API_KEY: 'different-token' });
  } finally {
    captureDeepSeekCredential();
    if (directory === undefined) delete process.env.COMATE_DEEPSEEK_RUNTIME_DIR;
    else process.env.COMATE_DEEPSEEK_RUNTIME_DIR = directory;
    if (credential === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = credential;
  }
});

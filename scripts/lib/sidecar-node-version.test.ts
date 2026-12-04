import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  assertSupportedSidecarBuildNode,
  getSidecarPkgTarget,
  SIDECAR_NODE_MAJOR,
} from './sidecar-node-version.js';

describe('sidecar Node version contract', () => {
  it('pins the packaged runtime to Node 24 on every supported target', () => {
    assert.equal(SIDECAR_NODE_MAJOR, 24);
    assert.equal(getSidecarPkgTarget('aarch64-apple-darwin'), 'node24-darwin-arm64');
    assert.equal(getSidecarPkgTarget('x86_64-apple-darwin'), 'node24-darwin-x64');
    assert.equal(getSidecarPkgTarget('x86_64-pc-windows-msvc'), 'node24-win-x64');
    assert.equal(getSidecarPkgTarget('x86_64-unknown-linux-gnu'), 'node24-linux-x64');
    assert.equal(getSidecarPkgTarget('aarch64-unknown-linux-gnu'), 'node24-linux-arm64');
  });

  it('allows Node 24 builds starting at 24.9.0', () => {
    assert.doesNotThrow(() => assertSupportedSidecarBuildNode('v24.9.0'));
    assert.doesNotThrow(() => assertSupportedSidecarBuildNode('v24.14.1'));
  });

  it('rejects older and newer build runtimes before packaging native dependencies', () => {
    for (const version of ['v22.21.1', 'v24.8.0', 'v25.0.0']) {
      assert.throws(
        () => assertSupportedSidecarBuildNode(version),
        /Sidecar builds require Node >=24\.9\.0 <25.*nvm use/s,
      );
    }
  });

  it('rejects malformed Node version strings', () => {
    assert.throws(() => assertSupportedSidecarBuildNode('unknown'), /Unable to determine Node version/);
  });

  it('rejects unsupported target triples', () => {
    assert.throws(() => getSidecarPkgTarget('riscv64-unknown-linux-gnu'), /Unsupported target triple/);
  });
});

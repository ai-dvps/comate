export const SIDECAR_NODE_MAJOR = 24;
const SIDECAR_NODE_MIN_MINOR = 9;

export function assertSupportedSidecarBuildNode(version = process.version): void {
  const match = /^v?(\d+)\.(\d+)\.\d+$/.exec(version);
  if (!match) {
    throw new Error(`Unable to determine Node version from ${JSON.stringify(version)}`);
  }

  const [, major, minor] = match;
  if (Number(major) !== SIDECAR_NODE_MAJOR || Number(minor) < SIDECAR_NODE_MIN_MINOR) {
    const range = `>=${SIDECAR_NODE_MAJOR}.${SIDECAR_NODE_MIN_MINOR}.0 <${SIDECAR_NODE_MAJOR + 1}`;
    throw new Error(
      `Sidecar builds require Node ${range}, but ${version} is running. ` +
        `Run \`nvm use\` with a supported version, reinstall/rebuild native dependencies, and retry.`,
    );
  }
}

export function getSidecarPkgTarget(triple: string): string {
  if (triple.includes('aarch64-apple-darwin')) {
    return `node${SIDECAR_NODE_MAJOR}-darwin-arm64`;
  }
  if (triple.includes('x86_64-apple-darwin')) {
    return `node${SIDECAR_NODE_MAJOR}-darwin-x64`;
  }
  if (triple.includes('x86_64-pc-windows-msvc')) {
    return `node${SIDECAR_NODE_MAJOR}-win-x64`;
  }
  if (triple.includes('x86_64-unknown-linux-gnu')) {
    return `node${SIDECAR_NODE_MAJOR}-linux-x64`;
  }
  if (triple.includes('aarch64-unknown-linux-gnu')) {
    return `node${SIDECAR_NODE_MAJOR}-linux-arm64`;
  }
  throw new Error(`Unsupported target triple: ${triple}`);
}

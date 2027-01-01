/**
 * U3 (R3, KTD-9, KTD-13): electron-builder v26 packaging configuration.
 *
 * Functional config (loaded by electron-builder via jiti) so that:
 *  - the enterprise (claude-free) variant is gated by COMATE_BUNDLE_BACKENDS,
 *    exactly like scripts/build-sidecar.ts: the artifact name carries a
 *    variant suffix and the publish channel differs, so update manifests of
 *    the two flavors can never cross-wire (KTD-13);
 *  - signing is conditional on CI-injected credentials, while updater feed
 *    metadata is always generated. This lets release automation publish
 *    latest*.yml and blockmaps for explicitly unsigned builds too;
 *  - `npmRebuild: false` pins the better-sqlite3 ABI guard (KTD-1): the shell
 *    has zero native modules, and an Electron-ABI rebuild of better-sqlite3
 *    would corrupt the system-Node sidecar resource. Nothing is rebuilt.
 *
 * IMPORTANT: electron-builder's default config discovery only probes
 * `electron-builder.{yml,yaml,json,json5,toml,js,cjs,ts}` — this file is NOT
 * auto-discovered. Always invoke with `--config electron-builder.config.ts`
 * (see the `dist:electron` npm script); a bare `electron-builder` run silently
 * builds with defaults (wrong layout, and it will attempt an Electron-ABI
 * rebuild of better-sqlite3). U4 CI must use the npm script or the flag.
 *
 * Resource layout (consumed by electron/sidecar.ts):
 *  - build/sidecar/sidecar-node-<arch>[.exe] (staged by build-sidecar.ts)
 *    → <resourcesPath>/sidecar-node[.exe]        (never inside the asar)
 *  - resources/ → <resourcesPath>/resources/  (TAURI_RESOURCE_DIR keeps its
 *    name — the server-side resolvers consume it, KTD-13); on macOS the
 *    per-arch tree build/resources-darwin-${arch} is used instead, so the
 *    dual-arch single-runner build never ships host-arch native binaries in
 *    the cross-arch app (staged by build-sidecar.ts step 11)
 *  - build/icon.png → <resourcesPath>/icon.png (window/tray icon, electron/main.ts)
 *
 * The updater endpoint is shared with the packaged-feed release guard through
 * src/shared/updater-contract.ts, so build output and CI validate one contract.
 */
import type { Configuration } from 'electron-builder';
import { parseBundleBackends } from './scripts/lib/host-config.js';
import { UPDATE_FEED } from './src/shared/updater-contract.js';

// ---------------------------------------------------------------------------
// Enterprise variant gate (shared with scripts/build-sidecar.ts)
// ---------------------------------------------------------------------------

const bundleBackends = parseBundleBackends(process.env.COMATE_BUNDLE_BACKENDS);
const isEnterpriseVariant = !bundleBackends.has('claude');
const variantSuffix = isEnterpriseVariant ? '-enterprise' : '';
// Independent update channel per flavor (System-Wide Impact: 企业变体走独立更新通道).
// electron-updater reads the channel from the packaged app-update.yml and
// fetches <channel>.yml / <channel>-mac.yml from the release.
const updateChannel = isEnterpriseVariant ? 'latest-enterprise' : 'latest';

// ---------------------------------------------------------------------------
// Conditional signing (KTD-9). Credentials are env-injected by CI (U4) and
// are normally absent locally. Signing does not gate updater metadata.
// ---------------------------------------------------------------------------

const platform = process.platform;
// Must exactly match the Azure Trusted Signing certificate subject. Keep this
// non-secret value in app-update.yml even for unsigned Windows packages so
// NsisUpdater retains its signature-verification contract.
const defaultWindowsPublisherName = 'ai-dvps';
const windowsPublisherName =
  process.env.AZURE_TRUSTED_SIGNING_PUBLISHER || defaultWindowsPublisherName;

// macOS: CSC_LINK (base64 p12) or CSC_NAME (keychain identity), injected by CI.
const macSigningEnabled = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
// Notarize via App Store Connect API key (notarytool): key file + id + issuer.
const macNotarizeEnabled = Boolean(
  process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER,
);

// Windows: Azure Trusted Signing (KTD-9 "云签名"). Auth itself uses the
// standard Microsoft Entra env vars (AZURE_TENANT_ID / AZURE_CLIENT_ID /
// AZURE_CLIENT_SECRET); the four Trusted Signing vars below describe the
// signing account/profile. The certificate subject is non-secret, but it is
// required for signed builds so update verification matches the real cert.
type AzureSignOptions = NonNullable<NonNullable<Configuration['win']>['azureSignOptions']>;

function readWinAzureSignOptions(): AzureSignOptions | null {
  const publisherName = process.env.AZURE_TRUSTED_SIGNING_PUBLISHER;
  const tenantId = process.env.AZURE_TENANT_ID;
  const clientId = process.env.AZURE_CLIENT_ID;
  const clientSecret = process.env.AZURE_CLIENT_SECRET;
  const endpoint = process.env.AZURE_TRUSTED_SIGNING_ENDPOINT;
  const certificateProfileName = process.env.AZURE_TRUSTED_SIGNING_CERT_PROFILE;
  const codeSigningAccountName = process.env.AZURE_TRUSTED_SIGNING_ACCOUNT;
  if (
    !publisherName ||
    !tenantId ||
    !clientId ||
    !clientSecret ||
    !endpoint ||
    !certificateProfileName ||
    !codeSigningAccountName
  ) {
    return null;
  }
  return { publisherName, endpoint, certificateProfileName, codeSigningAccountName };
}

const winAzureSignOptions = readWinAzureSignOptions();
const winSigningEnabled = winAzureSignOptions !== null;

const signingReady =
  platform === 'darwin'
    ? macSigningEnabled && macNotarizeEnabled
    : platform === 'win32'
      ? winSigningEnabled
      : true;

const githubPublish: Configuration['publish'] = [
  {
    ...UPDATE_FEED,
    channel: updateChannel,
    publisherName: [windowsPublisherName],
  },
];

if (!signingReady) {
  console.log(
    `[electron-builder.config] ${platform} signing credentials absent — ` +
      'building UNSIGNED; updater manifests remain enabled.',
  );
}

const config: Configuration = {
  appId: 'com.comate.app',
  productName: 'Comate',
  // Artifact names carry the variant suffix so enterprise and default
  // manifests can never reference each other's files (KTD-13).
  artifactName: `\${productName}-\${version}${variantSuffix}-\${os}-\${arch}.\${ext}`,
  directories: {
    buildResources: 'build',
    output: 'release',
  },
  // The bundled shell (dist-electron/main.cjs) requires only `electron` and
  // node builtins: electron-vite externalizes package.json `dependencies` but
  // BUNDLES devDependencies — electron-updater (U5) ships inside main.cjs this
  // way (verified: "app-update.yml" strings present, no bare
  // require("electron-updater")). Excluding node_modules keeps ~700 MB of
  // server prod deps (better-sqlite3, playwright, …) out of the asar. A future
  // shell runtime dep listed under `dependencies` must be whitelisted back
  // with a `node_modules/<pkg>/**` pattern (or moved to devDependencies).
  files: ['dist-electron/**', 'dist/client/**', 'package.json', '!node_modules/**'],
  // asar stays on for the shell code; the sidecar binary and all big
  // resources live in extraResources below — NEVER inside the asar.
  asar: true,
  // ABI guard (KTD-1): better-sqlite3 runs in the sidecar under system Node.
  // The shell itself has no native modules, so electron-builder must not
  // rebuild anything against the Electron ABI.
  npmRebuild: false,
  electronFuses: {
    runAsNode: false,
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
  },
  // Keep the feed configured even with `--publish never`: electron-builder
  // then generates app-update.yml, latest*.yml, and blockmaps locally.
  publish: githubPublish,

  extraResources: [
    // Sidecar binary for the target arch, staged by scripts/build-sidecar.ts
    // into build/sidecar/ with electron-builder macro-compatible names.
    platform === 'win32'
      ? { from: 'build/sidecar/sidecar-node-x64.exe', to: 'sidecar-node.exe' }
      : { from: 'build/sidecar/sidecar-node-${arch}', to: 'sidecar-node' },
    {
      // macOS: the single-runner dual-arch build (--mac --x64 --arm64) must
      // give each app its own resource tree — the tree carries native payloads
      // (claude, opencode, rg, better_sqlite3.node), and the shared host-arch
      // resources/ tree would put arm64-only Mach-O binaries into the x64 app.
      // scripts/build-sidecar.ts (step 11) stages build/resources-darwin-{arm64,x64};
      // electron-builder expands ${arch} per package, exactly like the sidecar
      // binary above.
      //
      // Windows/Linux keep the shared host-arch tree: the Windows runner is
      // x64-only so host arch == target arch, and Linux currently builds x64
      // only. If an arm64 Linux runner ever joins the matrix, it needs the
      // same per-arch treatment as darwin.
      from: platform === 'darwin' ? 'build/resources-darwin-${arch}' : 'resources',
      to: 'resources',
      // Belt-and-suspenders on top of the build-sidecar assertion gate: the
      // enterprise flavor must not ship a claude binary even if a stale one
      // is sitting in the staging tree.
      // Agent binaries live at the resource root. Skip obsolete runtime trees
      // that may remain in a staging directory from an older build.
      filter: ['**/*', '!*-runtime/**', ...(isEnterpriseVariant ? ['!claude', '!claude.exe'] : [])],
    },
    // Window/tray icon consumed at runtime by electron/main.ts.
    { from: 'build/icon.png', to: 'icon.png' },
  ],

  mac: {
    category: 'public.app-category.productivity',
    // zip is required for electron-updater auto-update; dmg is the installer.
    target: ['dmg', 'zip'],
    icon: 'build/icon.icns',
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    // Ad-hoc signing is required after Electron fuses modify arm64 executables;
    // undefined lets electron-builder auto-detect the CI-imported certificate.
    identity: macSigningEnabled ? undefined : '-',
    notarize: macSigningEnabled && macNotarizeEnabled,
  },

  win: {
    // Keep NSIS for installed-app updates; ZIP runs directly after extraction.
    target: ['nsis', 'zip'],
    icon: 'build/icon.ico',
    azureSignOptions: winAzureSignOptions,
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    allowToChangeInstallationDirectory: false,
    // KTD-8 bridge cleanup (U6): detects a legacy per-machine Tauri MSI and
    // uninstalls it via UI msiexec /x (one UAC prompt); on refusal/failure it
    // neutralizes the old all-users entry points and shows a one-time notice.
    include: 'build/nsis-include.nsh',
  },

  // U10 (R3, KTD-5): AppImage is the primary Linux artifact (electron-updater
  // auto-updates it via latest-linux.yml); deb is the secondary artifact —
  // its updates need root/sudo (documented in development.md), so deb users
  // update by reinstalling the new .deb.
  linux: {
    target: ['AppImage', 'deb'],
    // Single 512x512 PNG; electron-builder derives the full icon size set.
    icon: 'build/icon.png',
    category: 'Utility',
    // deb's control file requires a maintainer; package.json `author` is a
    // bare org name with no email, which dpkg/lintian reject.
    maintainer: 'ai-dvps <ai-dvps@users.noreply.github.com>',
    // Desktop entry extras merged into the generated .desktop file
    // ([Desktop Entry] overrides per electron-builder v26 LinuxDesktopFile).
    desktop: {
      entry: {
        Comment: 'Your friendly AI workspace companion',
        Keywords: 'ai;workspace;agent;',
      },
    },
  },
};

export default config;

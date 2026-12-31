import { topics } from './handbook';

export const ANALYTICS_CONSENT_VERSION = 2;
export const CONSENT_STORAGE_KEY = 'comate-analytics-consent';

const OWNED_STORAGE_PREFIX = 'comate-analytics-';
const EVENT_NAMES = ['download_cta_click', 'release_download_click'] as const;
const LOCALES = ['zh', 'en'] as const;
const CTA_LOCATIONS = [
  'nav_primary',
  'mobile_nav_menu',
  'mobile_nav_primary',
  'footer_product',
  'home_hero',
  'home_closing',
  'features_header',
  'features_closing',
  'usage_closing',
  'download_primary',
  'download_secondary',
  'download_backup',
  'download_all_releases',
  'download_release_notes',
] as const;
const PLATFORMS = ['macos', 'windows', 'linux', 'all'] as const;
const DESTINATION_STAGES = ['download_page', 'github_releases', 'direct_download'] as const;
const PAYLOAD_KEYS = ['locale', 'cta_location', 'platform', 'destination_stage'] as const;

type ConsentChoice = 'unknown' | 'granted' | 'denied';
type Locale = (typeof LOCALES)[number];
type CtaLocation = (typeof CTA_LOCATIONS)[number];
type Platform = (typeof PLATFORMS)[number];
type DestinationStage = (typeof DESTINATION_STAGES)[number];
type ClarityCommand = ['event', string] | ['set', string, string]
  | ['consentv2', { analytics_Storage: 'granted' | 'denied'; ad_Storage: 'denied' }];

export interface AnalyticsPayload {
  locale: Locale;
  cta_location: CtaLocation;
  platform: Platform;
  destination_stage: DestinationStage;
}

interface StorageLike {
  readonly length: number;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
}

const UNAVAILABLE_STORAGE: StorageLike = {
  length: 0,
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
  key: () => null,
};

export interface AnalyticsEnvironment {
  send: (...args: ClarityCommand) => void;
  location: Pick<Location, 'hostname' | 'pathname' | 'search' | 'hash'>;
  storage: StorageLike;
  loadTag: (projectId: string) => void;
  unload: () => void;
  cookieNames: () => string[];
  expireCookie: (name: string) => void;
}

function safeStorage<T>(operation: () => T, fallback: T): T {
  try {
    return operation();
  } catch {
    return fallback;
  }
}

export function readConsent(storage: StorageLike): ConsentChoice {
  const raw = safeStorage(() => storage.getItem(CONSENT_STORAGE_KEY), null);
  if (!raw) return 'unknown';

  try {
    const parsed = JSON.parse(raw) as { version?: unknown; choice?: unknown };
    // A previous refusal still applies. A grant for a different provider does not.
    if (parsed.version === 1 && parsed.choice === 'denied') return 'denied';
    if (
      parsed.version === ANALYTICS_CONSENT_VERSION &&
      (parsed.choice === 'granted' || parsed.choice === 'denied')
    ) {
      return parsed.choice;
    }
  } catch {
    // Invalid site-owned state is treated as no choice.
  }

  safeStorage(() => storage.removeItem(CONSENT_STORAGE_KEY), undefined);
  return 'unknown';
}

function writeConsent(storage: StorageLike, choice: Exclude<ConsentChoice, 'unknown'>) {
  safeStorage(
    () => storage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ version: ANALYTICS_CONSENT_VERSION, choice }),
    ),
    undefined,
  );
}

function clearOwnedAnalyticsState(environment: AnalyticsEnvironment) {
  for (const name of environment.cookieNames()) {
    if (name === '_clck' || name === '_clsk') {
      environment.expireCookie(name);
    }
  }

  const ownedKeys: string[] = [];
  const storageLength = safeStorage(() => environment.storage.length, 0);
  for (let index = 0; index < storageLength; index += 1) {
    const key = safeStorage(() => environment.storage.key(index), null);
    if (key?.startsWith(OWNED_STORAGE_PREFIX) && key !== CONSENT_STORAGE_KEY) {
      ownedKeys.push(key);
    }
  }
  for (const key of ownedKeys) {
    safeStorage(() => environment.storage.removeItem(key), undefined);
  }
}

// Clarity reads the browser URL itself. Skip unrecognized paths and query
// strings rather than forwarding possible personal data to the SDK.
function publicPage({ pathname, search, hash }: AnalyticsEnvironment['location']) {
  if (search || (hash && !/^#[\w-]+$/.test(hash))) return false;
  const guide = /^\/comate\/(?:zh|en)\/usage\/([a-z-]+)\/?$/.exec(pathname)?.[1];
  return topics.some(topic => topic.id === guide)
    || /^\/comate\/(?:zh|en)(?:\/(?:features|usage|download|about|faq))?\/?$/.test(pathname);
}

function payloadIsAllowed(payload: AnalyticsPayload) {
  const keys = Object.keys(payload);
  return keys.length === PAYLOAD_KEYS.length
    && keys.every((key) => (PAYLOAD_KEYS as readonly string[]).includes(key))
    && (LOCALES as readonly string[]).includes(payload.locale)
    && (CTA_LOCATIONS as readonly string[]).includes(payload.cta_location)
    && (PLATFORMS as readonly string[]).includes(payload.platform)
    && (DESTINATION_STAGES as readonly string[]).includes(payload.destination_stage);
}

export function createAnalytics(projectId: string, environment: AnalyticsEnvironment) {
  let choice = readConsent(environment.storage);
  let initialized = false;

  function initialize() {
    if (initialized || choice !== 'granted' || !/^[a-z0-9]{5,32}$/.test(projectId)
      || !publicPage(environment.location)) return false;
    try {
      // Queue the consent signal before the asynchronously loaded SDK starts.
      environment.send('consentv2', { analytics_Storage: 'granted', ad_Storage: 'denied' });
      environment.send('set', 'site', environment.location.hostname === 'comate.syintelli.cn'
        ? 'tencent' : 'github_pages');
      environment.send('set', 'locale', environment.location.pathname.split('/')[2]);
      environment.loadTag(projectId);
      initialized = true;
      return true;
    } catch {
      return false;
    }
  }

  function track(eventName: string, payload: AnalyticsPayload, file?: string) {
    if (choice !== 'granted' || !initialized
      || !(EVENT_NAMES as readonly string[]).includes(eventName) || !payloadIsAllowed(payload)) return false;
    let event = eventName;
    if (payload.destination_stage === 'direct_download') event = 'installer_download_click';
    else if (payload.cta_location === 'download_release_notes') event = 'release_notes_click';
    else if (payload.cta_location === 'download_all_releases') event = 'release_list_click';
    else if (payload.destination_stage === 'github_releases') event = 'github_release_click';

    try {
      for (const key of PAYLOAD_KEYS) environment.send('set', key, payload[key]);
      const installer = file && /^Comate-(\d+\.\d+\.\d+)-(mac-(?:arm64|x64)\.(?:dmg|zip)|win-x64\.(?:exe|zip)|linux-(?:amd64\.deb|x86_64\.AppImage))$/.exec(file);
      if (installer && event === 'installer_download_click') {
        environment.send('set', 'release', 'v' + installer[1]);
        environment.send('set', 'package', installer[2]);
      }
      environment.send('event', event);
      return true;
    } catch {
      // All links use their native navigation, even when tracking is blocked.
      return false;
    }
  }

  function revoke() {
    choice = 'denied';
    writeConsent(environment.storage, choice);
    if (initialized) {
      try {
        environment.send('consentv2', { analytics_Storage: 'denied', ad_Storage: 'denied' });
      } catch { /* The SDK may be blocked. */ }
    }
    safeStorage(() => clearOwnedAnalyticsState(environment), undefined);
    if (initialized) {
      initialized = false;
      // Consent mode alone still allows cookieless page collection.
      environment.unload();
    }
  }

  return {
    get consent() { return choice; },
    bootstrap: initialize,
    grant() {
      choice = 'granted';
      writeConsent(environment.storage, choice);
      return initialize();
    },
    revoke,
    track,
    trackDownloadCta: (payload: AnalyticsPayload) => track('download_cta_click', payload),
    trackReleaseDownload: (payload: AnalyticsPayload, file?: string) => track('release_download_click', payload, file),
  };
}

export function createBrowserEnvironment(): AnalyticsEnvironment {
  type Clarity = ((...args: ClarityCommand) => void) & { q?: ClarityCommand[] };
  const browser = window as typeof window & { clarity?: Clarity };
  return {
    location: window.location,
    storage: safeStorage(() => window.localStorage, UNAVAILABLE_STORAGE),
    send(...args) {
      browser.clarity ??= function queue(...command: ClarityCommand) {
        (browser.clarity!.q ??= []).push(command);
      };
      browser.clarity(...args);
    },
    loadTag(projectId) {
      if (document.querySelector('script[data-comate-clarity]')) return;
      const script = document.createElement('script');
      script.async = true;
      script.dataset.comateClarity = 'true';
      script.referrerPolicy = 'origin';
      script.src = 'https://www.clarity.ms/tag/' + projectId;
      document.head.append(script);
    },
    unload() {
      window.location.reload();
    },
    cookieNames() {
      return document.cookie.split(';').map((part) => part.trim().split('=')[0]).filter(Boolean);
    },
    expireCookie(name) {
      const expired = name + '=; Max-Age=0; Path=/; SameSite=Lax';
      document.cookie = expired;
      document.cookie = expired + '; Domain=' + window.location.hostname;
      if (window.location.hostname === 'comate.syintelli.cn') {
        document.cookie = expired + '; Domain=syintelli.cn';
      }
    },
  };
}

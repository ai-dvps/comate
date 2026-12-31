import { describe, expect, it, vi } from 'vitest';

import {
  ANALYTICS_CONSENT_VERSION,
  CONSENT_STORAGE_KEY,
  createAnalytics,
  readConsent,
  type AnalyticsEnvironment,
} from './analytics';

function environment(overrides: Partial<AnalyticsEnvironment> = {}): AnalyticsEnvironment {
  const values = new Map<string, string>();
  return {
    send: vi.fn(),
    unload: vi.fn(),
    location: { hostname: 'comate.syintelli.cn', search: '', hash: '', pathname: '/comate/en/download/' },
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
      key: (index) => [...values.keys()][index] ?? null,
      get length() {
        return values.size;
      },
    },
    loadTag: vi.fn(),
    expireCookie: vi.fn(),
    cookieNames: () => [],
    ...overrides,
  };
}

const download = {
  locale: 'zh', cta_location: 'download_primary', platform: 'macos', destination_stage: 'direct_download',
} as const;

describe('Clarity consent', () => {
  it('keeps old refusals and asks again after a prior Google grant', () => {
    const { storage } = environment();
    for (const choice of ['granted', 'denied']) {
      storage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ version: 1, choice }));
      expect(readConsent(storage)).toBe(choice === 'denied' ? 'denied' : 'unknown');
    }
  });

  it('does not contact Clarity before a grant or on invalid configuration', () => {
    for (const id of ['test123abc', '', '../test', 'G-TEST']) {
      const env = environment();
      const analytics = createAnalytics(id, env);
      analytics.bootstrap();
      analytics.trackReleaseDownload(download);
      if (id !== 'test123abc') analytics.grant();
      analytics.revoke();
      createAnalytics(id, env).bootstrap();
      expect(env.loadTag).not.toHaveBeenCalled();
      expect(env.send).not.toHaveBeenCalled();
    }
  });

  it('recognizes public guide pages and skips unknown URLs and query strings', () => {
    for (const [pathname, search, allowed] of [
      ['/comate/zh/usage/bot-send/', '', true],
      ['/comate/zh/usage/private-query/', '', false],
      ['/comate/en/', '?email=private', false],
    ] as const) {
      const env = environment();
      Object.assign(env.location, { pathname, search });
      expect(createAnalytics('test123abc', env).grant()).toBe(allowed);
    }
  });

  it('loads once after analytics-only consent and handles a persisted grant', () => {
    const env = environment();
    const analytics = createAnalytics('test123abc', env);
    analytics.grant();
    analytics.bootstrap();
    analytics.grant();
    expect(JSON.parse(env.storage.getItem(CONSENT_STORAGE_KEY)!)).toEqual({
      version: ANALYTICS_CONSENT_VERSION, choice: 'granted',
    });
    expect(env.send).toHaveBeenNthCalledWith(1, 'consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });
    expect(env.send).toHaveBeenCalledWith('set', 'site', 'tencent');
    expect(env.send).toHaveBeenCalledWith('set', 'locale', 'en');
    expect(env.loadTag).toHaveBeenCalledOnce();
    expect(createAnalytics('test123abc', env).bootstrap()).toBe(true);
  });

  it('rejects arbitrary attributes and separates installers, releases and notes', () => {
    const env = environment();
    const analytics = createAnalytics('test123abc', env);
    analytics.grant();
    expect(analytics.track('invented', download)).toBe(false);
    expect(analytics.trackReleaseDownload({ ...download, locale: 'fr' } as never)).toBe(false);
    expect(analytics.trackReleaseDownload({ ...download, url: 'private' } as never)).toBe(false);
    analytics.trackReleaseDownload(download, 'Comate-1.2.3-mac-arm64.dmg');
    analytics.trackReleaseDownload(download, 'private');
    analytics.trackReleaseDownload({ ...download, destination_stage: 'github_releases' });
    analytics.trackReleaseDownload({ ...download, destination_stage: 'github_releases', cta_location: 'download_release_notes' });
    expect(env.send).toHaveBeenCalledWith('set', 'release', 'v1.2.3');
    expect(env.send).toHaveBeenCalledWith('set', 'package', 'mac-arm64.dmg');
    expect(env.send).not.toHaveBeenCalledWith('set', 'package', 'private');
    expect(env.send).toHaveBeenCalledWith('event', 'installer_download_click');
    expect(env.send).toHaveBeenCalledWith('event', 'github_release_click');
    expect(env.send).toHaveBeenCalledWith('event', 'release_notes_click');
  });

  it('revokes tracking, clears Clarity cookies and keeps unrelated data', () => {
    const env = environment({ cookieNames: () => ['theme', '_clck', '_clsk'] });
    const analytics = createAnalytics('test123abc', env);
    analytics.grant();
    analytics.revoke();
    expect(analytics.trackReleaseDownload(download)).toBe(false);
    expect(readConsent(env.storage)).toBe('denied');
    expect(env.send).toHaveBeenLastCalledWith('consentv2', { analytics_Storage: 'denied', ad_Storage: 'denied' });
    expect(env.expireCookie).toHaveBeenCalledWith('_clck');
    expect(env.expireCookie).toHaveBeenCalledWith('_clsk');
    expect(env.expireCookie).not.toHaveBeenCalledWith('theme');
    expect(env.unload).toHaveBeenCalledOnce();
  });

  it('tolerates blocked storage and blocked SDK calls', () => {
    const env = environment();
    const blocked = () => { throw Error('blocked'); };
    env.storage.setItem = env.storage.getItem = blocked;
    const analytics = createAnalytics('test123abc', env);
    analytics.grant();
    env.send = blocked;
    expect(analytics.trackReleaseDownload(download)).toBe(false);
    expect(() => analytics.revoke()).not.toThrow();
  });
});

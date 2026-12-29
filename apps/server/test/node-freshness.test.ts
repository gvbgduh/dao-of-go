import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analyzeNodeReleaseIndex,
  checkNodeFreshness,
  formatNodeFreshnessNotice,
  isSupportedNodeVersion,
  NODE_FRESHNESS_TTL_MS,
  parseNodeVersion,
} from '../../../scripts/lib/node-runtime.mjs';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

describe('Node.js 26 portability & cached security freshness guard', () => {
  it('parses semver strings and enforces >= 26.13.1 floor', () => {
    expect(parseNodeVersion('v26.14.0')).toEqual({
      major: 26,
      minor: 14,
      patch: 0,
      prerelease: null,
      version: 'v26.14.0',
    });
    expect(parseNodeVersion('26.13.1')).toEqual({
      major: 26,
      minor: 13,
      patch: 1,
      prerelease: null,
      version: 'v26.13.1',
    });
    expect(parseNodeVersion('v26.13.1-nightly.1')).toEqual({
      major: 26,
      minor: 13,
      patch: 1,
      prerelease: 'nightly.1',
      version: 'v26.13.1-nightly.1',
    });
    expect(parseNodeVersion('invalid')).toBeNull();

    expect(isSupportedNodeVersion('v26.13.0')).toBe(false);
    expect(isSupportedNodeVersion('v26.13.1-nightly.1')).toBe(false);
    expect(isSupportedNodeVersion('v25.9.0')).toBe(false);
    expect(isSupportedNodeVersion('v26.13.1')).toBe(true);
    expect(isSupportedNodeVersion('v26.15.1')).toBe(true);
    expect(isSupportedNodeVersion('v27.0.0')).toBe(true);
  });

  it('flags intermediate security=true releases even when the newest v26 patch has security=false', () => {
    const sampleIndex = [
      { version: 'v27.0.0', date: '2026-12-20', security: false },
      { version: 'v26.15.1', date: '2026-12-17', security: false },
      { version: 'v26.15.0', date: '2026-12-07', security: true },
      { version: 'v26.14.0', date: '2026-11-30', security: false },
      { version: 'v26.13.1', date: '2026-11-15', security: true },
    ];

    const on2614 = analyzeNodeReleaseIndex(sampleIndex, 'v26.14.0');
    expect(on2614).toEqual({
      currentVersion: 'v26.14.0',
      latestVersion: 'v26.15.1',
      latestDate: '2026-12-17',
      hasUpdate: true,
      hasSecurityUpdate: true,
      securityReleases: [{ version: 'v26.15.0', date: '2026-12-07' }],
    });

    const notice = formatNodeFreshnessNotice(on2614, { portable: true });
    expect(notice).toContain('v26.14.0');
    expect(notice).toContain('v26.15.1');
    expect(notice).toContain('security update v26.15.0');

    const onNightly2613 = analyzeNodeReleaseIndex(sampleIndex, 'v26.13.1-nightly.1');
    expect(onNightly2613?.hasUpdate).toBe(true);
    expect(onNightly2613?.hasSecurityUpdate).toBe(true);
    expect(onNightly2613?.securityReleases.some((r) => r.version === 'v26.13.1')).toBe(true);

    const onLatest = analyzeNodeReleaseIndex(sampleIndex, 'v26.15.1');
    expect(onLatest).toEqual({
      currentVersion: 'v26.15.1',
      latestVersion: 'v26.15.1',
      latestDate: '2026-12-17',
      hasUpdate: false,
      hasSecurityUpdate: false,
      securityReleases: [],
    });
    expect(formatNodeFreshnessNotice(onLatest)).toBeNull();
  });

  it('uses fresh 24h cache without network calls, refreshes when stale, and degrades safely offline', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-node-freshness-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const cachePath = path.join(dir, 'node-release-cache.json');

    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount += 1;
      return {
        ok: true,
        status: 200,
        async json() {
          return [
            { version: 'v26.15.1', date: '2026-12-17', security: false },
            { version: 'v26.15.0', date: '2026-12-07', security: true },
            { version: 'v26.14.0', date: '2026-11-30', security: false },
          ];
        },
      } as unknown as Response;
    }) as typeof fetch;

    const t0 = Date.parse('2026-12-29T10:00:00.000Z');
    const first = await checkNodeFreshness({
      cachePath,
      currentVersion: 'v26.14.0',
      nowMs: t0,
      fetchImpl: mockFetch,
    });
    expect(fetchCount).toBe(1);
    expect(first?.fromCache).toBe(false);
    expect(first?.hasSecurityUpdate).toBe(true);
    expect(first?.latestVersion).toBe('v26.15.1');

    // Within 24h TTL: uses cache without calling fetch.
    const second = await checkNodeFreshness({
      cachePath,
      currentVersion: 'v26.14.0',
      nowMs: t0 + NODE_FRESHNESS_TTL_MS - 1_000,
      fetchImpl: (async () => {
        throw new Error('Should not hit network while cache is fresh');
      }) as typeof fetch,
    });
    expect(second?.fromCache).toBe(true);
    expect(second?.offlineFallback).toBe(false);
    expect(second?.securityReleases).toEqual([{ version: 'v26.15.0', date: '2026-12-07' }]);

    // After 24h TTL when offline: returns stale cache gracefully with offlineFallback=true.
    const offlineStale = await checkNodeFreshness({
      cachePath,
      currentVersion: 'v26.14.0',
      nowMs: t0 + NODE_FRESHNESS_TTL_MS + 1_000,
      fetchImpl: (async () => {
        throw new Error('Network unreachable');
      }) as typeof fetch,
    });
    expect(offlineStale?.fromCache).toBe(true);
    expect(offlineStale?.offlineFallback).toBe(true);
    expect(offlineStale?.latestVersion).toBe('v26.15.1');

    // After 24h TTL when online: refreshes cache.
    const refreshed = await checkNodeFreshness({
      cachePath,
      currentVersion: 'v26.15.1',
      nowMs: t0 + NODE_FRESHNESS_TTL_MS + 2_000,
      fetchImpl: mockFetch,
    });
    expect(fetchCount).toBe(2);
    expect(refreshed?.fromCache).toBe(false);
    expect(refreshed?.hasUpdate).toBe(false);

    // Offline with no cache returns null without throwing.
    const noCacheOffline = await checkNodeFreshness({
      cachePath: path.join(dir, 'missing-cache.json'),
      currentVersion: 'v26.14.0',
      fetchImpl: (async () => {
        throw new Error('Timeout');
      }) as typeof fetch,
    });
    expect(noCacheOffline).toBeNull();
  });
});

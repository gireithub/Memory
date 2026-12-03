import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from './storage';
import {
  computeMediaDiff,
  coreBundlesEqual,
  createSyncMediaBundle,
  hashDataUrl,
  isValidSyncBundle,
  isValidSyncBundleV1,
  isValidSyncBundleV2,
  isValidSyncMediaBundle,
  normalizeIncomingSyncBundle,
} from './syncSchema';
import type { SyncBundleV1, SyncBundleV2 } from '../types/peg';

const IMG_A = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const IMG_B = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';

function makeV1(overrides?: Partial<SyncBundleV1>): SyncBundleV1 {
  return {
    version: 1,
    exportedAt: 1000,
    deviceId: 'mac-v1',
    reviewLogs: [],
    overrides: {},
    settings: createDefaultSettings(),
    ...overrides,
  };
}

function makeV2(overrides?: Partial<SyncBundleV2>): SyncBundleV2 {
  return {
    version: 2,
    exportedAt: 2000,
    deviceId: 'mac-v2',
    reviewLogs: [],
    overrides: {},
    mediaIndex: {},
    settings: createDefaultSettings(),
    ...overrides,
  };
}

describe('syncSchema', () => {
  describe('hashDataUrl', () => {
    it('returns deterministic 16-char hex hashes and empty string for empty input', () => {
      expect(hashDataUrl('')).toBe('');
      const h1 = hashDataUrl(IMG_A);
      const h2 = hashDataUrl(IMG_A);
      const h3 = hashDataUrl(IMG_B);

      expect(h1).toMatch(/^[0-9a-f]{16}$/);
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
      expect(hashDataUrl(`${IMG_A}x`)).not.toBe(h1);
    });
  });

  describe('runtime validators', () => {
    it('distinguishes valid V1 and V2 bundles and rejects corrupted payloads', () => {
      const v1 = makeV1();
      const v2 = makeV2({
        mediaIndex: { '01': { hash: hashDataUrl(IMG_A), updatedAt: 1500 } },
        progressResetAt: 1200,
      });

      expect(isValidSyncBundleV1(v1)).toBe(true);
      expect(isValidSyncBundleV2(v1)).toBe(false);
      expect(isValidSyncBundle(v1)).toBe(true);

      expect(isValidSyncBundleV2(v2)).toBe(true);
      expect(isValidSyncBundleV1(v2)).toBe(false);
      expect(isValidSyncBundle(v2)).toBe(true);

      // Corrupted cases
      expect(isValidSyncBundle(null)).toBe(false);
      expect(isValidSyncBundle('bad')).toBe(false);
      expect(isValidSyncBundle({ ...v2, version: 3 })).toBe(false);
      expect(isValidSyncBundle({ ...v2, mediaIndex: null })).toBe(false);
      expect(
        isValidSyncBundle({ ...v2, mediaIndex: { '01': { hash: 123, updatedAt: 1 } } })
      ).toBe(false);
      expect(isValidSyncBundle({ ...v2, progressResetAt: -10 })).toBe(false);
      expect(isValidSyncBundle({ ...v2, progressResetAt: Number.NaN })).toBe(false);
      expect(isValidSyncBundle({ ...v1, overrides: [] })).toBe(false);
      expect(isValidSyncBundle({ ...v1, reviewLogs: 'not-an-array' })).toBe(false);
      expect(isValidSyncBundle({ ...v2, embeddedMedia: { '01': { num: '', hash: 'a', dataUrl: 'x', updatedAt: 1 } } })).toBe(false);
    });

    it('validates SyncMediaBundleV2 strictly', () => {
      const valid = createSyncMediaBundle(
        {
          '01': { num: '01', hash: hashDataUrl(IMG_A), dataUrl: IMG_A, updatedAt: 1000 },
        },
        2000
      );
      expect(isValidSyncMediaBundle(valid)).toBe(true);
      expect(isValidSyncMediaBundle({ ...valid, version: 1 })).toBe(false);
      expect(isValidSyncMediaBundle({ ...valid, assets: [] })).toBe(false);
      expect(
        isValidSyncMediaBundle({
          version: 2,
          updatedAt: 2000,
          assets: { '01': { num: '01', hash: 'abc', updatedAt: 1 } }, // missing dataUrl
        })
      ).toBe(false);
    });
  });

  describe('normalizeIncomingSyncBundle', () => {
    it('losslessly migrates V1 overrides with inline imageDataUrl into V2 core + extractedMedia', () => {
      const v1 = makeV1({
        overrides: {
          '07': {
            num: '07',
            personalNote: '灵气',
            imageDataUrl: IMG_A,
            updatedAt: 3500,
          },
          '08': {
            num: '08',
            personalNote: '无图笔记',
            updatedAt: 2500,
          },
        },
      });

      const { core, extractedMedia, migratedFromV1 } = normalizeIncomingSyncBundle(v1);
      expect(migratedFromV1).toBe(true);
      expect(core.version).toBe(2);
      expect((core.overrides['07'] as Record<string, unknown>).imageDataUrl).toBeUndefined();
      expect(core.overrides['07'].personalNote).toBe('灵气');
      expect(core.overrides['08'].personalNote).toBe('无图笔记');

      const expectedHash = hashDataUrl(IMG_A);
      expect(core.mediaIndex['07']).toEqual({ hash: expectedHash, updatedAt: 3500 });
      expect(core.mediaIndex['08']).toBeUndefined();
      expect(extractedMedia['07']).toEqual({
        num: '07',
        hash: expectedHash,
        dataUrl: IMG_A,
        updatedAt: 3500,
      });
    });

    it('separates embeddedMedia from a single-file V2 bundle into clean core + extractedMedia', () => {
      const hashB = hashDataUrl(IMG_B);
      const v2WithEmbedded = makeV2({
        mediaIndex: { '12': { hash: hashB, updatedAt: 4000 } },
        embeddedMedia: {
          '12': { num: '12', hash: hashB, dataUrl: IMG_B, updatedAt: 4000 },
        },
      });

      const { core, extractedMedia, migratedFromV1 } = normalizeIncomingSyncBundle(v2WithEmbedded);
      expect(migratedFromV1).toBe(false);
      expect(core.embeddedMedia).toBeUndefined();
      expect(extractedMedia['12']?.dataUrl).toBe(IMG_B);
      expect(core.mediaIndex['12']).toEqual({ hash: hashB, updatedAt: 4000 });
    });

    it('throws on invalid bundle data', () => {
      expect(() => normalizeIncomingSyncBundle({ version: 99 })).toThrow();
    });
  });

  describe('computeMediaDiff', () => {
    it('skips both pull and push when hashes and deletion states match', () => {
      const hA = hashDataUrl(IMG_A);
      const diff = computeMediaDiff(
        { '01': { hash: hA, updatedAt: 1000 }, '02': { hash: '', updatedAt: 2000, deleted: true } },
        { '01': { hash: hA, updatedAt: 1500 }, '02': { hash: '', updatedAt: 2500, deleted: true } }
      );
      expect(diff.hasPull).toBe(false);
      expect(diff.hasPush).toBe(false);
      expect(diff.needPull).toEqual([]);
      expect(diff.needPush).toEqual([]);
      expect(diff.remoteDeleted).toEqual([]);
      expect(diff.localDeleted).toEqual([]);
    });

    it('accurately computes needPull, needPush, remoteDeleted, and localDeleted', () => {
      const hA = hashDataUrl(IMG_A);
      const hB = hashDataUrl(IMG_B);

      const localIndex = {
        '01': { hash: hA, updatedAt: 1000 }, // remote updated to hB at 2000 -> needPull
        '02': { hash: hB, updatedAt: 3000 }, // local updated at 3000 vs remote hA at 1000 -> needPush
        '03': { hash: hA, updatedAt: 1000 }, // remote deleted at 2000 -> remoteDeleted
        '04': { hash: '', updatedAt: 4000, deleted: true }, // local deleted at 4000 -> localDeleted
        '05': { hash: hA, updatedAt: 1000 }, // only on local -> needPush
      };
      const remoteIndex = {
        '01': { hash: hB, updatedAt: 2000 },
        '02': { hash: hA, updatedAt: 1000 },
        '03': { hash: '', updatedAt: 2000, deleted: true },
        '04': { hash: hA, updatedAt: 1000 },
        '06': { hash: hB, updatedAt: 1000 }, // only on remote -> needPull
      };

      const diff = computeMediaDiff(localIndex, remoteIndex);
      expect(diff.needPull).toEqual(['01', '06']);
      expect(diff.needPush).toEqual(['02', '05']);
      expect(diff.remoteDeleted).toEqual(['03']);
      expect(diff.localDeleted).toEqual(['04']);
      expect(diff.hasPull).toBe(true);
      expect(diff.hasPush).toBe(true);
    });

    it('marks hasPush true when only a local tombstone deletes a remote image', () => {
      const hA = hashDataUrl(IMG_A);
      const diff = computeMediaDiff(
        { '09': { hash: '', updatedAt: 5000, deleted: true } },
        { '09': { hash: hA, updatedAt: 1000 } }
      );
      expect(diff.hasPull).toBe(false);
      expect(diff.hasPush).toBe(true);
      expect(diff.localDeleted).toEqual(['09']);
    });
  });

  describe('coreBundlesEqual', () => {
    it('is key-order independent and ignores exportedAt, deviceId, and embeddedMedia', () => {
      const settings = createDefaultSettings();
      const a = makeV2({
        exportedAt: 1000,
        deviceId: 'mac-1',
        overrides: {
          '02': { num: '02', personalNote: 'b', updatedAt: 200 },
          '01': { num: '01', personalNote: 'a', updatedAt: 100 },
        },
        mediaIndex: {
          '02': { hash: 'bbbb', updatedAt: 200 },
          '01': { hash: 'aaaa', updatedAt: 100 },
        },
        settings: { ...settings, dailyNewLimit: 12, updatedAt: 500 },
        embeddedMedia: {
          '01': { num: '01', hash: 'aaaa', dataUrl: IMG_A, updatedAt: 100 },
        },
      });

      const b = makeV2({
        exportedAt: 99999,
        deviceId: 'iphone-17',
        overrides: {
          '01': { updatedAt: 100, personalNote: 'a', num: '01' },
          '02': { updatedAt: 200, personalNote: 'b', num: '02' },
        },
        mediaIndex: {
          '01': { updatedAt: 100, hash: 'aaaa' },
          '02': { updatedAt: 200, hash: 'bbbb' },
        },
        settings: { ...settings, updatedAt: 500, dailyNewLimit: 12 },
      });

      expect(coreBundlesEqual(a, b)).toBe(true);
    });

    it('detects changes in progressResetAt, mediaIndex, overrides, or logs', () => {
      const base = makeV2();
      expect(coreBundlesEqual(base, makeV2({ progressResetAt: 5000 }))).toBe(false);
      expect(
        coreBundlesEqual(
          base,
          makeV2({ mediaIndex: { '01': { hash: 'abcd', updatedAt: 100 } } })
        )
      ).toBe(false);
      expect(
        coreBundlesEqual(
          base,
          makeV2({ overrides: { '01': { num: '01', personalNote: 'note', updatedAt: 100 } } })
        )
      ).toBe(false);
      expect(
        coreBundlesEqual(base, makeV2({ deletedReviewLogIds: ['deleted-log-1'] }))
      ).toBe(false);
    });

    it('rejects malformed nested elements in reviewLogs, overrides, pegResetAt, and deletedReviewLogIds', () => {
      const badLog = makeV2({
        reviewLogs: [
          {
            id: '',
            cardKey: '01:zh:forward',
            num: '01',
            track: 'zh',
            direction: 'forward',
            rating: 9 as 1,
            responseMs: 500,
            mode: 'flashcard',
            ts: 1000,
          },
        ],
      });
      expect(isValidSyncBundle(badLog)).toBe(false);

      const badOverride = makeV2({
        overrides: {
          '01': { num: '01', updatedAt: 'not-a-number' as unknown as number },
        },
      });
      expect(isValidSyncBundle(badOverride)).toBe(false);

      const badPegResetAt = makeV2({
        pegResetAt: { '01:zh': Number.POSITIVE_INFINITY },
      });
      expect(isValidSyncBundle(badPegResetAt)).toBe(false);

      const badDeletedIds = makeV2({
        deletedReviewLogIds: [123 as unknown as string],
      });
      expect(isValidSyncBundle(badDeletedIds)).toBe(false);
    });

    it('computeMediaDiff pulls missing binaries instead of pushing empty metadata', () => {
      const localIndex = { '01': { hash: 'hash-a', updatedAt: 200 } };
      const remoteIndex = { '01': { hash: 'hash-a', updatedAt: 100 } };
      const diffWithoutBinary = computeMediaDiff(localIndex, remoteIndex, {});
      expect(diffWithoutBinary.needPull).toEqual(['01']);
      expect(diffWithoutBinary.needPush).toEqual([]);

      const diffWithBinary = computeMediaDiff(localIndex, remoteIndex, {
        '01': { num: '01', dataUrl: 'data:image/webp;base64,AAA', hash: 'hash-a', updatedAt: 200 },
      });
      expect(diffWithBinary.needPull).toEqual([]);
      expect(diffWithBinary.needPush).toEqual([]);
    });
  });
});

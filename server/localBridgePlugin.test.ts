import http from 'node:http';
import { Duplex, PassThrough } from 'node:stream';
import type { Socket } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  areBundlesSemanticallyEqual,
  createLocalBridgeMiddleware,
  deriveMediaSyncPath,
  detectBundleRegression,
  formatLocalIsoWeekPart,
  formatLocalMonthPart,
  isValidSyncBundleObject,
  isValidSyncMediaBundleObject,
  type LocalBridgeOptions,
} from './localBridgePlugin';

interface HttpJsonResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json: any;
  text: string;
}

interface RawRequestOptions {
  headers?: Record<string, string>;
  rawBody?: string | Buffer;
  remoteAddress?: string;
}

interface TestHarness {
  request: (
    method: string,
    urlPath: string,
    body?: unknown
  ) => Promise<HttpJsonResponse>;
  rawRequest: (
    method: string,
    urlPath: string,
    opts?: RawRequestOptions
  ) => Promise<HttpJsonResponse>;
  tempRoot: string;
  projectRoot: string;
  icloudRoot: string;
  backupsRoot: string;
  close: () => Promise<void>;
}

/**
 * Creates a full-duplex pair of Node streams mimicking a TCP socket pair so real
 * `http.Server` and `http.request` exchange genuine HTTP/1.1 frames without needing
 * OS port binding permissions.
 */
function createSocketPair(): { clientSocket: Socket; serverSocket: Socket } {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();

  const makeEnd = (readable: PassThrough, writable: PassThrough): Socket => {
    const duplex = new Duplex({
      read() {
        // Data is pushed via 'data' listener below
      },
      write(chunk, encoding, callback) {
        writable.write(chunk, encoding, callback);
      },
      final(callback) {
        writable.end();
        callback();
      },
      destroy(err, callback) {
        readable.destroy();
        writable.destroy();
        callback(err);
      },
    });

    readable.on('data', (chunk) => {
      duplex.push(chunk);
    });
    readable.on('end', () => {
      duplex.push(null);
    });

    // Minimal net.Socket compatibility shims used by node:http
    const sock = duplex as unknown as Socket & {
      remoteAddress: string;
      remotePort: number;
      localAddress: string;
      localPort: number;
      setTimeout: (ms: number, cb?: () => void) => Socket;
      setNoDelay: () => Socket;
      setKeepAlive: () => Socket;
      ref: () => Socket;
      unref: () => Socket;
    };
    sock.remoteAddress = '127.0.0.1';
    sock.remotePort = 0;
    sock.localAddress = '127.0.0.1';
    sock.localPort = 0;
    sock.setTimeout = () => sock;
    sock.setNoDelay = () => sock;
    sock.setKeepAlive = () => sock;
    sock.ref = () => sock;
    sock.unref = () => sock;
    return sock;
  };

  return {
    clientSocket: makeEnd(serverToClient, clientToServer),
    serverSocket: makeEnd(clientToServer, serverToClient),
  };
}

async function createHarness(options: Partial<LocalBridgeOptions> = {}): Promise<TestHarness> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'memory-bridge-test-'));
  const projectRoot = path.join(tempRoot, 'project');
  const icloudRoot = path.join(tempRoot, 'icloud');
  const backupsRoot = path.join(projectRoot, 'backups');
  await fs.mkdir(projectRoot, { recursive: true });
  await fs.mkdir(icloudRoot, { recursive: true });

  const middleware = createLocalBridgeMiddleware({
    projectRoot,
    icloudRoot,
    backupsRoot,
    ...options,
  });

  const server = http.createServer((req, res) => {
    void middleware(req, res, () => {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'not found' }));
    });
  });

  const request = (
    method: string,
    urlPath: string,
    body?: unknown
  ): Promise<HttpJsonResponse> => {
    return new Promise((resolve, reject) => {
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const { clientSocket, serverSocket } = createSocketPair();
      server.emit('connection', serverSocket);

      const req = http.request(
        {
          method,
          path: urlPath,
          hostname: '127.0.0.1',
          headers: {
            connection: 'close',
            ...(payload !== undefined
              ? {
                  'content-type': 'application/json',
                  'content-length': Buffer.byteLength(payload),
                }
              : {}),
          },
          createConnection: () => clientSocket,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let parsed: unknown = null;
            try {
              parsed = text ? JSON.parse(text) : null;
            } catch {
              parsed = null;
            }
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              json: parsed,
              text,
            });
          });
          res.on('error', reject);
        }
      );

      req.on('error', reject);
      if (payload !== undefined) {
        req.write(payload);
      }
      req.end();
    });
  };

  const rawRequest = (
    method: string,
    urlPath: string,
    opts: RawRequestOptions = {}
  ): Promise<HttpJsonResponse> => {
    return new Promise((resolve, reject) => {
      const payload = opts.rawBody;
      const { clientSocket, serverSocket } = createSocketPair();
      if (opts.remoteAddress) {
        (serverSocket as unknown as { remoteAddress: string }).remoteAddress = opts.remoteAddress;
      }
      server.emit('connection', serverSocket);

      const byteLen =
        payload === undefined
          ? undefined
          : typeof payload === 'string'
            ? Buffer.byteLength(payload)
            : payload.length;

      const req = http.request(
        {
          method,
          path: urlPath,
          hostname: '127.0.0.1',
          headers: {
            connection: 'close',
            ...(byteLen !== undefined ? { 'content-length': byteLen } : {}),
            ...(opts.headers ?? {}),
          },
          createConnection: () => clientSocket,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            let parsed: unknown = null;
            try {
              parsed = text ? JSON.parse(text) : null;
            } catch {
              parsed = null;
            }
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              json: parsed,
              text,
            });
          });
          res.on('error', reject);
        }
      );

      req.on('error', reject);
      if (payload !== undefined) {
        req.write(payload);
      }
      req.end();
    });
  };

  return {
    request,
    rawRequest,
    tempRoot,
    projectRoot,
    icloudRoot,
    backupsRoot,
    close: async () => {
      server.close();
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

function makeV1Bundle(overrides: Record<string, unknown> = {}) {
  return {
    version: 1 as const,
    exportedAt: 1700000000000,
    deviceId: 'mac-v1',
    reviewLogs: [
      { id: 'log-1', num: '00', track: 'zh', direction: 'n2w', rating: 3, ts: 1700000000000 },
    ],
    overrides: {
      '00': {
        zhWord: '望远镜',
        imageDataUrl: 'data:image/png;base64,AAAA',
        updatedAt: 1700000000000,
      },
    },
    settings: { primaryTrack: 'zh', updatedAt: 1700000000000 },
    pegsMarkdown: '# pegs',
    studySessions: [{ id: 'sess-1', ts: 1700000000000 }],
    dailyNotes: { '2026-01-01': { date: '2026-01-01', text: 'good', updatedAt: 1700000000000 } },
    ...overrides,
  };
}

function makeV2Bundle(overrides: Record<string, unknown> = {}) {
  return {
    version: 2 as const,
    exportedAt: 1700000100000,
    deviceId: 'mac-v2',
    reviewLogs: [
      { id: 'log-1', num: '00', track: 'zh', direction: 'n2w', rating: 3, ts: 1700000000000 },
      { id: 'log-2', num: '01', track: 'en', direction: 'n2w', rating: 4, ts: 1700000050000 },
    ],
    overrides: {
      '00': { zhWord: '望远镜', updatedAt: 1700000100000 },
    },
    mediaIndex: {
      '00': { hash: 'abc123', updatedAt: 1700000100000 },
    },
    settings: { primaryTrack: 'zh', updatedAt: 1700000100000 },
    progressResetAt: 1699999900000,
    ...overrides,
  };
}

function makeMediaBundle(overrides: Record<string, unknown> = {}) {
  return {
    version: 2 as const,
    updatedAt: 1700000100000,
    assets: {
      '00': {
        num: '00',
        hash: 'abc123',
        dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
        updatedAt: 1700000100000,
      },
    },
    ...overrides,
  };
}

function generateValidPegsMarkdown(count = 110): string {
  const lines: string[] = ['# 数字桩'];
  for (let i = 0; i < count; i++) {
    const num = i < 10 ? String(i) : i < 20 ? String(i - 10).padStart(2, '0') : String(i - 10);
    lines.push(`- ${num}--中文${i}--word${i}`);
  }
  return lines.join('\n') + '\n';
}

describe('localBridgePlugin pure helpers', () => {
  it('derives sibling sync-media.json paths accurately', () => {
    expect(deriveMediaSyncPath('/a/b/sync.json')).toBe('/a/b/sync-media.json');
    expect(deriveMediaSyncPath('/a/b/SYNC.JSON')).toBe('/a/b/sync-media.json');
    expect(deriveMediaSyncPath('/a/b/custom-backup.json')).toBe('/a/b/custom-backup-media.json');
    expect(deriveMediaSyncPath('/a/b/sync-media.json')).toBe('/a/b/sync-media.json');
  });

  it('validates V1 and V2 sync bundles and rejects malformed payloads', () => {
    expect(isValidSyncBundleObject(makeV1Bundle())).toBe(true);
    expect(isValidSyncBundleObject(makeV2Bundle())).toBe(true);
    expect(isValidSyncBundleObject({ ...makeV2Bundle(), mediaIndex: undefined })).toBe(false);
    expect(isValidSyncBundleObject({ ...makeV2Bundle(), progressResetAt: 'bad' })).toBe(false);
    expect(isValidSyncBundleObject({ ...makeV1Bundle(), version: 3 })).toBe(false);
    expect(isValidSyncBundleObject(null)).toBe(false);
  });

  it('validates SyncMediaBundleV2 payloads', () => {
    expect(isValidSyncMediaBundleObject(makeMediaBundle())).toBe(true);
    expect(isValidSyncMediaBundleObject({ version: 2, updatedAt: 1, assets: {} })).toBe(true);
    expect(isValidSyncMediaBundleObject({ version: 1, assets: {} })).toBe(false);
    expect(
      isValidSyncMediaBundleObject({
        version: 2,
        assets: { '00': { hash: 123, dataUrl: 'x', updatedAt: 1 } },
      })
    ).toBe(false);
  });

  it('formats ISO week and month keys accurately across year boundaries', () => {
    expect(formatLocalIsoWeekPart(new Date(2026, 11, 2, 12, 0, 0).getTime())).toBe('2026-W49');
    expect(formatLocalIsoWeekPart(new Date(2026, 11, 31, 12, 0, 0).getTime())).toBe('2026-W53');
    expect(formatLocalIsoWeekPart(new Date(2027, 0, 1, 12, 0, 0).getTime())).toBe('2026-W53');
    expect(formatLocalIsoWeekPart(new Date(2027, 0, 4, 12, 0, 0).getTime())).toBe('2027-W01');
    expect(formatLocalMonthPart(new Date(2026, 11, 2, 12, 0, 0).getTime())).toBe('2026-12');
  });

  it('compares bundles semantically ignoring exportedAt and detects regressions', () => {
    const base = makeV2Bundle({ exportedAt: 1000 });
    const sameContent = makeV2Bundle({ exportedAt: 9999 });
    expect(areBundlesSemanticallyEqual(base, sameContent)).toBe(true);

    const grown = makeV2Bundle({
      reviewLogs: [...base.reviewLogs, { id: 'log-3', ts: 1700000090000 }],
    });
    expect(areBundlesSemanticallyEqual(base, grown)).toBe(false);
    expect(detectBundleRegression(base, grown)).toBeNull();

    const reset = makeV2Bundle({ progressResetAt: base.progressResetAt + 5000, reviewLogs: [] });
    expect(detectBundleRegression(base, reset)).toBe('pre-reset');

    const droppedLogs = makeV2Bundle({ reviewLogs: base.reviewLogs.slice(0, 1) });
    expect(detectBundleRegression(base, droppedLogs)).toBe('data-drop');
  });
});

describe('localBridgePlugin HTTP integration', () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await createHarness();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await harness.close();
  });

  it('GET /api/local/status reports project, sync, media, and pathError states', async () => {
    const res1 = await harness.request('GET', '/api/local/status');
    expect(res1.status).toBe(200);
    expect(res1.json.available).toBe(true);
    expect(res1.json.icloudRootExists).toBe(true);
    expect(res1.json.syncFileExists).toBe(false);
    expect(res1.json.mediaFileExists).toBe(false);
    expect(res1.json.pegsMdExists).toBe(false);
    expect(res1.json.pathError).toBeNull();
    expect(res1.json.resolvedSyncPath).toBe(path.join(harness.projectRoot, 'sync.json'));
    expect(res1.json.resolvedMediaPath).toBe(path.join(harness.projectRoot, 'sync-media.json'));

    // Invalid path on /status returns 200 with pathError
    const resErr = await harness.request(
      'GET',
      `/api/local/status?syncPath=${encodeURIComponent('/etc/evil.json')}`
    );
    expect(resErr.status).toBe(200);
    expect(resErr.json.pathError).toContain('仅允许读写');
    expect(resErr.json.syncFileExists).toBe(false);
  });

  it('handles /api/local/icloud-sync for V1, V2, corrupted files, duplicates, and beacon mode', async () => {
    // 1. Missing initially
    const getMissing = await harness.request('GET', '/api/local/icloud-sync');
    expect(getMissing.status).toBe(200);
    expect(getMissing.json).toMatchObject({ exists: false, corrupted: false, bundle: null });

    // 2. Write V1 bundle
    const v1 = makeV1Bundle();
    const postV1 = await harness.request('POST', '/api/local/icloud-sync', { bundle: v1 });
    expect(postV1.status).toBe(200);
    expect(postV1.json.ok).toBe(true);

    const getV1 = await harness.request('GET', '/api/local/icloud-sync');
    expect(getV1.json.exists).toBe(true);
    expect(getV1.json.corrupted).toBe(false);
    expect(getV1.json.bundle.version).toBe(1);

    // 3. Drop a duplicate file ("sync 2.json") and stray iOS text file ("文本.txt")
    await fs.writeFile(
      path.join(harness.projectRoot, 'sync 2.json'),
      JSON.stringify(makeV1Bundle({ exportedAt: 1700000005000 })),
      'utf8'
    );
    await fs.writeFile(path.join(harness.projectRoot, '文本.txt'), 'sync.json\n', 'utf8');

    const getWithDup = await harness.request('GET', '/api/local/icloud-sync');
    expect(getWithDup.json.extraBundles).toHaveLength(1);
    expect(getWithDup.json.extraBundles[0].filename).toBe('sync 2.json');

    // 4. Write V2 bundle and absorb duplicates
    const v2 = makeV2Bundle();
    const postV2 = await harness.request('POST', '/api/local/icloud-sync', {
      bundle: v2,
      absorbedDuplicates: ['sync 2.json'],
    });
    expect(postV2.status).toBe(200);

    // Duplicate & stray text file should be cleaned up
    await expect(fs.stat(path.join(harness.projectRoot, 'sync 2.json'))).rejects.toThrow();
    await expect(fs.stat(path.join(harness.projectRoot, '文本.txt'))).rejects.toThrow();

    const getV2 = await harness.request('GET', '/api/local/icloud-sync');
    expect(getV2.json.bundle.version).toBe(2);
    expect(getV2.json.bundle.progressResetAt).toBe(1699999900000);

    // 5. Beacon mode fast atomic write skips creating extra recent backups
    const recentBefore = await fs.readdir(path.join(harness.backupsRoot, 'recent'));
    const beaconBundle = makeV2Bundle({ exportedAt: 1700000200000, deviceId: 'beacon-dev' });
    const postBeacon = await harness.request('POST', '/api/local/icloud-sync', {
      bundle: beaconBundle,
      mode: 'beacon',
    });
    expect(postBeacon.status).toBe(200);
    expect(postBeacon.json.ok).toBe(true);
    expect(postBeacon.json.mode).toBe('beacon');

    const recentAfter = await fs.readdir(path.join(harness.backupsRoot, 'recent'));
    expect(recentAfter.length).toBe(recentBefore.length);
    const diskContent = JSON.parse(
      await fs.readFile(path.join(harness.projectRoot, 'sync.json'), 'utf8')
    );
    expect(diskContent.deviceId).toBe('beacon-dev');

    // 6. Reject invalid bundle with 400 and keep disk intact
    const postBad = await harness.request('POST', '/api/local/icloud-sync', {
      bundle: { version: 2, reviewLogs: [] },
    });
    expect(postBad.status).toBe(400);

    // 7. Corrupted sync.json returns corrupted: true with latestBackup metadata
    await fs.writeFile(path.join(harness.projectRoot, 'sync.json'), '{truncated json', 'utf8');
    const getCorrupt = await harness.request('GET', '/api/local/icloud-sync');
    expect(getCorrupt.status).toBe(200);
    expect(getCorrupt.json.exists).toBe(true);
    expect(getCorrupt.json.corrupted).toBe(true);
    expect(getCorrupt.json.bundle).toBeNull();
    expect(getCorrupt.json.latestBackup).not.toBeNull();
  });

  it('handles GET and POST /api/local/icloud-media with sibling path derivation', async () => {
    const getMissing = await harness.request('GET', '/api/local/icloud-media');
    expect(getMissing.status).toBe(200);
    expect(getMissing.json.exists).toBe(false);
    expect(getMissing.json.bundle).toBeNull();
    expect(getMissing.json.resolvedPath).toBe(path.join(harness.projectRoot, 'sync-media.json'));

    // Reject invalid media payload
    const postBad = await harness.request('POST', '/api/local/icloud-media', {
      bundle: { version: 1, assets: {} },
    });
    expect(postBad.status).toBe(400);

    // Write valid media bundle
    const media = makeMediaBundle();
    const postMedia = await harness.request('POST', '/api/local/icloud-media', { bundle: media });
    expect(postMedia.status).toBe(200);
    expect(postMedia.json.ok).toBe(true);
    expect(postMedia.json.savedPath).toBe(path.join(harness.projectRoot, 'sync-media.json'));

    // Read back media bundle
    const getMedia = await harness.request('GET', '/api/local/icloud-media');
    expect(getMedia.status).toBe(200);
    expect(getMedia.json.exists).toBe(true);
    expect(getMedia.json.corrupted).toBe(false);
    expect(getMedia.json.bundle).toEqual(media);

    // Custom syncPath inside icloudRoot derives sibling custom-media.json
    const customSync = path.join(harness.icloudRoot, 'nested', 'custom.json');
    const postCustomMedia = await harness.request('POST', '/api/local/icloud-media', {
      syncPath: customSync,
      bundle: media,
    });
    expect(postCustomMedia.status).toBe(200);
    expect(postCustomMedia.json.savedPath).toBe(
      path.join(harness.icloudRoot, 'nested', 'custom-media.json')
    );

    // Corrupted media file handled gracefully
    await fs.writeFile(path.join(harness.projectRoot, 'sync-media.json'), 'not-json', 'utf8');
    const getCorruptMedia = await harness.request('GET', '/api/local/icloud-media');
    expect(getCorruptMedia.status).toBe(200);
    expect(getCorruptMedia.json.exists).toBe(true);
    expect(getCorruptMedia.json.corrupted).toBe(true);
    expect(getCorruptMedia.json.bundle).toBeNull();
  });

  it('caches /api/local/backups metadata by mtimeMs+size and restores backups safely', async () => {
    // Seed V1 and V2 backups via two normal sync writes
    await harness.request('POST', '/api/local/icloud-sync', { bundle: makeV1Bundle() });
    await harness.request('POST', '/api/local/icloud-sync', { bundle: makeV2Bundle() });

    const readSpy = vi.spyOn(fs, 'readFile');

    // First call populates cache (reads recent + daily backup files)
    const firstRes = await harness.request('GET', '/api/local/backups');
    expect(firstRes.status).toBe(200);
    expect(firstRes.json.backups.length).toBeGreaterThanOrEqual(2);
    const readsOnCold = readSpy.mock.calls.length;
    expect(readsOnCold).toBeGreaterThanOrEqual(2);

    // Second call hits in-memory metadata cache -> ZERO fs.readFile calls!
    readSpy.mockClear();
    const secondRes = await harness.request('GET', '/api/local/backups');
    expect(secondRes.status).toBe(200);
    expect(secondRes.json.backups).toEqual(firstRes.json.backups);
    expect(readSpy).toHaveBeenCalledTimes(0);

    // Mutate one backup file -> cache invalidates only that file and re-reads it
    const targetBackup = firstRes.json.backups[0] as { id: string };
    const targetFullPath = path.join(harness.backupsRoot, targetBackup.id);
    const updatedBundle = makeV2Bundle({
      exportedAt: 1700000999000,
      reviewLogs: [
        { id: 'l1', ts: 1 },
        { id: 'l2', ts: 2 },
        { id: 'l3', ts: 3 },
      ],
    });
    await fs.writeFile(targetFullPath, JSON.stringify(updatedBundle, null, 2), 'utf8');

    readSpy.mockClear();
    const thirdRes = await harness.request('GET', '/api/local/backups');
    expect(readSpy).toHaveBeenCalledTimes(1);
    const updatedMeta = thirdRes.json.backups.find((b: { id: string }) => b.id === targetBackup.id);
    expect(updatedMeta.reviewLogsCount).toBe(3);

    // Corrupt current sync.json and restore from backup
    await fs.writeFile(path.join(harness.projectRoot, 'sync.json'), '{broken', 'utf8');
    const restoreRes = await harness.request('POST', '/api/local/backups/restore', {
      id: targetBackup.id,
    });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.json.ok).toBe(true);
    expect(restoreRes.json.restoredFrom).toBe(targetBackup.id);
    expect(restoreRes.json.bundle.reviewLogs).toHaveLength(3);

    // Verify corrupted sync.json was preserved in backups/corrupted-*.json
    const rootBackupFiles = await fs.readdir(harness.backupsRoot);
    expect(rootBackupFiles.some((f) => f.startsWith('corrupted-') && f.endsWith('.json'))).toBe(
      true
    );
  });

  it('enforces 110-peg validation on /api/local/write-pegs-md and reads via /api/local/pegs-md', async () => {
    const getEmpty = await harness.request('GET', '/api/local/pegs-md');
    expect(getEmpty.json).toEqual({ exists: false, content: null, mtimeMs: null });

    // Reject 109 pegs
    const badRes = await harness.request('POST', '/api/local/write-pegs-md', {
      content: generateValidPegsMarkdown(109),
    });
    expect(badRes.status).toBe(400);
    expect(badRes.json.error).toContain('期望 110 条数字桩');

    // Accept exactly 110 pegs
    const validMd = generateValidPegsMarkdown(110);
    const okRes = await harness.request('POST', '/api/local/write-pegs-md', { content: validMd });
    expect(okRes.status).toBe(200);
    expect(okRes.json.ok).toBe(true);
    expect(okRes.json.count).toBe(110);

    const getFilled = await harness.request('GET', '/api/local/pegs-md');
    expect(getFilled.json.exists).toBe(true);
    expect(getFilled.json.content).toBe(validMd);
  });

  it('rejects path traversal, prefix spoofing, and non-json sync paths', async () => {
    const evilPaths = [
      '../outside.json',
      '/etc/passwd.json',
      `${harness.projectRoot}-evil/sync.json`,
      path.join(harness.tempRoot, 'escaped.json'),
    ];

    for (const evil of evilPaths) {
      const getSync = await harness.request(
        'GET',
        `/api/local/icloud-sync?syncPath=${encodeURIComponent(evil)}`
      );
      expect(getSync.status).toBe(403);

      const postSync = await harness.request('POST', '/api/local/icloud-sync', {
        syncPath: evil,
        bundle: makeV2Bundle(),
      });
      expect(postSync.status).toBe(403);

      const getMedia = await harness.request(
        'GET',
        `/api/local/icloud-media?syncPath=${encodeURIComponent(evil)}`
      );
      expect(getMedia.status).toBe(403);

      const postMedia = await harness.request('POST', '/api/local/icloud-media', {
        syncPath: evil,
        bundle: makeMediaBundle(),
      });
      expect(postMedia.status).toBe(403);
    }

    // Non-.json inside allowed root -> 400
    const nonJsonRes = await harness.request(
      'GET',
      `/api/local/icloud-sync?syncPath=${encodeURIComponent('notes.txt')}`
    );
    expect(nonJsonRes.status).toBe(400);

    // Backup restore path traversal -> 403
    const evilRestore = await harness.request('POST', '/api/local/backups/restore', {
      id: '../sync.json',
    });
    expect(evilRestore.status).toBe(403);

    // Nonexistent backup -> 404
    const missingRestore = await harness.request('POST', '/api/local/backups/restore', {
      id: 'recent/nonexistent.json',
    });
    expect(missingRestore.status).toBe(404);
  });

  it('enforces GFS tiers, 10-min recent throttling, safety vault on regressions, manual backup, and corrupted pruning', async () => {
    const gfsHarness = await createHarness({
      recentIntervalMs: 10 * 60 * 1000,
      maxRecentBackups: 2,
      maxSafetyBackups: 3,
      maxCorruptedBackups: 2,
    });

    try {
      const b1 = makeV2Bundle({ exportedAt: 1700000100000 });
      const b2 = makeV2Bundle({
        exportedAt: 1700000105000,
        reviewLogs: [...b1.reviewLogs, { id: 'log-3', ts: 1700000105000 }],
      });
      const b3 = makeV2Bundle({
        exportedAt: 1700000110000,
        reviewLogs: [...b2.reviewLogs, { id: 'log-4', ts: 1700000110000 }],
      });

      // Rapid back-to-back writes within 10 min should produce only 1 recent file + daily/weekly/monthly
      await gfsHarness.request('POST', '/api/local/icloud-sync', { bundle: b1 });
      await gfsHarness.request('POST', '/api/local/icloud-sync', { bundle: b2 });
      await gfsHarness.request('POST', '/api/local/icloud-sync', { bundle: b3 });

      const recentFiles = await fs.readdir(path.join(gfsHarness.backupsRoot, 'recent'));
      const dailyFiles = await fs.readdir(path.join(gfsHarness.backupsRoot, 'daily'));
      const weeklyFiles = await fs.readdir(path.join(gfsHarness.backupsRoot, 'weekly'));
      const monthlyFiles = await fs.readdir(path.join(gfsHarness.backupsRoot, 'monthly'));

      expect(recentFiles).toHaveLength(1);
      expect(dailyFiles).toHaveLength(1);
      expect(weeklyFiles).toHaveLength(1);
      expect(monthlyFiles).toHaveLength(1);

      // Regression write (progressResetAt increases, reviewLogs cleared) triggers safety/ pre-reset archive immediately
      const resetBundle = makeV2Bundle({
        exportedAt: 1700000120000,
        reviewLogs: [],
        progressResetAt: b3.progressResetAt + 10000,
      });
      await gfsHarness.request('POST', '/api/local/icloud-sync', { bundle: resetBundle });

      const safetyAfterReset = await fs.readdir(path.join(gfsHarness.backupsRoot, 'safety'));
      expect(safetyAfterReset.some((f) => f.includes('-pre-reset.json'))).toBe(true);

      // Manual backup endpoint creates a safety/ manual snapshot
      const manualRes = await gfsHarness.request('POST', '/api/local/backups/manual', {
        bundle: b3,
      });
      expect(manualRes.status).toBe(200);
      expect(manualRes.json.ok).toBe(true);
      expect(manualRes.json.backup.kind).toBe('safety');
      expect(manualRes.json.backup.reason).toBe('manual');

      // Listing returns all tiers + stats
      const listRes = await gfsHarness.request('GET', '/api/local/backups');
      expect(listRes.status).toBe(200);
      expect(listRes.json.stats.totalCount).toBe(listRes.json.backups.length);
      expect(listRes.json.stats.totalSizeBytes).toBeGreaterThan(0);
      const kinds = new Set(listRes.json.backups.map((b: { kind: string }) => b.kind));
      expect(kinds.has('safety')).toBe(true);
      expect(kinds.has('recent')).toBe(true);
      expect(kinds.has('daily')).toBe(true);
      expect(kinds.has('weekly')).toBe(true);
      expect(kinds.has('monthly')).toBe(true);

      // Corrupted files are pruned to maxCorruptedBackups (2) on repeated corrupted restores
      const manualBackupId = manualRes.json.backup.id as string;
      for (let i = 0; i < 3; i += 1) {
        const syncPath = path.join(gfsHarness.projectRoot, 'sync.json');
        await fs.writeFile(syncPath, `{broken-${i}`, 'utf8');
        const t = new Date(Date.now() + (i + 1) * 5000);
        await fs.utimes(syncPath, t, t);
        const r = await gfsHarness.request('POST', '/api/local/backups/restore', {
          id: manualBackupId,
        });
        expect(r.status).toBe(200);
      }
      const rootEntries = await fs.readdir(gfsHarness.backupsRoot);
      const corruptedFiles = rootEntries.filter(
        (f) => f.startsWith('corrupted-') && f.endsWith('.json')
      );
      expect(corruptedFiles).toHaveLength(2);
    } finally {
      await gfsHarness.close();
    }
  });

  it('enforces loopback, CSRF headers, Content-Type, protected paths, and symlink boundaries', async () => {
    // 1. Non-loopback remoteAddress rejected when allowRemote is false
    const nonLoopback = await harness.rawRequest('GET', '/api/local/status', {
      remoteAddress: '192.168.1.88',
    });
    expect(nonLoopback.status).toBe(403);

    // 2. Cross-site Sec-Fetch-Site rejected
    const crossSite = await harness.rawRequest('GET', '/api/local/status', {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);

    // 3. Mismatched Origin rejected
    const badOrigin = await harness.rawRequest('POST', '/api/local/icloud-sync', {
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      rawBody: JSON.stringify({ bundle: makeV1Bundle() }),
    });
    expect(badOrigin.status).toBe(403);

    // 4. Non-JSON Content-Type on POST rejected with 415
    const wrongCt = await harness.rawRequest('POST', '/api/local/icloud-sync', {
      headers: { 'content-type': 'text/plain' },
      rawBody: JSON.stringify({ bundle: makeV1Bundle() }),
    });
    expect(wrongCt.status).toBe(415);

    // 5. Protected package.json target rejected with 403
    const pkgPath = path.join(harness.projectRoot, 'package.json');
    const pkgWrite = await harness.request('POST', '/api/local/icloud-sync', {
      syncPath: pkgPath,
      bundle: makeV1Bundle(),
    });
    expect(pkgWrite.status).toBe(403);

    // 6. Media companion file (*-media.json) rejected as core syncPath with 400
    const mediaPathWrite = await harness.request('POST', '/api/local/icloud-sync', {
      syncPath: path.join(harness.projectRoot, 'sync-media.json'),
      bundle: makeV1Bundle(),
    });
    expect(mediaPathWrite.status).toBe(400);

    // 7. Symlink escaping allowed roots rejected with 403
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'memory-outside-'));
    try {
      const symlinkDir = path.join(harness.projectRoot, 'escape-link');
      await fs.symlink(outsideDir, symlinkDir);
      const escapeRes = await harness.request('POST', '/api/local/icloud-sync', {
        syncPath: path.join(symlinkDir, 'sync.json'),
        bundle: makeV1Bundle(),
      });
      expect(escapeRes.status).toBe(403);
    } finally {
      await fs.rm(outsideDir, { recursive: true, force: true });
    }
  });

  it('returns 400 for malformed JSON and clean JSON 413 for >25MB body', async () => {
    const badJson = await harness.rawRequest('POST', '/api/local/icloud-sync', {
      headers: { 'content-type': 'application/json' },
      rawBody: '{"broken":',
    });
    expect(badJson.status).toBe(400);

    const oversize = Buffer.alloc(25 * 1024 * 1024 + 512, 97);
    const tooLarge = await harness.rawRequest('POST', '/api/local/icloud-sync', {
      headers: { 'content-type': 'application/json' },
      rawBody: oversize,
    });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.json.error).toContain('25MB');
  });

  it('serializes concurrent writes with withWriteLock without corrupting JSON', async () => {
    const bundles = Array.from({ length: 6 }, (_, i) =>
      makeV1Bundle({ exportedAt: 1000 + i, deviceId: `dev-${i}` })
    );
    const responses = await Promise.all(
      bundles.map((bundle) => harness.request('POST', '/api/local/icloud-sync', { bundle }))
    );
    expect(responses.every((r) => r.status === 200)).toBe(true);

    const finalRaw = await fs.readFile(path.join(harness.projectRoot, 'sync.json'), 'utf8');
    const parsed = JSON.parse(finalRaw) as { version: number; deviceId: string };
    expect(parsed.version).toBe(1);
    expect(parsed.deviceId).toMatch(/^dev-\d$/);
  });

  it('handles beacon expectedMtimeMs 409 conflict, regression safety backup, media drop backup, write-pegs-md uniqueness, safety split pruning, and DST ISO weeks', async () => {
    // 1. Seed initial bundle with 3 logs + mtime
    const logSeeds = [1, 2, 3].map((i) => ({ id: `l-${i}`, ts: 1000 + i }));
    const seedRes = await harness.request('POST', '/api/local/icloud-sync', {
      bundle: makeV1Bundle({ reviewLogs: logSeeds }),
    });
    expect(seedRes.status).toBe(200);
    const realMtimeMs = seedRes.json.mtimeMs as number;

    // 2. Beacon with stale expectedMtimeMs returns 409 Conflict
    const conflictRes = await harness.request('POST', '/api/local/icloud-sync', {
      mode: 'beacon',
      expectedMtimeMs: realMtimeMs - 5000,
      bundle: makeV1Bundle({ reviewLogs: [] }),
    });
    expect(conflictRes.status).toBe(409);

    // 3. Beacon with matching mtimeMs but fewer logs still archives safety data-drop snapshot
    const regressedBeacon = await harness.request('POST', '/api/local/icloud-sync', {
      mode: 'beacon',
      expectedMtimeMs: realMtimeMs,
      bundle: makeV1Bundle({ reviewLogs: [] }),
    });
    expect(regressedBeacon.status).toBe(200);
    const safetyDir = path.join(harness.backupsRoot, 'safety');
    const safetyFilesAfterBeacon = await fs.readdir(safetyDir);
    expect(safetyFilesAfterBeacon.some((f) => f.includes('-data-drop.json'))).toBe(true);

    // 4. Media asset drop archives aux media-safety-*.json before overwrite
    const m1 = await harness.request('POST', '/api/local/icloud-media', {
      bundle: {
        version: 2,
        type: 'media',
        updatedAt: 1000,
        assets: {
          '01': { num: '01', dataUrl: 'data:image/png;base64,AAA', hash: 'h1', updatedAt: 1000 },
          '02': { num: '02', dataUrl: 'data:image/png;base64,BBB', hash: 'h2', updatedAt: 1000 },
        },
      },
    });
    expect(m1.status).toBe(200);
    const m2 = await harness.request('POST', '/api/local/icloud-media', {
      bundle: {
        version: 2,
        type: 'media',
        updatedAt: 2000,
        assets: {},
      },
    });
    expect(m2.status).toBe(200);
    const safetyAfterMediaDrop = await fs.readdir(safetyDir);
    expect(safetyAfterMediaDrop.some((f) => f.startsWith('media-safety-') && f.endsWith('.json'))).toBe(
      true
    );

    // 5. write-pegs-md rejects 110 duplicate peg nums and archives existing file before overwrite
    const duplicateLines = Array.from({ length: 110 }, () => '- 00--零零--saw (锯,/sɔ/,s)').join('\n');
    const dupRes = await harness.request('POST', '/api/local/write-pegs-md', {
      content: duplicateLines,
    });
    expect(dupRes.status).toBe(400);
    expect(dupRes.json.error).toContain('去重 1 条');

    const valid110 = [
      ...Array.from({ length: 10 }, (_, i) => `- ${i}--桩${i}--word${i} (意${i},/w${i}/,w)`),
      ...Array.from({ length: 100 }, (_, i) => {
        const n = String(i).padStart(2, '0');
        return `- ${n}--桩${n}--word${n} (意${n},/w${n}/,w)`;
      }),
    ].join('\n');
    await fs.writeFile(path.join(harness.projectRoot, '数字桩.md'), '# old pegs\n', 'utf8');
    const mdRes = await harness.request('POST', '/api/local/write-pegs-md', { content: valid110 });
    expect(mdRes.status).toBe(200);
    const safetyAfterMd = await fs.readdir(safetyDir);
    expect(safetyAfterMd.some((f) => f.startsWith('pegs-md-') && f.endsWith('.md'))).toBe(true);

    // 6. Safety manual vs auto pruning keeps manual snapshots even when auto safety count > limit
    const pruneHarness = await createHarness({ maxSafetyBackups: 2 });
    try {
      const rich = makeV1Bundle({ reviewLogs: [{ id: '1' }, { id: '2' }, { id: '3' }] });
      await pruneHarness.request('POST', '/api/local/backups/manual', { bundle: rich });
      await pruneHarness.request('POST', '/api/local/backups/manual', { bundle: rich });
      await pruneHarness.request('POST', '/api/local/icloud-sync', { bundle: rich });
      for (let i = 1; i <= 3; i += 1) {
        await pruneHarness.request('POST', '/api/local/icloud-sync', {
          bundle: makeV1Bundle({ reviewLogs: [], progressResetAt: i * 1000 }),
        });
      }
      const files = await fs.readdir(path.join(pruneHarness.backupsRoot, 'safety'));
      expect(files.filter((f) => f.endsWith('-manual.json'))).toHaveLength(2);
      expect(files.filter((f) => !f.endsWith('-manual.json'))).toHaveLength(2);
    } finally {
      await pruneHarness.close();
    }

    // 7. ISO week formatting with Date.UTC avoids DST drift across year-end and spring dates
    expect(formatLocalIsoWeekPart(new Date(2026, 11, 31).getTime())).toBe('2026-W53');
    expect(formatLocalIsoWeekPart(new Date(2027, 3, 8).getTime())).toBe('2027-W14');
  });
});

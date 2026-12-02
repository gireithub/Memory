import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const PROJECT_ROOT = path.resolve(__dirname);
const PEGS_MD_PATH = path.join(PROJECT_ROOT, '数字桩.md');
const ICLOUD_ROOT = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
const DEFAULT_ICLOUD_SYNC_PATH = path.join(PROJECT_ROOT, 'sync.json');
const BACKUPS_ROOT = path.join(PROJECT_ROOT, 'backups');
const DAILY_BACKUPS_DIR = path.join(BACKUPS_ROOT, 'daily');
const RECENT_BACKUPS_DIR = path.join(BACKUPS_ROOT, 'recent');
const MAX_DAILY_BACKUPS = 30;
const MAX_RECENT_BACKUPS = 5;

function readPackageVersion(): string {
  try {
    const raw = fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8');
    const pkg = JSON.parse(raw) as { version?: string };
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.2.0';
  } catch {
    return '0.2.0';
  }
}

function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function resolveAllowedSyncPath(requested?: string): string {
  const trimmed = requested?.trim();
  const expanded = trimmed ? expandHome(trimmed) : DEFAULT_ICLOUD_SYNC_PATH;
  const resolved = path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(PROJECT_ROOT, expanded);
  const allowedRoots = [path.resolve(PROJECT_ROOT), path.resolve(ICLOUD_ROOT)];
  const isAllowed = allowedRoots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
  if (!isAllowed) {
    throw new Error('仅允许读写当前 Memory 项目目录或 iCloud Drive 目录下的同步文件');
  }
  if (!resolved.endsWith('.json')) {
    throw new Error('同步文件必须是 .json 格式');
  }
  return resolved;
}

function isValidSyncBundleObject(data: unknown): data is {
  version: 1;
  exportedAt?: number;
  reviewLogs: unknown[];
  overrides: Record<string, unknown>;
  settings: Record<string, unknown>;
  pegsMarkdown?: string;
  studySessions?: unknown[];
  dailyNotes?: Record<string, unknown>;
} {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return (
    obj.version === 1 &&
    Array.isArray(obj.reviewLogs) &&
    typeof obj.overrides === 'object' &&
    obj.overrides !== null &&
    typeof obj.settings === 'object' &&
    obj.settings !== null
  );
}

function formatLocalDatePart(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLocalStampForFile(ts: number): string {
  const d = new Date(ts);
  const date = formatLocalDatePart(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${date}_${hh}-${mm}-${ss}-${ms}`;
}

function atomicWriteFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  fs.writeFileSync(tmpFile, content, 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function pruneDirectory(dirPath: string, maxKeep: number): void {
  if (!fs.existsSync(dirPath)) return;
  const files = fs
    .readdirSync(dirPath)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .reverse();
  for (const old of files.slice(maxKeep)) {
    try {
      fs.unlinkSync(path.join(dirPath, old));
    } catch {
      // Ignore best-effort cleanup error
    }
  }
}

function archiveValidSyncContent(rawContent: string, timestampMs: number, writeRecent: boolean): void {
  try {
    const parsed: unknown = JSON.parse(rawContent);
    if (!isValidSyncBundleObject(parsed)) return;
  } catch {
    return;
  }

  // 1. Daily snapshot (keep latest good snapshot per local date, up to 30 days)
  fs.mkdirSync(DAILY_BACKUPS_DIR, { recursive: true });
  const dailyFile = path.join(DAILY_BACKUPS_DIR, `sync-${formatLocalDatePart(timestampMs)}.json`);
  atomicWriteFile(dailyFile, rawContent);
  pruneDirectory(DAILY_BACKUPS_DIR, MAX_DAILY_BACKUPS);

  // 2. Rolling recent snapshots (up to 5, skip if byte-identical to newest recent backup)
  if (writeRecent) {
    fs.mkdirSync(RECENT_BACKUPS_DIR, { recursive: true });
    const existingRecent = fs
      .readdirSync(RECENT_BACKUPS_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse();
    let isDuplicate = false;
    if (existingRecent.length > 0) {
      try {
        const newestRaw = fs.readFileSync(path.join(RECENT_BACKUPS_DIR, existingRecent[0]), 'utf8');
        if (newestRaw === rawContent) isDuplicate = true;
      } catch {
        // Ignore read error
      }
    }
    if (!isDuplicate) {
      const recentFile = path.join(RECENT_BACKUPS_DIR, `sync-${formatLocalStampForFile(timestampMs)}.json`);
      atomicWriteFile(recentFile, rawContent);
      pruneDirectory(RECENT_BACKUPS_DIR, MAX_RECENT_BACKUPS);
    }
  }
}

interface BackupMetadata {
  id: string;
  kind: 'daily' | 'recent';
  filename: string;
  savedAt: number;
  sizeBytes: number;
  reviewLogsCount: number;
  overridesCount: number;
  sessionsCount: number;
  dailyNotesCount: number;
  hasPegsMarkdown: boolean;
}

function listBackupSnapshots(): BackupMetadata[] {
  const results: BackupMetadata[] = [];
  const groups: Array<{ kind: 'daily' | 'recent'; dir: string }> = [
    { kind: 'recent', dir: RECENT_BACKUPS_DIR },
    { kind: 'daily', dir: DAILY_BACKUPS_DIR },
  ];

  for (const { kind, dir } of groups) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    for (const filename of files) {
      const fullPath = path.join(dir, filename);
      try {
        const stat = fs.statSync(fullPath);
        const raw = fs.readFileSync(fullPath, 'utf8');
        const parsed: unknown = JSON.parse(raw);
        if (!isValidSyncBundleObject(parsed)) continue;
        results.push({
          id: `${kind}/${filename}`,
          kind,
          filename,
          savedAt: typeof parsed.exportedAt === 'number' && parsed.exportedAt > 0 ? parsed.exportedAt : stat.mtimeMs,
          sizeBytes: stat.size,
          reviewLogsCount: parsed.reviewLogs.length,
          overridesCount: Object.keys(parsed.overrides).length,
          sessionsCount: Array.isArray(parsed.studySessions) ? parsed.studySessions.length : 0,
          dailyNotesCount:
            parsed.dailyNotes && typeof parsed.dailyNotes === 'object'
              ? Object.keys(parsed.dailyNotes).length
              : 0,
          hasPegsMarkdown: Boolean(typeof parsed.pegsMarkdown === 'string' && parsed.pegsMarkdown.trim()),
        });
      } catch {
        // Skip unreadable/corrupted backup entries safely
      }
    }
  }

  return results.sort((a, b) => b.savedAt - a.savedAt);
}

function resolveBackupId(id: string): string {
  const normalized = id.replace(/\\/g, '/').trim();
  const resolved = path.resolve(BACKUPS_ROOT, normalized);
  const rootWithSep = path.resolve(BACKUPS_ROOT) + path.sep;
  if (!resolved.startsWith(rootWithSep) || !resolved.endsWith('.json')) {
    throw new Error('无效的备份文件标识');
  }
  if (!fs.existsSync(resolved)) {
    throw new Error('指定的备份文件不存在');
  }
  return resolved;
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const MAX_BYTES = 25 * 1024 * 1024; // 25MB limit for bundles with images
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BYTES) {
        reject(new Error('请求体过大（超过 25MB）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

const DUPLICATE_SYNC_REGEX = /^sync\s+\d+\.json$/i;
const STRAY_IOS_TEXT_REGEX = /^文本(?:\s+\d+)?\.txt$/;

function scanDuplicateSyncFiles(syncFilePath: string): Array<{
  filename: string;
  bundle: unknown;
  mtimeMs: number;
}> {
  if (path.basename(syncFilePath).toLowerCase() !== 'sync.json') return [];
  const dir = path.dirname(syncFilePath);
  if (!fs.existsSync(dir)) return [];

  const extras: Array<{ filename: string; bundle: unknown; mtimeMs: number }> = [];
  for (const name of fs.readdirSync(dir)) {
    if (!DUPLICATE_SYNC_REGEX.test(name)) continue;
    const full = path.join(dir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      const raw = fs.readFileSync(full, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (isValidSyncBundleObject(parsed)) {
        extras.push({ filename: name, bundle: parsed, mtimeMs: stat.mtimeMs });
      }
    } catch {
      // Ignore unreadable or non-bundle duplicate files
    }
  }
  return extras.sort((a, b) => a.mtimeMs - b.mtimeMs);
}

function cleanupAbsorbedSyncDuplicates(syncFilePath: string, filenames?: string[]): void {
  const dir = path.dirname(syncFilePath);
  if (!fs.existsSync(dir)) return;

  if (Array.isArray(filenames)) {
    for (const name of filenames) {
      if (typeof name !== 'string' || !DUPLICATE_SYNC_REGEX.test(name)) continue;
      const full = path.join(dir, name);
      if (!fs.existsSync(full)) continue;
      try {
        const stat = fs.statSync(full);
        const raw = fs.readFileSync(full, 'utf8');
        archiveValidSyncContent(raw, stat.mtimeMs, true);
        fs.unlinkSync(full);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  // Safely clean stray iOS "文本.txt" / "文本 2.txt" files whose exact content is "sync.json"
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!STRAY_IOS_TEXT_REGEX.test(name)) continue;
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.size <= 32) {
        const text = fs.readFileSync(full, 'utf8').trim();
        if (text === 'sync.json') {
          fs.unlinkSync(full);
        }
      }
    }
  } catch {
    // Ignore best-effort cleanup
  }
}

function pegsLocalBridgePlugin(): Plugin {
  return {
    name: 'pegs-local-bridge',
    configureServer(server) {
      server.middlewares.use('/api/local', async (req, res, next) => {
        try {
          const url = new URL(req.url || '/', 'http://localhost');
          const pathname = url.pathname;

          if (pathname === '/status' && req.method === 'GET') {
            const reqPath = url.searchParams.get('syncPath') || undefined;
            let resolvedSyncPath = DEFAULT_ICLOUD_SYNC_PATH;
            let pathError: string | null = null;
            try {
              resolvedSyncPath = resolveAllowedSyncPath(reqPath);
            } catch (e) {
              pathError = e instanceof Error ? e.message : String(e);
            }
            const syncFileExists = !pathError && fs.existsSync(resolvedSyncPath);
            const extraSyncFiles = !pathError ? scanDuplicateSyncFiles(resolvedSyncPath) : [];
            const mainMtime = syncFileExists ? fs.statSync(resolvedSyncPath).mtimeMs : 0;
            const extraMaxMtime = extraSyncFiles.reduce((m, e) => Math.max(m, e.mtimeMs), 0);
            const syncFileMtimeMs = Math.max(mainMtime, extraMaxMtime) || null;
            const pegsMdExists = fs.existsSync(PEGS_MD_PATH);
            const pegsMdMtimeMs = pegsMdExists ? fs.statSync(PEGS_MD_PATH).mtimeMs : null;
            sendJson(res, 200, {
              available: true,
              icloudRootExists: fs.existsSync(ICLOUD_ROOT),
              defaultSyncPath: DEFAULT_ICLOUD_SYNC_PATH,
              resolvedSyncPath,
              syncFileExists: syncFileExists || extraSyncFiles.length > 0,
              syncFileMtimeMs,
              duplicateSyncCount: extraSyncFiles.length,
              pegsMdExists,
              pegsMdMtimeMs,
              backupsDir: BACKUPS_ROOT,
              pathError,
              projectRoot: PROJECT_ROOT,
            });
            return;
          }

          if (pathname === '/pegs-md' && req.method === 'GET') {
            if (!fs.existsSync(PEGS_MD_PATH)) {
              sendJson(res, 200, { exists: false, content: null, mtimeMs: null });
              return;
            }
            const stat = fs.statSync(PEGS_MD_PATH);
            const content = fs.readFileSync(PEGS_MD_PATH, 'utf8');
            sendJson(res, 200, {
              exists: true,
              content,
              mtimeMs: stat.mtimeMs,
              path: PEGS_MD_PATH,
            });
            return;
          }

          if (pathname === '/icloud-sync' && req.method === 'GET') {
            const reqPath = url.searchParams.get('syncPath') || undefined;
            const resolved = resolveAllowedSyncPath(reqPath);
            const extraBundles = scanDuplicateSyncFiles(resolved);
            if (!fs.existsSync(resolved)) {
              sendJson(res, 200, {
                exists: false,
                corrupted: false,
                bundle: null,
                extraBundles,
                resolvedPath: resolved,
              });
              return;
            }
            const stat = fs.statSync(resolved);
            const raw = fs.readFileSync(resolved, 'utf8');
            try {
              const parsed: unknown = JSON.parse(raw);
              if (!isValidSyncBundleObject(parsed)) {
                const backups = listBackupSnapshots();
                sendJson(res, 200, {
                  exists: true,
                  corrupted: true,
                  error: 'sync.json 数据结构不完整，可能在同步过程中发生截断或损坏',
                  bundle: null,
                  extraBundles,
                  mtimeMs: stat.mtimeMs,
                  resolvedPath: resolved,
                  latestBackup: backups[0] ?? null,
                });
                return;
              }
              sendJson(res, 200, {
                exists: true,
                corrupted: false,
                bundle: parsed,
                extraBundles,
                mtimeMs: stat.mtimeMs,
                resolvedPath: resolved,
              });
            } catch {
              const backups = listBackupSnapshots();
              sendJson(res, 200, {
                exists: true,
                corrupted: true,
                error: 'sync.json JSON 解析失败，文件已损坏',
                bundle: null,
                extraBundles,
                mtimeMs: stat.mtimeMs,
                resolvedPath: resolved,
                latestBackup: backups[0] ?? null,
              });
            }
            return;
          }

          if (pathname === '/icloud-sync' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as {
              syncPath?: string;
              bundle?: unknown;
              absorbedDuplicates?: string[];
            };
            if (!body || typeof body !== 'object' || !isValidSyncBundleObject(body.bundle)) {
              sendJson(res, 400, { error: '同步包数据校验失败，已拒绝写入以保护现有 sync.json' });
              return;
            }
            const resolved = resolveAllowedSyncPath(body.syncPath);

            // Archive previous healthy sync.json before overwriting
            if (fs.existsSync(resolved)) {
              try {
                const prevStat = fs.statSync(resolved);
                const prevRaw = fs.readFileSync(resolved, 'utf8');
                archiveValidSyncContent(prevRaw, prevStat.mtimeMs, true);
              } catch {
                // Previous file unreadable; proceed safely with new valid bundle
              }
            }

            const serialized = JSON.stringify(body.bundle, null, 2);
            atomicWriteFile(resolved, serialized);
            const stat = fs.statSync(resolved);

            // Archive & clean absorbed iOS duplicate sync files (e.g. "sync 2.json")
            cleanupAbsorbedSyncDuplicates(resolved, body.absorbedDuplicates);

            // Ensure today's daily snapshot reflects latest healthy write
            archiveValidSyncContent(serialized, stat.mtimeMs, false);

            sendJson(res, 200, { ok: true, savedPath: resolved, mtimeMs: stat.mtimeMs });
            return;
          }

          if (pathname === '/backups' && req.method === 'GET') {
            const backups = listBackupSnapshots();
            sendJson(res, 200, { backups, backupsDir: BACKUPS_ROOT });
            return;
          }

          if (pathname === '/backups/restore' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as { id?: string; syncPath?: string };
            if (!body || typeof body.id !== 'string' || !body.id.trim()) {
              sendJson(res, 400, { error: '缺少备份 ID' });
              return;
            }
            const backupPath = resolveBackupId(body.id);
            const backupRaw = fs.readFileSync(backupPath, 'utf8');
            const parsed: unknown = JSON.parse(backupRaw);
            if (!isValidSyncBundleObject(parsed)) {
              sendJson(res, 400, { error: '选中的备份文件本身格式无效，无法恢复' });
              return;
            }

            const resolvedSync = resolveAllowedSyncPath(body.syncPath);
            if (fs.existsSync(resolvedSync)) {
              try {
                const prevStat = fs.statSync(resolvedSync);
                const prevRaw = fs.readFileSync(resolvedSync, 'utf8');
                try {
                  const prevParsed: unknown = JSON.parse(prevRaw);
                  if (isValidSyncBundleObject(prevParsed)) {
                    archiveValidSyncContent(prevRaw, Date.now(), true);
                  } else {
                    atomicWriteFile(
                      path.join(BACKUPS_ROOT, `corrupted-${formatLocalStampForFile(prevStat.mtimeMs)}.json`),
                      prevRaw
                    );
                  }
                } catch {
                  atomicWriteFile(
                    path.join(BACKUPS_ROOT, `corrupted-${formatLocalStampForFile(prevStat.mtimeMs)}.json`),
                    prevRaw
                  );
                }
              } catch {
                // Best-effort pre-restore archive
              }
            }

            atomicWriteFile(resolvedSync, backupRaw);
            const stat = fs.statSync(resolvedSync);
            sendJson(res, 200, {
              ok: true,
              bundle: parsed,
              mtimeMs: stat.mtimeMs,
              restoredFrom: body.id,
            });
            return;
          }

          if (pathname === '/write-pegs-md' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as { content?: string };
            if (!body || typeof body.content !== 'string') {
              sendJson(res, 400, { error: '缺少 Markdown 内容' });
              return;
            }
            const entryMatches = body.content.match(/^- \d{1,2}--.+--.+$/gm) || [];
            if (entryMatches.length !== 110) {
              sendJson(res, 400, { error: `安全校验失败：期望 110 条数字桩，当前仅匹配到 ${entryMatches.length} 条` });
              return;
            }
            atomicWriteFile(PEGS_MD_PATH, body.content);
            const stat = fs.statSync(PEGS_MD_PATH);
            sendJson(res, 200, { ok: true, count: entryMatches.length, path: PEGS_MD_PATH, mtimeMs: stat.mtimeMs });
            return;
          }

          next();
        } catch (err) {
          sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
      });
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || './',
  define: {
    __APP_VERSION__: JSON.stringify(readPackageVersion()),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    tailwindcss(),
    pegsLocalBridgePlugin(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: '数字桩记忆训练 · 110×2',
        short_name: '数字桩',
        description: '110×2 中英文 Major System 数字桩 FSRS 间隔重复与条件反射训练工具',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait',
        scope: './',
        start_url: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    environment: 'node',
  },
});

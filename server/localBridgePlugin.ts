import fs from 'node:fs/promises';
import type { Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_ROOT = path.resolve(MODULE_DIR, '..');
const DEFAULT_ICLOUD_ROOT = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
const DEFAULT_MAX_RECENT_BACKUPS = 12;
const DEFAULT_RECENT_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
const DEFAULT_MAX_DAILY_BACKUPS = 14;
const DEFAULT_MAX_WEEKLY_BACKUPS = 8;
const DEFAULT_MAX_MONTHLY_BACKUPS = 12;
const DEFAULT_MAX_SAFETY_BACKUPS = 10;
const DEFAULT_MAX_CORRUPTED_BACKUPS = 5;
const MAX_REQUEST_BYTES = 25 * 1024 * 1024; // 25MB limit for bundles with images

const DUPLICATE_SYNC_REGEX = /^sync\s+\d+\.json$/i;
const STRAY_IOS_TEXT_REGEX = /^文本(?:\s+\d+)?\.txt$/;
const BACKUP_STAMP_REGEX = /^sync-(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})-(\d{3})(?:-([a-z-]+))?\.json$/;

export type MacBackupKind = 'safety' | 'recent' | 'daily' | 'weekly' | 'monthly';
export type MacSafetyReason =
  | 'manual'
  | 'pre-restore'
  | 'pre-reset'
  | 'pre-import'
  | 'data-drop'
  | 'duplicate-absorb';

const VALID_SAFETY_REASONS = new Set<string>([
  'manual',
  'pre-restore',
  'pre-reset',
  'pre-import',
  'data-drop',
  'duplicate-absorb',
]);

export interface LocalBridgeOptions {
  projectRoot?: string;
  backupsRoot?: string;
  icloudRoot?: string;
  pegsMdPath?: string;
  defaultSyncPath?: string;
  maxRecentBackups?: number;
  recentIntervalMs?: number;
  maxDailyBackups?: number;
  maxWeeklyBackups?: number;
  maxMonthlyBackups?: number;
  maxSafetyBackups?: number;
  maxCorruptedBackups?: number;
}

export interface ValidSyncBundle {
  version: 1 | 2;
  exportedAt?: number;
  deviceId?: string;
  reviewLogs: unknown[];
  overrides: Record<string, unknown>;
  settings: Record<string, unknown>;
  mediaIndex?: Record<string, unknown>;
  pegsMarkdown?: string;
  pegsMarkdownUpdatedAt?: number;
  studySessions?: unknown[];
  dailyNotes?: Record<string, unknown>;
  dailyQuests?: Record<string, unknown>;
  pegResetAt?: Record<string, number>;
  progressResetAt?: number;
  embeddedMedia?: Record<string, unknown>;
}

export interface ValidSyncMediaBundle {
  version: 2;
  updatedAt?: number;
  assets: Record<
    string,
    {
      num?: string;
      hash: string;
      dataUrl: string;
      updatedAt: number;
    }
  >;
}

export interface BackupMetadata {
  id: string;
  kind: MacBackupKind;
  reason?: MacSafetyReason;
  filename: string;
  savedAt: number;
  sizeBytes: number;
  reviewLogsCount: number;
  overridesCount: number;
  sessionsCount: number;
  dailyNotesCount: number;
  hasPegsMarkdown: boolean;
  version?: 1 | 2;
}

export type LocalBridgeMiddleware = (
  req: IncomingMessage,
  res: ServerResponse,
  next?: () => void
) => Promise<void>;

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidSyncBundleObject(data: unknown): data is ValidSyncBundle {
  if (!isPlainObject(data)) return false;
  if (data.version !== 1 && data.version !== 2) return false;
  if (!Array.isArray(data.reviewLogs)) return false;
  if (!isPlainObject(data.overrides)) return false;
  if (!isPlainObject(data.settings)) return false;
  if (data.version === 2) {
    if (!isPlainObject(data.mediaIndex)) return false;
    if (data.progressResetAt !== undefined && typeof data.progressResetAt !== 'number') {
      return false;
    }
  }
  return true;
}

export function isValidSyncMediaBundleObject(data: unknown): data is ValidSyncMediaBundle {
  if (!isPlainObject(data)) return false;
  if (data.version !== 2) return false;
  if (data.updatedAt !== undefined && typeof data.updatedAt !== 'number') return false;
  if (!isPlainObject(data.assets)) return false;

  for (const entry of Object.values(data.assets)) {
    if (!isPlainObject(entry)) return false;
    if (typeof entry.hash !== 'string') return false;
    if (typeof entry.dataUrl !== 'string') return false;
    if (typeof entry.updatedAt !== 'number') return false;
    if (entry.num !== undefined && typeof entry.num !== 'string') return false;
  }
  return true;
}

export function deriveMediaSyncPath(syncFilePath: string): string {
  const dir = path.dirname(syncFilePath);
  const base = path.basename(syncFilePath);
  const lower = base.toLowerCase();
  if (lower === 'sync.json') {
    return path.join(dir, 'sync-media.json');
  }
  if (lower.endsWith('-media.json')) {
    return syncFilePath;
  }
  const stem = base.slice(0, -'.json'.length);
  return path.join(dir, `${stem}-media.json`);
}

function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

function formatLocalDatePart(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatLocalIsoWeekPart(ts: number): string {
  const d = new Date(ts);
  const localDate = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dayNum = localDate.getDay() || 7; // Mon=1 .. Sun=7
  localDate.setDate(localDate.getDate() + 4 - dayNum);
  const yearStart = new Date(localDate.getFullYear(), 0, 1);
  const weekNo = Math.ceil(((localDate.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${localDate.getFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function formatLocalMonthPart(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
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

function parseBackupFilenameStamp(filename: string): number | null {
  const match = BACKUP_STAMP_REGEX.exec(filename);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss, ms] = match;
  const parsed = new Date(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm),
    Number(ss),
    Number(ms)
  ).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function parseSafetyReasonFromFilename(filename: string): MacSafetyReason | undefined {
  const match = BACKUP_STAMP_REGEX.exec(filename);
  const raw = match?.[8];
  if (raw && VALID_SAFETY_REASONS.has(raw)) {
    return raw as MacSafetyReason;
  }
  return undefined;
}

export function areBundlesSemanticallyEqual(a: ValidSyncBundle, b: ValidSyncBundle): boolean {
  return (
    JSON.stringify({ ...a, exportedAt: 0 }) === JSON.stringify({ ...b, exportedAt: 0 })
  );
}

export function detectBundleRegression(
  prev: ValidSyncBundle,
  next: ValidSyncBundle
): 'pre-reset' | 'data-drop' | null {
  const prevReset = typeof prev.progressResetAt === 'number' ? prev.progressResetAt : 0;
  const nextReset = typeof next.progressResetAt === 'number' ? next.progressResetAt : 0;
  if (nextReset > prevReset) {
    return 'pre-reset';
  }
  if (next.reviewLogs.length < prev.reviewLogs.length) {
    return 'data-drop';
  }
  const prevSessions = Array.isArray(prev.studySessions) ? prev.studySessions.length : 0;
  const nextSessions = Array.isArray(next.studySessions) ? next.studySessions.length : 0;
  if (nextSessions < prevSessions) {
    return 'data-drop';
  }
  const prevNotes = isPlainObject(prev.dailyNotes) ? Object.keys(prev.dailyNotes).length : 0;
  const nextNotes = isPlainObject(next.dailyNotes) ? Object.keys(next.dailyNotes).length : 0;
  if (nextNotes < prevNotes) {
    return 'data-drop';
  }
  if (Object.keys(next.overrides).length < Object.keys(prev.overrides).length) {
    return 'data-drop';
  }
  const prevHasMd = Boolean(typeof prev.pegsMarkdown === 'string' && prev.pegsMarkdown.trim());
  const nextHasMd = Boolean(typeof next.pegsMarkdown === 'string' && next.pegsMarkdown.trim());
  if (prevHasMd && !nextHasMd) {
    return 'data-drop';
  }
  return null;
}

async function statOrNull(filePath: string): Promise<Stats | null> {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

async function readdirOrEmpty(dirPath: string): Promise<string[]> {
  try {
    return await fs.readdir(dirPath);
  } catch {
    return [];
  }
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await fs.writeFile(tmpFile, content, 'utf8');
    await fs.rename(tmpFile, filePath);
  } catch (err) {
    await fs.unlink(tmpFile).catch(() => {});
    throw err;
  }
}

async function pruneDirectory(
  dirPath: string,
  maxKeep: number,
  predicate: (filename: string) => boolean = (f) => f.endsWith('.json')
): Promise<void> {
  const entries = await readdirOrEmpty(dirPath);
  const files = entries
    .filter(predicate)
    .sort()
    .reverse();

  await Promise.all(
    files.slice(maxKeep).map((old) =>
      fs.unlink(path.join(dirPath, old)).catch(() => {
        // Ignore best-effort cleanup error
      })
    )
  );
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_REQUEST_BYTES) {
        fail(new HttpError(413, '请求体过大（超过 25MB）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new HttpError(400, '请求体 JSON 格式无效'));
      }
    });

    req.on('error', (err) => fail(err));
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function normalizePathname(rawUrl: string | undefined): { url: URL; pathname: string } {
  const url = new URL(rawUrl || '/', 'http://localhost');
  let pathname = url.pathname;
  if (pathname === '/api/local') {
    pathname = '/';
  } else if (pathname.startsWith('/api/local/')) {
    pathname = pathname.slice('/api/local'.length);
  }
  return { url, pathname };
}

export function createLocalBridgeMiddleware(options: LocalBridgeOptions = {}): LocalBridgeMiddleware {
  const projectRoot = path.resolve(options.projectRoot ?? DEFAULT_PROJECT_ROOT);
  const pegsMdPath = path.resolve(options.pegsMdPath ?? path.join(projectRoot, '数字桩.md'));
  const icloudRoot = path.resolve(options.icloudRoot ?? DEFAULT_ICLOUD_ROOT);
  const defaultSyncPath = path.resolve(options.defaultSyncPath ?? path.join(projectRoot, 'sync.json'));
  const backupsRoot = path.resolve(options.backupsRoot ?? path.join(projectRoot, 'backups'));
  const safetyBackupsDir = path.join(backupsRoot, 'safety');
  const recentBackupsDir = path.join(backupsRoot, 'recent');
  const dailyBackupsDir = path.join(backupsRoot, 'daily');
  const weeklyBackupsDir = path.join(backupsRoot, 'weekly');
  const monthlyBackupsDir = path.join(backupsRoot, 'monthly');
  const maxRecentBackups = options.maxRecentBackups ?? DEFAULT_MAX_RECENT_BACKUPS;
  const recentIntervalMs = options.recentIntervalMs ?? DEFAULT_RECENT_INTERVAL_MS;
  const maxDailyBackups = options.maxDailyBackups ?? DEFAULT_MAX_DAILY_BACKUPS;
  const maxWeeklyBackups = options.maxWeeklyBackups ?? DEFAULT_MAX_WEEKLY_BACKUPS;
  const maxMonthlyBackups = options.maxMonthlyBackups ?? DEFAULT_MAX_MONTHLY_BACKUPS;
  const maxSafetyBackups = options.maxSafetyBackups ?? DEFAULT_MAX_SAFETY_BACKUPS;
  const maxCorruptedBackups = options.maxCorruptedBackups ?? DEFAULT_MAX_CORRUPTED_BACKUPS;

  const allowedRoots = [projectRoot, icloudRoot];

  // In-memory backup metadata cache keyed by fullPath, validated by mtimeMs + size
  const backupMetaCache = new Map<string, { mtimeMs: number; size: number; meta: BackupMetadata }>();

  function resolveAllowedSyncPath(requested?: string): string {
    const trimmed = requested?.trim();
    const expanded = trimmed ? expandHome(trimmed) : defaultSyncPath;
    const resolved = path.isAbsolute(expanded)
      ? path.resolve(expanded)
      : path.resolve(projectRoot, expanded);
    const isAllowed = allowedRoots.some(
      (root) => resolved === root || resolved.startsWith(root + path.sep)
    );
    if (!isAllowed) {
      throw new HttpError(403, '仅允许读写当前 Memory 项目目录或 iCloud Drive 目录下的同步文件');
    }
    if (!resolved.endsWith('.json')) {
      throw new HttpError(400, '同步文件必须是 .json 格式');
    }
    return resolved;
  }

  async function resolveBackupId(id: string): Promise<string> {
    const normalized = id.replace(/\\/g, '/').trim();
    const resolved = path.resolve(backupsRoot, normalized);
    const rootWithSep = backupsRoot + path.sep;
    if (!resolved.startsWith(rootWithSep)) {
      throw new HttpError(403, '无效的备份文件标识');
    }
    if (!resolved.endsWith('.json')) {
      throw new HttpError(400, '无效的备份文件标识');
    }
    const stat = await statOrNull(resolved);
    if (!stat || !stat.isFile()) {
      throw new HttpError(404, '指定的备份文件不存在');
    }
    return resolved;
  }

  function parseValidSyncContent(rawContent: string): ValidSyncBundle | null {
    try {
      const parsed: unknown = JSON.parse(rawContent);
      return isValidSyncBundleObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function buildBackupMetaFromParsed(
    kind: MacBackupKind,
    filename: string,
    parsed: ValidSyncBundle,
    stat: Stats
  ): BackupMetadata {
    const reason = kind === 'safety' ? parseSafetyReasonFromFilename(filename) : undefined;
    return {
      id: `${kind}/${filename}`,
      kind,
      ...(reason ? { reason } : {}),
      filename,
      savedAt:
        typeof parsed.exportedAt === 'number' && parsed.exportedAt > 0
          ? parsed.exportedAt
          : stat.mtimeMs,
      sizeBytes: stat.size,
      reviewLogsCount: parsed.reviewLogs.length,
      overridesCount: Object.keys(parsed.overrides).length,
      sessionsCount: Array.isArray(parsed.studySessions) ? parsed.studySessions.length : 0,
      dailyNotesCount: isPlainObject(parsed.dailyNotes)
        ? Object.keys(parsed.dailyNotes).length
        : 0,
      hasPegsMarkdown: Boolean(
        typeof parsed.pegsMarkdown === 'string' && parsed.pegsMarkdown.trim()
      ),
      version: parsed.version,
    };
  }

  async function archivePeriodicSnapshots(
    rawContent: string,
    timestampMs: number
  ): Promise<void> {
    const parsed = parseValidSyncContent(rawContent);
    if (!parsed) return;

    // Daily (14 days) + Weekly (8 ISO weeks) + Monthly (12 months)
    await Promise.all([
      (async () => {
        await fs.mkdir(dailyBackupsDir, { recursive: true });
        const dailyFile = path.join(dailyBackupsDir, `sync-${formatLocalDatePart(timestampMs)}.json`);
        await atomicWriteFile(dailyFile, rawContent);
        await pruneDirectory(dailyBackupsDir, maxDailyBackups);
      })(),
      (async () => {
        await fs.mkdir(weeklyBackupsDir, { recursive: true });
        const weeklyFile = path.join(
          weeklyBackupsDir,
          `sync-${formatLocalIsoWeekPart(timestampMs)}.json`
        );
        await atomicWriteFile(weeklyFile, rawContent);
        await pruneDirectory(weeklyBackupsDir, maxWeeklyBackups);
      })(),
      (async () => {
        await fs.mkdir(monthlyBackupsDir, { recursive: true });
        const monthlyFile = path.join(
          monthlyBackupsDir,
          `sync-${formatLocalMonthPart(timestampMs)}.json`
        );
        await atomicWriteFile(monthlyFile, rawContent);
        await pruneDirectory(monthlyBackupsDir, maxMonthlyBackups);
      })(),
    ]);
  }

  async function archiveRecentSnapshot(
    rawContent: string,
    timestampMs: number
  ): Promise<boolean> {
    const parsed = parseValidSyncContent(rawContent);
    if (!parsed) return false;

    await fs.mkdir(recentBackupsDir, { recursive: true });
    const existingRecent = (await readdirOrEmpty(recentBackupsDir))
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse();

    if (existingRecent.length > 0) {
      const newestName = existingRecent[0];
      const newestPath = path.join(recentBackupsDir, newestName);
      const newestStat = await statOrNull(newestPath);
      const newestStamp = parseBackupFilenameStamp(newestName) ?? newestStat?.mtimeMs ?? 0;

      // Time-based throttle: at most 1 recent snapshot per recentIntervalMs (default 10 min)
      if (recentIntervalMs > 0 && newestStamp > 0 && timestampMs - newestStamp < recentIntervalMs) {
        return false;
      }

      // Semantic deduplication: ignore writes where only exportedAt changed
      try {
        const newestRaw = await fs.readFile(newestPath, 'utf8');
        if (newestRaw === rawContent) return false;
        const newestParsed = parseValidSyncContent(newestRaw);
        if (newestParsed && areBundlesSemanticallyEqual(newestParsed, parsed)) {
          return false;
        }
      } catch {
        // Ignore read error
      }
    }

    const recentFile = path.join(
      recentBackupsDir,
      `sync-${formatLocalStampForFile(timestampMs)}.json`
    );
    await atomicWriteFile(recentFile, rawContent);
    await pruneDirectory(recentBackupsDir, maxRecentBackups);
    return true;
  }

  async function archiveSafetySnapshot(
    rawContent: string,
    timestampMs: number,
    reason: MacSafetyReason
  ): Promise<BackupMetadata | null> {
    const parsed = parseValidSyncContent(rawContent);
    if (!parsed) return null;

    await fs.mkdir(safetyBackupsDir, { recursive: true });
    const filename = `sync-${formatLocalStampForFile(timestampMs)}-${reason}.json`;
    const safetyFile = path.join(safetyBackupsDir, filename);
    await atomicWriteFile(safetyFile, rawContent);
    await pruneDirectory(safetyBackupsDir, maxSafetyBackups);

    const stat = await statOrNull(safetyFile);
    if (!stat) return null;
    const meta = buildBackupMetaFromParsed('safety', filename, parsed, stat);
    backupMetaCache.set(safetyFile, { mtimeMs: stat.mtimeMs, size: stat.size, meta });
    return meta;
  }

  async function archiveValidSyncContent(
    rawContent: string,
    timestampMs: number,
    writeRecent: boolean
  ): Promise<void> {
    if (!parseValidSyncContent(rawContent)) return;
    await archivePeriodicSnapshots(rawContent, timestampMs);
    if (writeRecent) {
      await archiveRecentSnapshot(rawContent, timestampMs);
    }
  }

  async function listBackupSnapshots(): Promise<BackupMetadata[]> {
    const groups: Array<{ kind: MacBackupKind; dir: string }> = [
      { kind: 'safety', dir: safetyBackupsDir },
      { kind: 'recent', dir: recentBackupsDir },
      { kind: 'daily', dir: dailyBackupsDir },
      { kind: 'weekly', dir: weeklyBackupsDir },
      { kind: 'monthly', dir: monthlyBackupsDir },
    ];

    const seenPaths = new Set<string>();
    const results: BackupMetadata[] = [];

    for (const { kind, dir } of groups) {
      const files = (await readdirOrEmpty(dir)).filter((f) => f.endsWith('.json'));
      const metas = await Promise.all(
        files.map(async (filename): Promise<BackupMetadata | null> => {
          const fullPath = path.join(dir, filename);
          try {
            const stat = await statOrNull(fullPath);
            if (!stat || !stat.isFile()) return null;
            seenPaths.add(fullPath);

            const cached = backupMetaCache.get(fullPath);
            if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
              return cached.meta;
            }

            const raw = await fs.readFile(fullPath, 'utf8');
            const parsed = parseValidSyncContent(raw);
            if (!parsed) {
              backupMetaCache.delete(fullPath);
              return null;
            }

            const meta = buildBackupMetaFromParsed(kind, filename, parsed, stat);

            backupMetaCache.set(fullPath, {
              mtimeMs: stat.mtimeMs,
              size: stat.size,
              meta,
            });
            return meta;
          } catch {
            // Skip unreadable/corrupted backup entries safely
            backupMetaCache.delete(fullPath);
            return null;
          }
        })
      );

      for (const meta of metas) {
        if (meta) results.push(meta);
      }
    }

    // Evict deleted files from cache
    for (const key of backupMetaCache.keys()) {
      if (!seenPaths.has(key)) {
        backupMetaCache.delete(key);
      }
    }

    return results.sort((a, b) => b.savedAt - a.savedAt);
  }

  async function scanDuplicateSyncFiles(syncFilePath: string): Promise<
    Array<{
      filename: string;
      bundle: ValidSyncBundle;
      mtimeMs: number;
    }>
  > {
    if (path.basename(syncFilePath).toLowerCase() !== 'sync.json') return [];
    const dir = path.dirname(syncFilePath);
    const names = await readdirOrEmpty(dir);
    const matched = names.filter((name) => DUPLICATE_SYNC_REGEX.test(name));

    const extras = await Promise.all(
      matched.map(async (name) => {
        const full = path.join(dir, name);
        try {
          const stat = await statOrNull(full);
          if (!stat || !stat.isFile()) return null;
          const raw = await fs.readFile(full, 'utf8');
          const parsed: unknown = JSON.parse(raw);
          if (isValidSyncBundleObject(parsed)) {
            return { filename: name, bundle: parsed, mtimeMs: stat.mtimeMs };
          }
        } catch {
          // Ignore unreadable or non-bundle duplicate files
        }
        return null;
      })
    );

    return extras
      .filter((item): item is { filename: string; bundle: ValidSyncBundle; mtimeMs: number } => item !== null)
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
  }

  async function cleanupAbsorbedSyncDuplicates(
    syncFilePath: string,
    filenames?: string[]
  ): Promise<void> {
    const dir = path.dirname(syncFilePath);
    const dirStat = await statOrNull(dir);
    if (!dirStat || !dirStat.isDirectory()) return;

    if (Array.isArray(filenames)) {
      for (const name of filenames) {
        if (typeof name !== 'string' || !DUPLICATE_SYNC_REGEX.test(name)) continue;
        const full = path.join(dir, name);
        const stat = await statOrNull(full);
        if (!stat || !stat.isFile()) continue;
        try {
          const raw = await fs.readFile(full, 'utf8');
          await archiveSafetySnapshot(raw, stat.mtimeMs, 'duplicate-absorb');
          await fs.unlink(full);
        } catch {
          // Ignore cleanup errors
        }
      }
    }

    // Safely clean stray iOS "文本.txt" / "文本 2.txt" files whose exact content is "sync.json"
    try {
      const entries = await readdirOrEmpty(dir);
      await Promise.all(
        entries
          .filter((name) => STRAY_IOS_TEXT_REGEX.test(name))
          .map(async (name) => {
            const full = path.join(dir, name);
            const stat = await statOrNull(full);
            if (stat && stat.isFile() && stat.size <= 32) {
              const text = (await fs.readFile(full, 'utf8')).trim();
              if (text === 'sync.json') {
                await fs.unlink(full);
              }
            }
          })
      );
    } catch {
      // Ignore best-effort cleanup
    }
  }

  return async (req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void> => {
    try {
      const { url, pathname } = normalizePathname(req.url);

      if (pathname === '/status' && req.method === 'GET') {
        const reqPath = url.searchParams.get('syncPath') || undefined;
        let resolvedSyncPath = defaultSyncPath;
        let pathError: string | null = null;
        try {
          resolvedSyncPath = resolveAllowedSyncPath(reqPath);
        } catch (e) {
          pathError = e instanceof Error ? e.message : String(e);
        }

        const resolvedMediaPath = !pathError ? deriveMediaSyncPath(resolvedSyncPath) : null;

        const [syncStat, extraSyncFiles, mediaStat, pegsMdStat, icloudStat] = await Promise.all([
          !pathError ? statOrNull(resolvedSyncPath) : Promise.resolve(null),
          !pathError ? scanDuplicateSyncFiles(resolvedSyncPath) : Promise.resolve([]),
          resolvedMediaPath ? statOrNull(resolvedMediaPath) : Promise.resolve(null),
          statOrNull(pegsMdPath),
          statOrNull(icloudRoot),
        ]);

        const syncFileExists = Boolean(syncStat?.isFile());
        const mainMtime = syncFileExists && syncStat ? syncStat.mtimeMs : 0;
        const extraMaxMtime = extraSyncFiles.reduce((m, e) => Math.max(m, e.mtimeMs), 0);
        const syncFileMtimeMs = Math.max(mainMtime, extraMaxMtime) || null;
        const pegsMdExists = Boolean(pegsMdStat?.isFile());
        const pegsMdMtimeMs = pegsMdExists && pegsMdStat ? pegsMdStat.mtimeMs : null;

        sendJson(res, 200, {
          available: true,
          icloudRootExists: Boolean(icloudStat?.isDirectory()),
          defaultSyncPath,
          resolvedSyncPath,
          resolvedMediaPath,
          syncFileExists: syncFileExists || extraSyncFiles.length > 0,
          syncFileMtimeMs,
          mediaFileExists: Boolean(mediaStat?.isFile()),
          mediaFileMtimeMs: mediaStat?.isFile() ? mediaStat.mtimeMs : null,
          duplicateSyncCount: extraSyncFiles.length,
          pegsMdExists,
          pegsMdMtimeMs,
          backupsDir: backupsRoot,
          pathError,
          projectRoot,
        });
        return;
      }

      if (pathname === '/pegs-md' && req.method === 'GET') {
        const stat = await statOrNull(pegsMdPath);
        if (!stat || !stat.isFile()) {
          sendJson(res, 200, { exists: false, content: null, mtimeMs: null });
          return;
        }
        const content = await fs.readFile(pegsMdPath, 'utf8');
        sendJson(res, 200, {
          exists: true,
          content,
          mtimeMs: stat.mtimeMs,
          path: pegsMdPath,
        });
        return;
      }

      if (pathname === '/icloud-sync' && req.method === 'GET') {
        const reqPath = url.searchParams.get('syncPath') || undefined;
        const resolved = resolveAllowedSyncPath(reqPath);
        const [stat, extraBundles] = await Promise.all([
          statOrNull(resolved),
          scanDuplicateSyncFiles(resolved),
        ]);

        if (!stat || !stat.isFile()) {
          sendJson(res, 200, {
            exists: false,
            corrupted: false,
            bundle: null,
            extraBundles,
            resolvedPath: resolved,
          });
          return;
        }

        const raw = await fs.readFile(resolved, 'utf8');
        try {
          const parsed: unknown = JSON.parse(raw);
          if (!isValidSyncBundleObject(parsed)) {
            const backups = await listBackupSnapshots();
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
          const backups = await listBackupSnapshots();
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
          mode?: 'normal' | 'beacon';
        };
        if (!isPlainObject(body) || !isValidSyncBundleObject(body.bundle)) {
          sendJson(res, 400, { error: '同步包数据校验失败，已拒绝写入以保护现有 sync.json' });
          return;
        }
        const resolved = resolveAllowedSyncPath(body.syncPath);
        const isBeacon = body.mode === 'beacon';

        if (isBeacon) {
          // Lightweight fast atomic write for pagehide / keepalive flushes
          const serialized = JSON.stringify(body.bundle);
          await atomicWriteFile(resolved, serialized);
          const stat = await fs.stat(resolved);
          sendJson(res, 200, {
            ok: true,
            savedPath: resolved,
            mtimeMs: stat.mtimeMs,
            mode: 'beacon',
          });
          return;
        }

        // Archive previous healthy sync.json before overwriting (with regression safety guard)
        const prevStat = await statOrNull(resolved);
        if (prevStat && prevStat.isFile()) {
          try {
            const prevRaw = await fs.readFile(resolved, 'utf8');
            const prevParsed = parseValidSyncContent(prevRaw);
            if (prevParsed) {
              const regressionReason = detectBundleRegression(prevParsed, body.bundle);
              if (regressionReason) {
                await archiveSafetySnapshot(prevRaw, Date.now(), regressionReason);
              }
              await archiveValidSyncContent(prevRaw, prevStat.mtimeMs, true);
            }
          } catch {
            // Previous file unreadable; proceed safely with new valid bundle
          }
        }

        const serialized = JSON.stringify(body.bundle, null, 2);
        await atomicWriteFile(resolved, serialized);
        const stat = await fs.stat(resolved);

        // Archive & clean absorbed iOS duplicate sync files (e.g. "sync 2.json")
        await cleanupAbsorbedSyncDuplicates(resolved, body.absorbedDuplicates);

        // Ensure today's daily / weekly / monthly snapshots reflect latest healthy write
        await archiveValidSyncContent(serialized, stat.mtimeMs, false);

        sendJson(res, 200, { ok: true, savedPath: resolved, mtimeMs: stat.mtimeMs });
        return;
      }

      if (pathname === '/icloud-media' && req.method === 'GET') {
        const reqPath = url.searchParams.get('syncPath') || undefined;
        const resolvedSync = resolveAllowedSyncPath(reqPath);
        const mediaPath = deriveMediaSyncPath(resolvedSync);
        const stat = await statOrNull(mediaPath);

        if (!stat || !stat.isFile()) {
          sendJson(res, 200, {
            exists: false,
            corrupted: false,
            bundle: null,
            resolvedPath: mediaPath,
          });
          return;
        }

        const raw = await fs.readFile(mediaPath, 'utf8');
        try {
          const parsed: unknown = JSON.parse(raw);
          if (!isValidSyncMediaBundleObject(parsed)) {
            sendJson(res, 200, {
              exists: true,
              corrupted: true,
              error: 'sync-media.json 数据结构不完整或已损坏',
              bundle: null,
              mtimeMs: stat.mtimeMs,
              resolvedPath: mediaPath,
            });
            return;
          }
          sendJson(res, 200, {
            exists: true,
            corrupted: false,
            bundle: parsed,
            mtimeMs: stat.mtimeMs,
            resolvedPath: mediaPath,
          });
        } catch {
          sendJson(res, 200, {
            exists: true,
            corrupted: true,
            error: 'sync-media.json JSON 解析失败，文件已损坏',
            bundle: null,
            mtimeMs: stat.mtimeMs,
            resolvedPath: mediaPath,
          });
        }
        return;
      }

      if (pathname === '/icloud-media' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as {
          syncPath?: string;
          bundle?: unknown;
        };
        if (!isPlainObject(body) || !isValidSyncMediaBundleObject(body.bundle)) {
          sendJson(res, 400, {
            error: '配图资产包数据校验失败，已拒绝写入以保护现有 sync-media.json',
          });
          return;
        }
        const resolvedSync = resolveAllowedSyncPath(body.syncPath);
        const mediaPath = deriveMediaSyncPath(resolvedSync);

        // Compact serialization keeps large base64 payloads fast & small
        const serialized = JSON.stringify(body.bundle);
        await atomicWriteFile(mediaPath, serialized);
        const stat = await fs.stat(mediaPath);

        sendJson(res, 200, { ok: true, savedPath: mediaPath, mtimeMs: stat.mtimeMs });
        return;
      }

      if (pathname === '/backups' && req.method === 'GET') {
        const backups = await listBackupSnapshots();
        const totalSizeBytes = backups.reduce((acc, b) => acc + b.sizeBytes, 0);
        sendJson(res, 200, {
          backups,
          backupsDir: backupsRoot,
          stats: {
            totalCount: backups.length,
            totalSizeBytes,
          },
        });
        return;
      }

      if (pathname === '/backups/manual' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as { syncPath?: string; bundle?: unknown };
        if (!isPlainObject(body)) {
          sendJson(res, 400, { error: '请求参数无效' });
          return;
        }

        let rawToArchive: string | null = null;
        if (body.bundle !== undefined) {
          if (!isValidSyncBundleObject(body.bundle)) {
            sendJson(res, 400, { error: '同步包数据校验失败，无法创建手动备份' });
            return;
          }
          rawToArchive = JSON.stringify(body.bundle, null, 2);
        } else {
          const resolvedSync = resolveAllowedSyncPath(body.syncPath);
          const stat = await statOrNull(resolvedSync);
          if (!stat || !stat.isFile()) {
            sendJson(res, 404, { error: '当前没有可备份的 sync.json 文件' });
            return;
          }
          const diskRaw = await fs.readFile(resolvedSync, 'utf8');
          if (!parseValidSyncContent(diskRaw)) {
            sendJson(res, 400, { error: '当前 sync.json 内容损坏，无法创建手动备份' });
            return;
          }
          rawToArchive = diskRaw;
        }

        const now = Date.now();
        const meta = await archiveSafetySnapshot(rawToArchive, now, 'manual');
        await archivePeriodicSnapshots(rawToArchive, now);
        sendJson(res, 200, { ok: true, backup: meta });
        return;
      }

      if (pathname === '/backups/restore' && req.method === 'POST') {
        const body = (await readJsonBody(req)) as { id?: string; syncPath?: string };
        if (!isPlainObject(body) || typeof body.id !== 'string' || !body.id.trim()) {
          sendJson(res, 400, { error: '缺少备份 ID' });
          return;
        }
        const backupPath = await resolveBackupId(body.id);
        const backupRaw = await fs.readFile(backupPath, 'utf8');
        let parsed: unknown;
        try {
          parsed = JSON.parse(backupRaw);
        } catch {
          sendJson(res, 400, { error: '选中的备份文件 JSON 解析失败，无法恢复' });
          return;
        }
        if (!isValidSyncBundleObject(parsed)) {
          sendJson(res, 400, { error: '选中的备份文件本身格式无效，无法恢复' });
          return;
        }

        const resolvedSync = resolveAllowedSyncPath(body.syncPath);
        const prevStat = await statOrNull(resolvedSync);
        if (prevStat && prevStat.isFile()) {
          try {
            const prevRaw = await fs.readFile(resolvedSync, 'utf8');
            let prevValid = false;
            try {
              const prevParsed: unknown = JSON.parse(prevRaw);
              if (isValidSyncBundleObject(prevParsed)) {
                prevValid = true;
                await archiveSafetySnapshot(prevRaw, Date.now(), 'pre-restore');
              }
            } catch {
              prevValid = false;
            }
            if (!prevValid) {
              await atomicWriteFile(
                path.join(backupsRoot, `corrupted-${formatLocalStampForFile(prevStat.mtimeMs)}.json`),
                prevRaw
              );
              await pruneDirectory(
                backupsRoot,
                maxCorruptedBackups,
                (f) => f.startsWith('corrupted-') && f.endsWith('.json')
              );
            }
          } catch {
            // Best-effort pre-restore archive
          }
        }

        await atomicWriteFile(resolvedSync, backupRaw);
        const stat = await fs.stat(resolvedSync);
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
        if (!isPlainObject(body) || typeof body.content !== 'string') {
          sendJson(res, 400, { error: '缺少 Markdown 内容' });
          return;
        }
        const entryMatches = body.content.match(/^- \d{1,2}--.+--.+$/gm) || [];
        if (entryMatches.length !== 110) {
          sendJson(res, 400, {
            error: `安全校验失败：期望 110 条数字桩，当前仅匹配到 ${entryMatches.length} 条`,
          });
          return;
        }
        await atomicWriteFile(pegsMdPath, body.content);
        const stat = await fs.stat(pegsMdPath);
        sendJson(res, 200, {
          ok: true,
          count: entryMatches.length,
          path: pegsMdPath,
          mtimeMs: stat.mtimeMs,
        });
        return;
      }

      if (next) {
        next();
      } else {
        sendJson(res, 404, { error: '未找到本地桥接接口' });
      }
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  };
}

export function pegsLocalBridgePlugin(options: LocalBridgeOptions = {}): Plugin {
  const middleware = createLocalBridgeMiddleware(options);
  return {
    name: 'pegs-local-bridge',
    configureServer(server) {
      server.middlewares.use('/api/local', (req, res, next) => {
        void middleware(req, res, next);
      });
    },
  };
}

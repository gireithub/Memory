import type { AnySyncBundle, GistSyncConfig, SyncBundleV2, SyncMediaBundleV2 } from '../types/peg';
import { isValidSyncBundle, isValidSyncMediaBundle } from './syncSchema';

const GIST_API_BASE = 'https://api.github.com';
export const GIST_SYNC_FILENAME = 'memory-peg-sync.json';
export const GIST_MEDIA_FILENAME = 'memory-peg-media.json';
const GIST_DESCRIPTION = 'Memory Peg Trainer Private Sync (110x2)';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_DELAY_MS = 600;

interface GitHubGistFile {
  filename?: string;
  content?: string;
  truncated?: boolean;
  raw_url?: string;
}

interface GitHubGistResponse {
  id: string;
  updated_at?: string;
  files?: Record<string, GitHubGistFile>;
}

export interface GistRequestOptions {
  timeoutMs?: number;
  retryDelayMs?: number;
}

export interface GistPullResult {
  exists: boolean;
  notModified?: boolean;
  gistId: string;
  bundle: AnySyncBundle | null;
  updatedAt?: number;
  etag?: string;
  hasRemoteMedia?: boolean;
  remoteMediaRawUrl?: string;
  remoteMediaInlineContent?: string;
  remoteMediaTruncated?: boolean;
}

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    ...extra,
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: GistRequestOptions & { maxRetries?: number } = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const maxRetries = options.maxRetries ?? 1;

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(url, init, timeoutMs);
      // Only retry transient 5xx server errors (never 304 or 4xx)
      if (res.status >= 500 && res.status < 600 && attempt < maxRetries) {
        await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(retryDelayMs * (attempt + 1));
        continue;
      }
      if ((err as Error)?.name === 'AbortError') {
        throw new Error('GitHub Gist 请求超时，请检查网络连接');
      }
      throw new Error(
        `无法连接 GitHub Gist（${err instanceof Error ? err.message : '网络异常'}）`
      );
    }
  }

  throw lastError instanceof Error ? lastError : new Error('GitHub Gist 请求失败');
}

function throwForGistHttpError(res: Response, actionLabel: string): never {
  if (res.status === 429) {
    throw new Error('GitHub API 触发限流（HTTP 429），请稍后再试');
  }
  if (res.status === 403) {
    if (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.get('retry-after')) {
      throw new Error('GitHub API 配额已用尽或触发二级限流，请稍后再试');
    }
    throw new Error('GitHub Token 无效或缺少 gist 权限');
  }
  if (res.status === 401) {
    throw new Error('GitHub Token 无效或已过期');
  }
  throw new Error(`${actionLabel}（HTTP ${res.status}）`);
}

export async function findExistingSyncGist(
  token: string,
  options?: GistRequestOptions
): Promise<string | null> {
  const perPage = 100;
  const maxPages = 10;
  for (let page = 1; page <= maxPages; page += 1) {
    const res = await fetchWithRetry(
      `${GIST_API_BASE}/gists?per_page=${perPage}&page=${page}`,
      {
        headers: authHeaders(token),
      },
      options
    );
    if (!res.ok) {
      throwForGistHttpError(res, '查询 GitHub Gist 列表失败');
    }
    const list = (await res.json()) as GitHubGistResponse[];
    const found = list.find((g) => Boolean(g.files && g.files[GIST_SYNC_FILENAME]));
    if (found) return found.id;
    if (list.length < perPage) break;
  }
  return null;
}

export async function pullFromGitHubGist(
  config: GistSyncConfig,
  options?: GistRequestOptions & { etag?: string; allowRetry404?: boolean }
): Promise<GistPullResult> {
  const token = config.token.trim();
  if (!token) {
    throw new Error('请先填写 GitHub Personal Access Token（仅需勾选 gist 权限）');
  }

  let gistId = config.gistId.trim();
  if (!gistId) {
    const existing = await findExistingSyncGist(token, options);
    if (!existing) {
      return { exists: false, gistId: '', bundle: null };
    }
    gistId = existing;
  }

  const extraHeaders: Record<string, string> = {};
  if (options?.etag) {
    extraHeaders['If-None-Match'] = options.etag;
  }

  const res = await fetchWithRetry(
    `${GIST_API_BASE}/gists/${encodeURIComponent(gistId)}`,
    {
      headers: authHeaders(token, extraHeaders),
      cache: 'no-store',
    },
    options
  );

  if (res.status === 304) {
    return {
      exists: true,
      notModified: true,
      gistId,
      bundle: null,
      etag: res.headers.get('etag') ?? options?.etag,
    };
  }

  if (res.status === 404) {
    if (options?.allowRetry404 === false) {
      return { exists: false, gistId: '', bundle: null };
    }
    // Gist deleted or wrong ID -> try searching by filename once (without stale ETag)
    const existing = await findExistingSyncGist(token, options);
    if (!existing || existing === gistId) {
      return { exists: false, gistId: '', bundle: null };
    }
    return pullFromGitHubGist(
      { ...config, gistId: existing },
      { timeoutMs: options?.timeoutMs, retryDelayMs: options?.retryDelayMs, allowRetry404: false }
    );
  }

  if (!res.ok) {
    throwForGistHttpError(res, '拉取 GitHub Gist 失败');
  }

  const etag = res.headers.get('etag') ?? undefined;
  const data = (await res.json()) as GitHubGistResponse;
  const file = data.files?.[GIST_SYNC_FILENAME];
  const mediaFile = data.files?.[GIST_MEDIA_FILENAME];

  if (!file) {
    return {
      exists: false,
      gistId: data.id,
      bundle: null,
      etag,
      hasRemoteMedia: Boolean(mediaFile),
    };
  }

  let raw = file.content ?? '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetchWithRetry(file.raw_url, { cache: 'no-store' }, options);
    if (!rawRes.ok) {
      throw new Error(`下载完整 Gist 内容失败（HTTP ${rawRes.status}）`);
    }
    raw = await rawRes.text();
  }

  if (!raw.trim()) {
    return {
      exists: false,
      gistId: data.id,
      bundle: null,
      etag,
      hasRemoteMedia: Boolean(mediaFile),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('云端 Gist 中的同步数据不是有效的 JSON');
  }

  if (!isValidSyncBundle(parsed)) {
    throw new Error('云端 Gist 中的同步数据格式无效');
  }

  const updatedAt = data.updated_at ? Date.parse(data.updated_at) : undefined;
  return {
    exists: true,
    gistId: data.id,
    bundle: parsed,
    updatedAt: updatedAt !== undefined && !Number.isNaN(updatedAt) ? updatedAt : undefined,
    etag,
    hasRemoteMedia: Boolean(mediaFile),
    remoteMediaRawUrl: mediaFile?.raw_url,
    remoteMediaInlineContent:
      mediaFile && !mediaFile.truncated ? mediaFile.content : undefined,
    remoteMediaTruncated: Boolean(mediaFile?.truncated),
  };
}

/**
 * On-demand fetcher/parser for `memory-peg-media.json`.
 * Only call this when `computeMediaDiff` indicates remote has newer media assets to pull.
 */
export async function fetchGistMediaFile(
  params: {
    rawUrl?: string;
    inlineContent?: string;
    truncated?: boolean;
  } & GistRequestOptions
): Promise<SyncMediaBundleV2 | null> {
  let raw = '';
  if (!params.truncated && typeof params.inlineContent === 'string' && params.inlineContent.trim()) {
    raw = params.inlineContent;
  } else if (params.rawUrl) {
    const res = await fetchWithRetry(
      params.rawUrl,
      { cache: 'no-store' },
      { timeoutMs: params.timeoutMs, retryDelayMs: params.retryDelayMs }
    );
    if (!res.ok) {
      throw new Error(`下载 Gist 配图资产失败（HTTP ${res.status}）`);
    }
    raw = await res.text();
  }

  if (!raw.trim()) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('云端 Gist 配图文件不是有效的 JSON');
  }

  if (!isValidSyncMediaBundle(parsed)) {
    throw new Error('云端 Gist 配图文件格式无效');
  }

  return parsed;
}

function stripEmbeddedMediaForCoreUpload(bundle: AnySyncBundle): AnySyncBundle {
  if (bundle.version === 2 && 'embeddedMedia' in bundle && bundle.embeddedMedia !== undefined) {
    const copy: SyncBundleV2 = { ...bundle };
    delete copy.embeddedMedia;
    return copy;
  }
  return bundle;
}

export async function pushToGitHubGist(
  config: GistSyncConfig,
  coreBundle: AnySyncBundle,
  options?: GistRequestOptions & {
    mediaBundle?: SyncMediaBundleV2;
    keepalive?: boolean;
  }
): Promise<{ gistId: string; updatedAt: number; etag?: string }> {
  const token = config.token.trim();
  if (!token) {
    throw new Error('请先填写 GitHub Personal Access Token（仅需勾选 gist 权限）');
  }

  // Compact JSON without indentation (~40% smaller payload over mobile networks)
  const coreContent = JSON.stringify(stripEmbeddedMediaForCoreUpload(coreBundle));
  const files: Record<string, { content: string }> = {
    [GIST_SYNC_FILENAME]: { content: coreContent },
  };
  if (options?.mediaBundle) {
    files[GIST_MEDIA_FILENAME] = {
      content: JSON.stringify(options.mediaBundle),
    };
  }

  const gistId = config.gistId.trim();
  const maxRetries = options?.keepalive ? 0 : 1;

  if (gistId) {
    const body = JSON.stringify({ files });
    const useKeepalive = Boolean(options?.keepalive && body.length < 60_000);
    const res = await fetchWithRetry(
      `${GIST_API_BASE}/gists/${encodeURIComponent(gistId)}`,
      {
        method: 'PATCH',
        headers: authHeaders(token),
        body,
        keepalive: useKeepalive,
      },
      { ...options, maxRetries }
    );
    if (!res.ok) {
      throwForGistHttpError(res, '更新 GitHub Gist 失败');
    }
    const data = (await res.json()) as GitHubGistResponse;
    return {
      gistId: data.id,
      updatedAt: data.updated_at ? Date.parse(data.updated_at) || Date.now() : Date.now(),
      etag: res.headers.get('etag') ?? undefined,
    };
  }

  // Create a brand new SECRET (private) Gist
  const body = JSON.stringify({
    description: GIST_DESCRIPTION,
    public: false,
    files,
  });
  const res = await fetchWithRetry(
    `${GIST_API_BASE}/gists`,
    {
      method: 'POST',
      headers: authHeaders(token),
      body,
    },
    { ...options, maxRetries }
  );
  if (!res.ok) {
    throwForGistHttpError(res, '创建私有 GitHub Gist 失败');
  }
  const data = (await res.json()) as GitHubGistResponse;
  return {
    gistId: data.id,
    updatedAt: data.updated_at ? Date.parse(data.updated_at) || Date.now() : Date.now(),
    etag: res.headers.get('etag') ?? undefined,
  };
}

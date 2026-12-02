import type { GistSyncConfig, SyncBundleV1 } from '../types/peg';
import { isValidSyncBundle } from './syncEngine';

const GIST_API_BASE = 'https://api.github.com';
export const GIST_SYNC_FILENAME = 'memory-peg-sync.json';
const GIST_DESCRIPTION = 'Memory Peg Trainer Private Sync (110x2)';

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

function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
}

export async function findExistingSyncGist(token: string): Promise<string | null> {
  const res = await fetch(`${GIST_API_BASE}/gists?per_page=50`, {
    headers: authHeaders(token),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('GitHub Token 无效或缺少 gist 权限');
  }
  if (!res.ok) {
    throw new Error(`查询 GitHub Gist 列表失败（HTTP ${res.status}）`);
  }
  const list = (await res.json()) as GitHubGistResponse[];
  const found = list.find((g) => Boolean(g.files && g.files[GIST_SYNC_FILENAME]));
  return found ? found.id : null;
}

export async function pullFromGitHubGist(config: GistSyncConfig): Promise<{
  exists: boolean;
  gistId: string;
  bundle: SyncBundleV1 | null;
  updatedAt?: number;
}> {
  const token = config.token.trim();
  if (!token) {
    throw new Error('请先填写 GitHub Personal Access Token（仅需勾选 gist 权限）');
  }

  let gistId = config.gistId.trim();
  if (!gistId) {
    const existing = await findExistingSyncGist(token);
    if (!existing) {
      return { exists: false, gistId: '', bundle: null };
    }
    gistId = existing;
  }

  const res = await fetch(`${GIST_API_BASE}/gists/${encodeURIComponent(gistId)}`, {
    headers: authHeaders(token),
    cache: 'no-store',
  });
  if (res.status === 404) {
    // Gist deleted or wrong ID -> try searching by filename once
    const existing = await findExistingSyncGist(token);
    if (!existing) {
      return { exists: false, gistId: '', bundle: null };
    }
    return pullFromGitHubGist({ ...config, gistId: existing });
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('GitHub Token 无效或缺少 gist 权限');
  }
  if (!res.ok) {
    throw new Error(`拉取 GitHub Gist 失败（HTTP ${res.status}）`);
  }

  const data = (await res.json()) as GitHubGistResponse;
  const file = data.files?.[GIST_SYNC_FILENAME];
  if (!file) {
    return { exists: false, gistId: data.id, bundle: null };
  }

  let raw = file.content ?? '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    if (!rawRes.ok) {
      throw new Error(`下载完整 Gist 内容失败（HTTP ${rawRes.status}）`);
    }
    raw = await rawRes.text();
  }

  if (!raw.trim()) {
    return { exists: false, gistId: data.id, bundle: null };
  }

  const parsed: unknown = JSON.parse(raw);
  if (!isValidSyncBundle(parsed)) {
    throw new Error('云端 Gist 中的同步数据格式无效');
  }

  const updatedAt = data.updated_at ? Date.parse(data.updated_at) : undefined;
  return {
    exists: true,
    gistId: data.id,
    bundle: parsed,
    updatedAt: Number.isNaN(updatedAt) ? undefined : updatedAt,
  };
}

export async function pushToGitHubGist(
  config: GistSyncConfig,
  bundle: SyncBundleV1
): Promise<{ gistId: string; updatedAt: number }> {
  const token = config.token.trim();
  if (!token) {
    throw new Error('请先填写 GitHub Personal Access Token（仅需勾选 gist 权限）');
  }

  const content = JSON.stringify(bundle, null, 2);
  const gistId = config.gistId.trim();

  if (gistId) {
    const res = await fetch(`${GIST_API_BASE}/gists/${encodeURIComponent(gistId)}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({
        files: {
          [GIST_SYNC_FILENAME]: { content },
        },
      }),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('GitHub Token 无效或缺少 gist 写入权限');
    }
    if (!res.ok) {
      throw new Error(`更新 GitHub Gist 失败（HTTP ${res.status}）`);
    }
    const data = (await res.json()) as GitHubGistResponse;
    return {
      gistId: data.id,
      updatedAt: data.updated_at ? Date.parse(data.updated_at) || Date.now() : Date.now(),
    };
  }

  // Create a brand new SECRET (private) Gist
  const res = await fetch(`${GIST_API_BASE}/gists`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: {
        [GIST_SYNC_FILENAME]: { content },
      },
    }),
  });
  if (res.status === 401 || res.status === 403) {
    throw new Error('GitHub Token 无效或缺少 gist 创建权限');
  }
  if (!res.ok) {
    throw new Error(`创建私有 GitHub Gist 失败（HTTP ${res.status}）`);
  }
  const data = (await res.json()) as GitHubGistResponse;
  return {
    gistId: data.id,
    updatedAt: data.updated_at ? Date.parse(data.updated_at) || Date.now() : Date.now(),
  };
}

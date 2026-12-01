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
            const syncFileMtimeMs = syncFileExists ? fs.statSync(resolvedSyncPath).mtimeMs : null;
            const pegsMdExists = fs.existsSync(PEGS_MD_PATH);
            const pegsMdMtimeMs = pegsMdExists ? fs.statSync(PEGS_MD_PATH).mtimeMs : null;
            sendJson(res, 200, {
              available: true,
              icloudRootExists: fs.existsSync(ICLOUD_ROOT),
              defaultSyncPath: DEFAULT_ICLOUD_SYNC_PATH,
              resolvedSyncPath,
              syncFileExists,
              syncFileMtimeMs,
              pegsMdExists,
              pegsMdMtimeMs,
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
            if (!fs.existsSync(resolved)) {
              sendJson(res, 200, { exists: false, bundle: null, resolvedPath: resolved });
              return;
            }
            const stat = fs.statSync(resolved);
            const raw = fs.readFileSync(resolved, 'utf8');
            sendJson(res, 200, {
              exists: true,
              bundle: JSON.parse(raw),
              mtimeMs: stat.mtimeMs,
              resolvedPath: resolved,
            });
            return;
          }

          if (pathname === '/icloud-sync' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as { syncPath?: string; bundle?: unknown };
            if (!body || typeof body !== 'object' || !body.bundle) {
              sendJson(res, 400, { error: '缺少 bundle 数据' });
              return;
            }
            const resolved = resolveAllowedSyncPath(body.syncPath);
            fs.mkdirSync(path.dirname(resolved), { recursive: true });
            const tmpFile = `${resolved}.tmp-${Date.now()}`;
            fs.writeFileSync(tmpFile, JSON.stringify(body.bundle, null, 2), 'utf8');
            fs.renameSync(tmpFile, resolved);
            const stat = fs.statSync(resolved);
            sendJson(res, 200, { ok: true, savedPath: resolved, mtimeMs: stat.mtimeMs });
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
            const tmpFile = `${PEGS_MD_PATH}.tmp-${Date.now()}`;
            fs.writeFileSync(tmpFile, body.content, 'utf8');
            fs.renameSync(tmpFile, PEGS_MD_PATH);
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

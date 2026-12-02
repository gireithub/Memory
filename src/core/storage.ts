import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { formatLocalDate } from './curriculum';
import { normalizeFsrsCard } from './fsrsEngine';
import type {
  CardKey,
  DailyQuestCompletion,
  DailyStudyNote,
  GistSyncConfig,
  LocalSnapshotRecord,
  PegOverride,
  ReviewLogEvent,
  StoredCardState,
  StudySessionEvent,
  UserSettings,
} from '../types/peg';

interface MemoryPegDB extends DBSchema {
  cards: {
    key: CardKey;
    value: StoredCardState;
  };
  reviewLogs: {
    key: string;
    value: ReviewLogEvent;
    indexes: { 'by-ts': number; 'by-cardKey': CardKey };
  };
  overrides: {
    key: string;
    value: PegOverride;
  };
  meta: {
    key: string;
    value: unknown;
  };
  studySessions: {
    key: string;
    value: StudySessionEvent;
    indexes: { 'by-ts': number };
  };
  dailyNotes: {
    key: string;
    value: DailyStudyNote;
  };
  dailyQuests: {
    key: string;
    value: DailyQuestCompletion;
  };
  snapshots: {
    key: string;
    value: LocalSnapshotRecord;
    indexes: { 'by-savedAt': number };
  };
}

const DB_NAME = 'memory-peg-trainer-db';
const DB_VERSION = 3;
const MAX_LOCAL_DAILY_SNAPSHOTS = 14;
const MAX_LOCAL_PRERESTORE_SNAPSHOTS = 3;

let dbPromise: Promise<IDBPDatabase<MemoryPegDB>> | null = null;

function getDb(): Promise<IDBPDatabase<MemoryPegDB>> {
  if (!dbPromise) {
    dbPromise = openDB<MemoryPegDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('cards')) {
          db.createObjectStore('cards', { keyPath: 'cardKey' });
        }
        if (!db.objectStoreNames.contains('reviewLogs')) {
          const logStore = db.createObjectStore('reviewLogs', { keyPath: 'id' });
          logStore.createIndex('by-ts', 'ts');
          logStore.createIndex('by-cardKey', 'cardKey');
        }
        if (!db.objectStoreNames.contains('overrides')) {
          db.createObjectStore('overrides', { keyPath: 'num' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
        if (!db.objectStoreNames.contains('studySessions')) {
          const sessionStore = db.createObjectStore('studySessions', { keyPath: 'id' });
          sessionStore.createIndex('by-ts', 'ts');
        }
        if (!db.objectStoreNames.contains('dailyNotes')) {
          db.createObjectStore('dailyNotes', { keyPath: 'date' });
        }
        if (!db.objectStoreNames.contains('dailyQuests')) {
          db.createObjectStore('dailyQuests', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('snapshots')) {
          const snapStore = db.createObjectStore('snapshots', { keyPath: 'id' });
          snapStore.createIndex('by-savedAt', 'savedAt');
        }
      },
    });
  }
  return dbPromise;
}

const LEGACY_DEFAULT_SYNC_PATH = '~/Library/Mobile Documents/com~apple~CloudDocs/MemoryPegSync/sync.json';
export const DEFAULT_SYNC_PATH = '~/Documents/Code/Memory/sync.json';

export function createDefaultSettings(): UserSettings {
  return {
    primaryTrack: 'zh',
    dailyNewLimit: 10,
    targetResponseMs: 1500,
    planStartDate: formatLocalDate(new Date()),
    ttsAutoPlay: true,
    ttsRate: 0.95,
    ttsVoiceName: '',
    showTimerDuringCard: true,
    theme: 'system',
    icloudSyncPath: DEFAULT_SYNC_PATH,
    autoSaveEnabled: true,
    updatedAt: 0,
  };
}

export async function getOrCreateDeviceId(): Promise<string> {
  const db = await getDb();
  const existing = (await db.get('meta', 'deviceId')) as string | undefined;
  if (existing) return existing;
  const generated = `dev-${Math.random().toString(36).slice(2, 10)}`;
  await db.put('meta', generated, 'deviceId');
  return generated;
}

export async function loadAllLocalData(): Promise<{
  deviceId: string;
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, PegOverride>;
  settings: UserSettings;
  lastSyncedAt: number | null;
  pegsMarkdown: string | null;
  pegsMarkdownUpdatedAt: number;
  studySessions: StudySessionEvent[];
  dailyNotes: Record<string, DailyStudyNote>;
  dailyQuests: Record<string, DailyQuestCompletion>;
  pegResetAt: Record<string, number>;
  gistConfig: GistSyncConfig;
}> {
  const db = await getDb();
  const [
    deviceId,
    allCards,
    allLogs,
    allOverrides,
    savedSettings,
    lastSyncedAt,
    pegsMarkdown,
    pegsMarkdownUpdatedAt,
    allSessions,
    allNotes,
    allQuests,
    savedPegResetAt,
    savedGistConfig,
  ] = await Promise.all([
    getOrCreateDeviceId(),
    db.getAll('cards'),
    db.getAllFromIndex('reviewLogs', 'by-ts'),
    db.getAll('overrides'),
    db.get('meta', 'settings') as Promise<UserSettings | undefined>,
    db.get('meta', 'lastSyncedAt') as Promise<number | undefined>,
    db.get('meta', 'pegsMarkdown') as Promise<string | undefined>,
    db.get('meta', 'pegsMarkdownUpdatedAt') as Promise<number | undefined>,
    db.getAllFromIndex('studySessions', 'by-ts'),
    db.getAll('dailyNotes'),
    db.getAll('dailyQuests'),
    db.get('meta', 'pegResetAt') as Promise<Record<string, number> | undefined>,
    db.get('meta', 'gistSyncConfig') as Promise<GistSyncConfig | undefined>,
  ]);

  const cards: Record<CardKey, StoredCardState> = {};
  for (const item of allCards) {
    cards[item.cardKey] = {
      ...item,
      card: normalizeFsrsCard(item.card),
    };
  }

  const overrides: Record<string, PegOverride> = {};
  for (const ov of allOverrides) {
    overrides[ov.num] = ov;
  }

  const dailyNotes: Record<string, DailyStudyNote> = {};
  for (const note of allNotes) {
    dailyNotes[note.date] = note;
  }

  const dailyQuests: Record<string, DailyQuestCompletion> = {};
  for (const q of allQuests) {
    dailyQuests[q.key] = q;
  }

  const settings: UserSettings = {
    ...createDefaultSettings(),
    ...(savedSettings ?? {}),
  };

  if (settings.icloudSyncPath === LEGACY_DEFAULT_SYNC_PATH) {
    settings.icloudSyncPath = DEFAULT_SYNC_PATH;
    await db.put('meta', settings, 'settings');
  }

  const pegResetAt: Record<string, number> =
    savedPegResetAt && typeof savedPegResetAt === 'object' ? savedPegResetAt : {};

  const gistConfig: GistSyncConfig = {
    token: savedGistConfig?.token ?? '',
    gistId: savedGistConfig?.gistId ?? '',
    autoSync: savedGistConfig?.autoSync ?? true,
  };

  return {
    deviceId,
    cards,
    reviewLogs: allLogs,
    overrides,
    settings,
    lastSyncedAt: lastSyncedAt ?? null,
    pegsMarkdown: typeof pegsMarkdown === 'string' && pegsMarkdown.trim() ? pegsMarkdown : null,
    pegsMarkdownUpdatedAt: typeof pegsMarkdownUpdatedAt === 'number' ? pegsMarkdownUpdatedAt : 0,
    studySessions: allSessions,
    dailyNotes,
    dailyQuests,
    pegResetAt,
    gistConfig,
  };
}

export async function saveCardAndLog(cardState: StoredCardState, log: ReviewLogEvent): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['cards', 'reviewLogs'], 'readwrite');
  await Promise.all([tx.objectStore('cards').put(cardState), tx.objectStore('reviewLogs').put(log), tx.done]);
}

export async function saveStudySession(session: StudySessionEvent): Promise<void> {
  const db = await getDb();
  await db.put('studySessions', session);
}

export async function saveDailyNote(note: DailyStudyNote): Promise<void> {
  const db = await getDb();
  await db.put('dailyNotes', note);
}

export async function saveDailyQuest(quest: DailyQuestCompletion): Promise<void> {
  const db = await getDb();
  await db.put('dailyQuests', quest);
}

export async function saveOverride(override: PegOverride): Promise<void> {
  const db = await getDb();
  await db.put('overrides', override);
}

export async function deleteOverride(num: string): Promise<void> {
  const db = await getDb();
  await db.delete('overrides', num);
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  const db = await getDb();
  await db.put('meta', settings, 'settings');
}

export async function saveLastSyncedAt(ts: number): Promise<void> {
  const db = await getDb();
  await db.put('meta', ts, 'lastSyncedAt');
}

export async function savePegsMarkdown(content: string, updatedAt: number): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('meta', 'readwrite');
  await Promise.all([
    tx.store.put(content, 'pegsMarkdown'),
    tx.store.put(updatedAt, 'pegsMarkdownUpdatedAt'),
    tx.done,
  ]);
}

export async function savePegResetAt(pegResetAt: Record<string, number>): Promise<void> {
  const db = await getDb();
  await db.put('meta', pegResetAt, 'pegResetAt');
}

export async function saveGistSyncConfig(config: GistSyncConfig): Promise<void> {
  const db = await getDb();
  await db.put('meta', config, 'gistSyncConfig');
}

export async function replaceCardsStore(cards: Record<CardKey, StoredCardState>): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('cards', 'readwrite');
  await tx.store.clear();
  for (const card of Object.values(cards)) {
    await tx.store.put(card);
  }
  await tx.done;
}

export async function saveLocalSnapshot(record: LocalSnapshotRecord): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('snapshots', 'readwrite');
  const store = tx.objectStore('snapshots');
  await store.put(record);
  const all = await store.getAll();

  const daily = all.filter((s) => s.kind === 'daily').sort((a, b) => b.savedAt - a.savedAt);
  for (const old of daily.slice(MAX_LOCAL_DAILY_SNAPSHOTS)) {
    await store.delete(old.id);
  }

  const preRestore = all.filter((s) => s.kind === 'pre-restore').sort((a, b) => b.savedAt - a.savedAt);
  for (const old of preRestore.slice(MAX_LOCAL_PRERESTORE_SNAPSHOTS)) {
    await store.delete(old.id);
  }

  await tx.done;
}

export async function loadLocalSnapshots(): Promise<LocalSnapshotRecord[]> {
  const db = await getDb();
  const all = await db.getAll('snapshots');
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function getLocalSnapshot(id: string): Promise<LocalSnapshotRecord | undefined> {
  const db = await getDb();
  return db.get('snapshots', id);
}

export async function replaceAllAfterMerge(params: {
  cards: Record<CardKey, StoredCardState>;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, PegOverride>;
  settings: UserSettings;
  syncedAt: number;
  pegsMarkdown?: string;
  pegsMarkdownUpdatedAt?: number;
  studySessions?: StudySessionEvent[];
  dailyNotes?: Record<string, DailyStudyNote>;
  dailyQuests?: Record<string, DailyQuestCompletion>;
  pegResetAt?: Record<string, number>;
}): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['cards', 'reviewLogs', 'overrides', 'meta', 'studySessions', 'dailyNotes', 'dailyQuests'],
    'readwrite'
  );
  const cardStore = tx.objectStore('cards');
  const logStore = tx.objectStore('reviewLogs');
  const ovStore = tx.objectStore('overrides');
  const metaStore = tx.objectStore('meta');
  const sessionStore = tx.objectStore('studySessions');
  const noteStore = tx.objectStore('dailyNotes');
  const questStore = tx.objectStore('dailyQuests');

  await Promise.all([
    cardStore.clear(),
    logStore.clear(),
    ovStore.clear(),
    sessionStore.clear(),
    noteStore.clear(),
    questStore.clear(),
  ]);
  for (const card of Object.values(params.cards)) {
    await cardStore.put(card);
  }
  for (const log of params.reviewLogs) {
    await logStore.put(log);
  }
  for (const ov of Object.values(params.overrides)) {
    await ovStore.put(ov);
  }
  for (const session of params.studySessions ?? []) {
    await sessionStore.put(session);
  }
  for (const note of Object.values(params.dailyNotes ?? {})) {
    await noteStore.put(note);
  }
  for (const quest of Object.values(params.dailyQuests ?? {})) {
    await questStore.put(quest);
  }
  await metaStore.put(params.settings, 'settings');
  await metaStore.put(params.syncedAt, 'lastSyncedAt');
  if (params.pegResetAt) {
    await metaStore.put(params.pegResetAt, 'pegResetAt');
  }
  if (typeof params.pegsMarkdown === 'string' && params.pegsMarkdown.trim()) {
    await metaStore.put(params.pegsMarkdown, 'pegsMarkdown');
    await metaStore.put(params.pegsMarkdownUpdatedAt ?? params.syncedAt, 'pegsMarkdownUpdatedAt');
  }
  await tx.done;
}

export async function clearAllProgress(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['cards', 'reviewLogs', 'studySessions', 'dailyQuests'], 'readwrite');
  await Promise.all([
    tx.objectStore('cards').clear(),
    tx.objectStore('reviewLogs').clear(),
    tx.objectStore('studySessions').clear(),
    tx.objectStore('dailyQuests').clear(),
    tx.done,
  ]);
}

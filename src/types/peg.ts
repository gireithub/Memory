import type { Card as FsrsCard } from 'ts-fsrs';

export type Track = 'zh' | 'en' | 'both';
export type Direction = 'forward' | 'reverse';
export type RatingLevel = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy
export type DrillMode = 'flashcard' | 'speed' | 'warmup' | 'practice';

export type CardKey = `${string}:${Track}:${Direction}`;

export interface PegItem {
  num: string;        // "1".."9","0" | "01".."99","00"
  group: string;      // "1-0" | "01-10" | ... | "91-00"
  zhWord: string;     // Chinese peg word
  zhHint: string;     // Optional mnemonic hint
  enWord: string;     // English Major System word
  enMeaning: string;  // Chinese gloss of English word
  enKK: string;       // KK phonetic transcription without slashes
  enCode: string;     // Major System consonant code, e.g. "s-s"
}

export interface PegOverride {
  num: string;
  zhWord?: string;
  zhHint?: string;
  enWord?: string;
  enMeaning?: string;
  enKK?: string;
  enCode?: string;
  personalNote?: string;
  imageDataUrl?: string; // Compressed WebP/JPEG data URL
  /** @deprecated Legacy global weak flag; migrated to flaggedWeakTracks */
  flaggedWeak?: boolean;
  /** Per-track weak flags so zh / en / both mistakes stay strictly isolated */
  flaggedWeakTracks?: Partial<Record<Track, boolean>>;
  updatedAt: number;
}

export interface MergedPeg extends PegItem {
  personalNote: string;
  imageDataUrl?: string;
  /** True if flagged weak in any track */
  flaggedWeak: boolean;
  /** Independent weak flags per track */
  flaggedWeakTracks: Record<Track, boolean>;
  isModifiedFromSource: boolean;
  updatedAt?: number;
}

export interface StoredCardState {
  cardKey: CardKey;
  num: string;
  track: Track;
  direction: Direction;
  card: FsrsCard;
  reps: number;
  lapses: number;
  recentMs: number[]; // Last 5 valid recall response times (ms, outliers excluded)
  firstReviewedAt?: number;
  lastReviewedAt?: number;
  /** Most recent Digit Practice contextual miss timestamp (cleared on next clean recall) */
  lastContextMissAt?: number;
}

export interface ReviewLogEvent {
  id: string; // `${deviceId}-${ts}-${rand}` for set-union dedup
  cardKey: CardKey;
  num: string;
  track: Track;
  direction: Direction;
  rating: RatingLevel;
  responseMs: number;
  mode: DrillMode;
  ts: number; // Epoch ms
  /** Same-session mistake retry or consolidation pass: verifies recall without inflating FSRS/recentMs */
  isRetry?: boolean;
  /** Contextual miss from Digit Practice: gently boosts review priority without resetting mature FSRS stability */
  isContextFeedback?: boolean;
}

export interface UserSettings {
  primaryTrack: 'zh' | 'en';
  dailyNewLimit: number;
  targetResponseMs: number; // Default 1500ms
  /** FSRS desired retention rate in [0.85, 0.97], default 0.92 */
  targetRetention?: number;
  planStartDate: string;    // YYYY-MM-DD
  ttsAutoPlay: boolean;
  ttsRate: number;
  ttsVoiceName: string;
  showTimerDuringCard: boolean;
  showCardActionButtons: boolean;
  theme: 'system' | 'light' | 'dark';
  icloudSyncPath: string;
  autoSaveEnabled: boolean;
  updatedAt: number;
}

export interface StudySessionEvent {
  id: string;
  mode: 'warmup' | 'practice';
  track?: Track;
  ts: number;          // Epoch ms when completed
  durationMs: number;
  totalItems: number;
  correctItems: number;
  detail: string;      // e.g. "数字 → 辅音" or "随机 12 位"
}

export interface DailyStudyNote {
  date: string;        // Local YYYY-MM-DD
  content: string;
  updatedAt: number;
}

export interface DailyQuestCompletion {
  key: string;         // `${date}:${track}:${questId}`
  date: string;        // Local YYYY-MM-DD
  track: Track;
  questId: string;
  mode: DrillMode;
  direction?: Direction;
  title: string;
  completedAt: number;
  totalItems: number;
  correctItems: number;
  accuracy: number;    // 0..100
  medianMs?: number | null;
  stars: 1 | 2 | 3;
}

export type CorePegOverride = Omit<PegOverride, 'imageDataUrl'>;

export interface MediaIndexEntry {
  /** Deterministic content hash; empty string when deleted is true */
  hash: string;
  updatedAt: number;
  deleted?: boolean;
}

export interface MediaAssetRecord {
  num: string;
  hash: string;
  dataUrl: string;
  updatedAt: number;
}

export interface SyncMediaBundleV2 {
  version: 2;
  updatedAt: number;
  assets: Record<string, MediaAssetRecord>;
}

export interface SyncBundleV1 {
  version: 1;
  exportedAt: number;
  deviceId: string;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, PegOverride>;
  settings: UserSettings;
  pegsMarkdown?: string;
  pegsMarkdownUpdatedAt?: number;
  studySessions?: StudySessionEvent[];
  dailyNotes?: Record<string, DailyStudyNote>;
  dailyQuests?: Record<string, DailyQuestCompletion>;
  /** Per `${num}:${track}` reset epoch ms; reviews older than this are ignored for FSRS/mastery */
  pegResetAt?: Record<string, number>;
}

export interface SyncBundleV2 {
  version: 2;
  exportedAt: number;
  deviceId: string;
  reviewLogs: ReviewLogEvent[];
  overrides: Record<string, Omit<PegOverride, 'imageDataUrl'>>;
  mediaIndex: Record<string, MediaIndexEntry>;
  settings: UserSettings;
  pegsMarkdown?: string;
  pegsMarkdownUpdatedAt?: number;
  studySessions?: StudySessionEvent[];
  dailyNotes?: Record<string, DailyStudyNote>;
  dailyQuests?: Record<string, DailyQuestCompletion>;
  /** Per `${num}:${track}` reset epoch ms; reviews older than this are ignored for FSRS/mastery */
  pegResetAt?: Record<string, number>;
  /** Global progress reset watermark (CRDT max-register); logs/sessions/quests older than this are ignored */
  progressResetAt?: number;
  /** Tombstones for undone review logs so undoReview never resurrects across devices */
  deletedReviewLogIds?: string[];
  /** Optional inline media for single-file manual export (e.g. for iPhone import) */
  embeddedMedia?: Record<string, MediaAssetRecord>;
}

export type AnySyncBundle = SyncBundleV1 | SyncBundleV2;

export interface GistSyncConfig {
  token: string;
  gistId: string;
  autoSync: boolean;
}

export interface MergeSummary {
  addedLogs: number;
  totalLogs: number;
  updatedOverrides: number;
  settingsUpdated: boolean;
  pegsMarkdownUpdated?: boolean;
  addedSessions?: number;
  updatedDailyNotes?: number;
  updatedDailyQuests?: number;
  updatedMedia?: number;
  progressResetUpdated?: boolean;
  rebuiltCards: number;
  sourceExportedAt?: number;
}

export type BackupTierKind =
  | 'safety'
  | 'recent'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'pre-restore';

export type BackupSafetyReason =
  | 'manual'
  | 'pre-restore'
  | 'pre-reset'
  | 'pre-import'
  | 'data-drop'
  | 'duplicate-absorb';

export interface BackupSnapshotMeta {
  id: string;
  source: 'mac-file' | 'browser-local';
  kind: BackupTierKind;
  reason?: BackupSafetyReason;
  filename: string;
  savedAt: number;
  sizeBytes?: number;
  reviewLogsCount: number;
  overridesCount: number;
  sessionsCount: number;
  dailyNotesCount: number;
  hasPegsMarkdown: boolean;
}

export interface SnapshotMetaRecord {
  id: string;
  kind: BackupTierKind;
  reason?: BackupSafetyReason;
  savedAt: number;
  reviewLogsCount: number;
  overridesCount: number;
  sessionsCount: number;
  dailyNotesCount: number;
  hasPegsMarkdown: boolean;
}

export interface SnapshotPayloadRecord {
  id: string;
  bundle: SyncBundleV2;
}

export interface LocalSnapshotRecord {
  id: string;
  kind: BackupTierKind;
  reason?: BackupSafetyReason;
  savedAt: number;
  bundle: AnySyncBundle;
}

export type MasteryStatus = 'unseen' | 'weak' | 'slow' | 'stale' | 'familiar' | 'reflex';

export interface PegMasteryMetrics {
  num: string;
  status: MasteryStatus;
  medianMs: number | null;
  reps: number;
  lapses: number;
  accuracy: number | null; // 0..1
  dueAt: number | null;
  isDue: boolean;
  /** Real-time FSRS retrievability R(t) in [0, 1], null when unseen */
  retrievability: number | null;
  /** FSRS memory stability in days, null when unseen */
  stabilityDays: number | null;
  /** Days elapsed since last review, null when unseen */
  daysSinceReview: number | null;
  /** True when card exhibits chronic lapses or repeated multi-day struggle (Leech) */
  isLeech: boolean;
  /** Timestamp of unresolved contextual miss from Digit Practice, if any */
  contextMissAt: number | null;
}

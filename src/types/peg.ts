import type { Card as FsrsCard } from 'ts-fsrs';

export type Track = 'zh' | 'en' | 'both';
export type Direction = 'forward' | 'reverse';
export type RatingLevel = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy
export type DrillMode = 'flashcard' | 'speed' | 'warmup' | 'practice';

export type CardKey = `${string}:${Track}:${Direction}`;

export interface PegItem {
  num: string;        // "0".."9" | "00".."99"
  group: string;      // "0-9" | "00-09" | ... | "90-99"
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
  flaggedWeak?: boolean;
  updatedAt: number;
}

export interface MergedPeg extends PegItem {
  personalNote: string;
  imageDataUrl?: string;
  flaggedWeak: boolean;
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
  recentMs: number[]; // Last 5 recall response times (ms)
  lastReviewedAt?: number;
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
}

export interface UserSettings {
  primaryTrack: 'zh' | 'en';
  dailyNewLimit: number;
  targetResponseMs: number; // Default 1500ms
  planStartDate: string;    // YYYY-MM-DD
  ttsAutoPlay: boolean;
  ttsRate: number;
  ttsVoiceName: string;
  showTimerDuringCard: boolean;
  theme: 'system' | 'light' | 'dark';
  icloudSyncPath: string;
  autoSaveEnabled: boolean;
  updatedAt: number;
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
}

export interface MergeSummary {
  addedLogs: number;
  totalLogs: number;
  updatedOverrides: number;
  settingsUpdated: boolean;
  pegsMarkdownUpdated?: boolean;
  rebuiltCards: number;
}

export type MasteryStatus = 'unseen' | 'weak' | 'slow' | 'familiar' | 'reflex';

export interface PegMasteryMetrics {
  num: string;
  status: MasteryStatus;
  medianMs: number | null;
  reps: number;
  lapses: number;
  accuracy: number | null; // 0..1
  dueAt: number | null;
  isDue: boolean;
}

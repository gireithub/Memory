import type {
  CorePegOverride,
  MergedPeg,
  PegItem,
  PegOverride,
  ReviewLogEvent,
  Track,
} from '../types/peg';

export interface MajorRule {
  digit: string;
  sounds: readonly string[];
  display: string;
  extraNote?: string;
  tip: string;
}

export const MAJOR_SYSTEM_RULES: readonly MajorRule[] = [
  {
    digit: '0',
    sounds: ['s', 'z'],
    display: 's · z',
    extraNote: '另含：发 [s] 的 c（如 city）',
    tip: 'zero 首字母 z，搭档清音 s',
  },
  {
    digit: '1',
    sounds: ['t', 'd'],
    display: 't · d',
    tip: 't 有 1 条竖杠，搭档浊音 d',
  },
  {
    digit: '2',
    sounds: ['n'],
    display: 'n',
    tip: '小写 n 有 2 条腿',
  },
  {
    digit: '3',
    sounds: ['m'],
    display: 'm',
    tip: '小写 m 有 3 条腿',
  },
  {
    digit: '4',
    sounds: ['r'],
    display: 'r',
    tip: 'four 的尾音就是 r',
  },
  {
    digit: '5',
    sounds: ['l'],
    display: 'l',
    tip: '左手 5 指拇指与食指成 L 形（罗马数字 L=50）',
  },
  {
    digit: '6',
    sounds: ['j', 'sh', 'ch'],
    display: 'j · sh · ch',
    extraNote: '另含：软 g [dʒ]（如 gem）',
    tip: '6 左右翻转像 J，同组为卷舌/擦音',
  },
  {
    digit: '7',
    sounds: ['k', 'g'],
    display: 'k · g',
    extraNote: '另含：硬 g（如 go）、发 [k] 的 c（如 cat）',
    tip: '两个 7 拼起来像 K，搭档浊音硬 g',
  },
  {
    digit: '8',
    sounds: ['f', 'v'],
    display: 'f · v',
    tip: '手写体小写 f 上下两圈像 8，搭档浊音 v',
  },
  {
    digit: '9',
    sounds: ['p', 'b'],
    display: 'p · b',
    tip: '9 左右翻像 p，上下翻像 b',
  },
] as const;

export const PEG_GROUPS: readonly { id: string; label: string; shortLabel: string; description: string }[] = [
  { id: '0-9', label: '单位数 0～9', shortLabel: '0–9', description: '中文象形 + 单辅音 Major System' },
  { id: '00-09', label: '00～09 组', shortLabel: '00–09', description: '中文零/灵前缀 + 英文 s/z 开头' },
  { id: '10-19', label: '10～19 组', shortLabel: '10–19', description: '英文 t/d 开头' },
  { id: '20-29', label: '20～29 组', shortLabel: '20–29', description: '英文 n 开头' },
  { id: '30-39', label: '30～39 组', shortLabel: '30–39', description: '英文 m 开头' },
  { id: '40-49', label: '40～49 组', shortLabel: '40–49', description: '英文 r 开头' },
  { id: '50-59', label: '50～59 组', shortLabel: '50–59', description: '英文 l 开头' },
  { id: '60-69', label: '60～69 组', shortLabel: '60–69', description: '英文 j/sh/ch 开头' },
  { id: '70-79', label: '70～79 组', shortLabel: '70–79', description: '英文 k/g 开头' },
  { id: '80-89', label: '80～89 组', shortLabel: '80–89', description: '英文 f/v 开头' },
  { id: '90-99', label: '90～99 组', shortLabel: '90–99', description: '英文 p/b 开头' },
] as const;

const PEG_LINE_REGEX = /^-\s+(\d{1,2})--(.+?)--([A-Za-z][A-Za-z0-9 -]*?)\s+\(([^,]+),\/([^/]+)\/,([a-z-]+)\)\s*$/;

export function getPegGroup(num: string): string {
  if (num.length === 1) return '0-9';
  const tens = num[0];
  return `${tens}0-${tens}9`;
}

export function parsePegLine(line: string): PegItem | null {
  const match = line.trim().match(PEG_LINE_REGEX);
  if (!match) return null;

  const [, num, zhRaw, enWord, enMeaning, enKK, enCode] = match;
  const hintMatch = zhRaw.trim().match(/^(.+?)\(([^)]+)\)$/);
  const zhWord = hintMatch ? hintMatch[1].trim() : zhRaw.trim();
  const zhHint = hintMatch ? hintMatch[2].trim() : '';

  return {
    num,
    group: getPegGroup(num),
    zhWord,
    zhHint,
    enWord: enWord.trim(),
    enMeaning: enMeaning.trim(),
    enKK: enKK.trim(),
    enCode: enCode.trim().toLowerCase(),
  };
}

export function formatPegLine(peg: PegItem): string {
  const zhPart = peg.zhHint.trim() ? `${peg.zhWord.trim()}(${peg.zhHint.trim()})` : peg.zhWord.trim();
  return `- ${peg.num}--${zhPart}--${peg.enWord.trim()} (${peg.enMeaning.trim()},/${peg.enKK.trim()}/,${peg.enCode.trim().toLowerCase()})`;
}

export function parsePegsMarkdown(markdown: string): PegItem[] {
  const lines = markdown.split(/\r?\n/);
  const pegs: PegItem[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    if (!line.trim().startsWith('- ')) continue;
    const item = parsePegLine(line);
    if (item && !seen.has(item.num)) {
      seen.add(item.num);
      pegs.push(item);
    }
  }
  return pegs;
}

export function serializePegsMarkdown(originalMarkdown: string, pegs: PegItem[]): string {
  const map = new Map(pegs.map((p) => [p.num, p]));
  const lines = originalMarkdown.split(/\r?\n/);

  return lines
    .map((line) => {
      if (!line.trim().startsWith('- ')) return line;
      const parsed = parsePegLine(line);
      if (!parsed) return line;
      const updated = map.get(parsed.num);
      return updated ? formatPegLine(updated) : line;
    })
    .join('\n');
}

export function resolveWeakTracks(ov?: PegOverride): Record<Track, boolean> {
  if (!ov) {
    return { zh: false, en: false, both: false };
  }
  if (ov.flaggedWeakTracks) {
    return {
      zh: Boolean(ov.flaggedWeakTracks.zh),
      en: Boolean(ov.flaggedWeakTracks.en),
      both: Boolean(ov.flaggedWeakTracks.both),
    };
  }
  // Legacy fallback if unmigrated
  const legacy = Boolean(ov.flaggedWeak);
  return { zh: legacy, en: legacy, both: legacy };
}

export function isPegWeakInTrack(peg: Pick<MergedPeg, 'flaggedWeakTracks'>, track: Track): boolean {
  return Boolean(peg.flaggedWeakTracks[track]);
}

/**
 * Migrates legacy global `flaggedWeak: true` overrides into per-track `flaggedWeakTracks`
 * using historical mistake logs (`rating === 1`), falling back to `defaultTrack` if none exist.
 */
export function migrateLegacyWeakOverrides(
  overrides: Record<string, PegOverride>,
  reviewLogs: readonly ReviewLogEvent[],
  defaultTrack: Track = 'zh'
): { overrides: Record<string, PegOverride>; changed: boolean } {
  let changed = false;
  const next: Record<string, PegOverride> = { ...overrides };

  for (const [num, ov] of Object.entries(overrides)) {
    if (ov.flaggedWeakTracks === undefined && ov.flaggedWeak !== undefined) {
      changed = true;
      const cleaned: PegOverride = { ...ov };
      delete cleaned.flaggedWeak;
      if (ov.flaggedWeak) {
        const mistakeTracks = new Set<Track>();
        for (const log of reviewLogs) {
          if (log.num === num && log.rating === 1) {
            mistakeTracks.add(log.track);
          }
        }
        const tracks: Partial<Record<Track, boolean>> = {};
        if (mistakeTracks.size > 0) {
          for (const t of mistakeTracks) {
            tracks[t] = true;
          }
        } else {
          tracks[defaultTrack] = true;
        }
        cleaned.flaggedWeakTracks = tracks;
      }
      next[num] = cleaned;
    }
  }

  return { overrides: next, changed };
}

/**
 * Returns true if any of the 6 fields persisted in `数字桩.md` is set on the override.
 */
export function hasMarkdownOverrideFields(ov?: CorePegOverride | PegOverride): boolean {
  if (!ov) return false;
  return (
    ov.zhWord !== undefined ||
    ov.zhHint !== undefined ||
    ov.enWord !== undefined ||
    ov.enMeaning !== undefined ||
    ov.enKK !== undefined ||
    ov.enCode !== undefined
  );
}

/**
 * Compares the 6 markdown-backed fields between two PegItems.
 */
export function didMarkdownFieldsChange(prev?: PegItem, next?: PegItem): boolean {
  if (!prev || !next) return false;
  return (
    prev.zhWord.trim() !== next.zhWord.trim() ||
    prev.zhHint.trim() !== next.zhHint.trim() ||
    prev.enWord.trim() !== next.enWord.trim() ||
    prev.enMeaning.trim() !== next.enMeaning.trim() ||
    prev.enKK.trim() !== next.enKK.trim() ||
    prev.enCode.trim().toLowerCase() !== next.enCode.trim().toLowerCase()
  );
}

/**
 * Detects all peg numbers whose 6 markdown-backed fields differ between `prevPegs` and `nextPegs`.
 */
export function detectChangedMarkdownPegNums(
  prevPegs: readonly PegItem[],
  nextPegs: readonly PegItem[]
): string[] {
  const prevMap = new Map(prevPegs.map((p) => [p.num, p]));
  const changed: string[] = [];

  for (const next of nextPegs) {
    const prev = prevMap.get(next.num);
    if (!prev) continue;
    if (didMarkdownFieldsChange(prev, next)) {
      changed.push(next.num);
    }
  }
  return changed;
}

/**
 * Formats a list of peg numbers concisely for Toasts and banners.
 */
export function formatPegNumList(nums: readonly string[], maxShow = 6): string {
  if (nums.length === 0) return '';
  if (nums.length <= maxShow) return nums.join('、');
  return `${nums.slice(0, maxShow).join('、')} 等 ${nums.length} 个`;
}

/**
 * Removes the 6 markdown-backed word fields from an override while preserving
 * `personalNote`, `flaggedWeakTracks`, and advancing `updatedAt` monotonically
 * so older pre-absorption overrides from other devices cannot resurrect via LWW.
 */
export function stripMarkdownFieldsFromOverride(
  ov: CorePegOverride,
  updatedAt: number
): CorePegOverride {
  const nextTs = Math.max(updatedAt, (ov.updatedAt ?? 0) + 1);
  const cleaned: CorePegOverride = {
    num: ov.num,
    updatedAt: nextTs,
  };
  if (ov.personalNote !== undefined && ov.personalNote !== '') {
    cleaned.personalNote = ov.personalNote;
  }
  if (ov.flaggedWeakTracks !== undefined) {
    const wt: Partial<Record<Track, boolean>> = {};
    if (ov.flaggedWeakTracks.zh) wt.zh = true;
    if (ov.flaggedWeakTracks.en) wt.en = true;
    if (ov.flaggedWeakTracks.both) wt.both = true;
    cleaned.flaggedWeakTracks = wt;
  } else if (ov.flaggedWeak !== undefined) {
    cleaned.flaggedWeak = ov.flaggedWeak;
  }
  return cleaned;
}

/**
 * Serializes current merged pegs (base markdown + overrides) into updated markdown text
 * and absorbs/clears the 6 markdown word fields from `overrides` (preserving personal notes
 * and per-track weak flags).
 */
export function absorbOverridesIntoMarkdown(params: {
  rawMarkdown: string;
  overrides: Record<string, CorePegOverride>;
  now?: number;
}): {
  markdown: string;
  overrides: Record<string, CorePegOverride>;
  changedNums: string[];
  absorbedNums: string[];
  markdownChanged: boolean;
  overridesChanged: boolean;
  absorbedAt: number;
} {
  const { rawMarkdown, overrides } = params;
  const now = params.now ?? Date.now();
  const basePegs = rawMarkdown.trim() ? parsePegsMarkdown(rawMarkdown) : [];
  if (basePegs.length === 0) {
    return {
      markdown: rawMarkdown,
      overrides: { ...overrides },
      changedNums: [],
      absorbedNums: [],
      markdownChanged: false,
      overridesChanged: false,
      absorbedAt: now,
    };
  }

  const mergedPegs = mergePegsWithOverrides(basePegs, overrides);
  const changedNums = detectChangedMarkdownPegNums(basePegs, mergedPegs);
  const nextMarkdown = serializePegsMarkdown(rawMarkdown, mergedPegs);

  let maxOvTs = 0;
  for (const ov of Object.values(overrides)) {
    if (hasMarkdownOverrideFields(ov) && (ov.updatedAt ?? 0) > maxOvTs) {
      maxOvTs = ov.updatedAt ?? 0;
    }
  }
  const absorbedAt = Math.max(now, maxOvTs + 1);

  const nextOverrides: Record<string, CorePegOverride> = { ...overrides };
  const absorbedNums: string[] = [];

  for (const [num, ov] of Object.entries(overrides)) {
    if (hasMarkdownOverrideFields(ov)) {
      nextOverrides[num] = stripMarkdownFieldsFromOverride(ov, absorbedAt);
      absorbedNums.push(num);
    }
  }
  absorbedNums.sort((a, b) => a.length - b.length || a.localeCompare(b));

  return {
    markdown: nextMarkdown,
    overrides: nextOverrides,
    changedNums,
    absorbedNums,
    markdownChanged: nextMarkdown !== rawMarkdown,
    overridesChanged: absorbedNums.length > 0,
    absorbedAt,
  };
}

/**
 * Reconciles an externally edited on-disk `数字桩.md` against local `overrides` using
 * timestamp precedence (`diskMtimeMs` vs `ov.updatedAt`):
 * - For pegs edited on disk where `diskMtimeMs >= ov.updatedAt`, clears stale markdown
 *   override fields so the editor edit takes effect cleanly.
 * - For pegs where `ov.updatedAt > diskMtimeMs`, keeps the newer override intact so
 *   auto/one-click write-back can propagate it back to disk.
 * - Computes `effectiveTrackChanges` comparing effective (base + override) pegs before
 *   and after reconciliation so FSRS progress resets only when effective words change.
 */
export function reconcileDiskMarkdownWithOverrides(params: {
  prevMarkdown: string;
  diskMarkdown: string;
  diskMtimeMs: number;
  overrides: Record<string, CorePegOverride>;
  now?: number;
}): {
  overrides: Record<string, CorePegOverride>;
  clearedOverrideNums: string[];
  diskChangedNums: string[];
  effectiveTrackChanges: Array<{ num: string; tracks: Track[] }>;
  overridesChanged: boolean;
} {
  const { prevMarkdown, diskMarkdown, diskMtimeMs, overrides } = params;
  const now = params.now ?? Date.now();
  const prevBase = prevMarkdown.trim() ? parsePegsMarkdown(prevMarkdown) : [];
  const diskBase = diskMarkdown.trim() ? parsePegsMarkdown(diskMarkdown) : [];

  const prevEffective = prevBase.length > 0 ? mergePegsWithOverrides(prevBase, overrides) : [];
  const diskChangedNums =
    prevBase.length > 0 ? detectChangedMarkdownPegNums(prevBase, diskBase) : [];

  const candidateNums =
    prevBase.length > 0
      ? new Set(diskChangedNums)
      : new Set(
          Object.entries(overrides)
            .filter(([, ov]) => hasMarkdownOverrideFields(ov))
            .map(([num]) => num)
        );

  const nextOverrides: Record<string, CorePegOverride> = { ...overrides };
  const clearedOverrideNums: string[] = [];

  for (const num of candidateNums) {
    const ov = nextOverrides[num];
    if (!ov || !hasMarkdownOverrideFields(ov)) continue;
    if (diskMtimeMs >= (ov.updatedAt ?? 0)) {
      nextOverrides[num] = stripMarkdownFieldsFromOverride(ov, Math.max(now, diskMtimeMs));
      clearedOverrideNums.push(num);
    }
  }
  clearedOverrideNums.sort((a, b) => a.length - b.length || a.localeCompare(b));

  const nextEffective = mergePegsWithOverrides(diskBase, nextOverrides);
  const effectiveTrackChanges =
    prevEffective.length > 0 ? detectChangedPegTracks(prevEffective, nextEffective) : [];

  return {
    overrides: nextOverrides,
    clearedOverrideNums,
    diskChangedNums,
    effectiveTrackChanges,
    overridesChanged: clearedOverrideNums.length > 0,
  };
}

/**
 * Detects which peg tracks changed core mnemonic words between two peg lists.
 * - Changing zhWord resets 'zh' and 'both'
 * - Changing enWord or enCode resets 'en' and 'both'
 */
export function detectChangedPegTracks(
  prevPegs: readonly PegItem[],
  nextPegs: readonly PegItem[]
): Array<{ num: string; tracks: Track[] }> {
  const prevMap = new Map(prevPegs.map((p) => [p.num, p]));
  const changes: Array<{ num: string; tracks: Track[] }> = [];

  for (const next of nextPegs) {
    const prev = prevMap.get(next.num);
    if (!prev) continue;
    const zhChanged = prev.zhWord.trim() !== next.zhWord.trim();
    const enChanged =
      prev.enWord.trim() !== next.enWord.trim() ||
      prev.enCode.trim().toLowerCase() !== next.enCode.trim().toLowerCase();

    if (zhChanged || enChanged) {
      const tracks = new Set<Track>();
      if (zhChanged) {
        tracks.add('zh');
        tracks.add('both');
      }
      if (enChanged) {
        tracks.add('en');
        tracks.add('both');
      }
      changes.push({ num: next.num, tracks: Array.from(tracks) });
    }
  }

  return changes;
}

export function mergePegsWithOverrides(
  basePegs: PegItem[],
  overrides: Record<string, PegOverride>
): MergedPeg[] {
  return basePegs.map((base) => {
    const ov = overrides[base.num];
    if (!ov) {
      return {
        ...base,
        personalNote: '',
        flaggedWeak: false,
        flaggedWeakTracks: { zh: false, en: false, both: false },
        isModifiedFromSource: false,
      };
    }

    const zhWord = ov.zhWord !== undefined ? ov.zhWord : base.zhWord;
    const zhHint = ov.zhHint !== undefined ? ov.zhHint : base.zhHint;
    const enWord = ov.enWord !== undefined ? ov.enWord : base.enWord;
    const enMeaning = ov.enMeaning !== undefined ? ov.enMeaning : base.enMeaning;
    const enKK = ov.enKK !== undefined ? ov.enKK : base.enKK;
    const enCode = ov.enCode !== undefined ? ov.enCode : base.enCode;

    const isModifiedFromSource =
      zhWord !== base.zhWord ||
      zhHint !== base.zhHint ||
      enWord !== base.enWord ||
      enMeaning !== base.enMeaning ||
      enKK !== base.enKK ||
      enCode !== base.enCode;

    const flaggedWeakTracks = resolveWeakTracks(ov);
    const flaggedWeak = flaggedWeakTracks.zh || flaggedWeakTracks.en || flaggedWeakTracks.both;

    return {
      ...base,
      zhWord,
      zhHint,
      enWord,
      enMeaning,
      enKK,
      enCode,
      personalNote: ov.personalNote ?? '',
      imageDataUrl: ov.imageDataUrl,
      flaggedWeak,
      flaggedWeakTracks,
      isModifiedFromSource,
      updatedAt: ov.updatedAt,
    };
  });
}

export interface MajorValidationPair {
  digit: string;
  sound: string;
  valid: boolean;
  expected: readonly string[];
}

export interface MajorValidationResult {
  valid: boolean;
  pairs: MajorValidationPair[];
  message?: string;
}

export function validateMajorCode(num: string, enCode: string): MajorValidationResult {
  const cleaned = enCode.trim().toLowerCase();
  const parts = cleaned ? cleaned.split('-').map((s) => s.trim()) : [];
  const digits = num.split('');

  if (parts.length !== digits.length) {
    return {
      valid: false,
      pairs: digits.map((digit, i) => ({
        digit,
        sound: parts[i] ?? '?',
        valid: false,
        expected: MAJOR_SYSTEM_RULES[Number(digit)]?.sounds ?? [],
      })),
      message: `数字 ${num} 需要恰好 ${digits.length} 个辅音编码（当前为 ${parts.length} 个）`,
    };
  }

  const pairs = digits.map((digit, i) => {
    const rule = MAJOR_SYSTEM_RULES[Number(digit)];
    const expected = rule ? rule.sounds : [];
    const sound = parts[i];
    return {
      digit,
      sound,
      valid: expected.includes(sound),
      expected,
    };
  });

  const invalidPair = pairs.find((p) => !p.valid);
  return {
    valid: !invalidPair,
    pairs,
    message: invalidPair
      ? `数字 ${invalidPair.digit} 应对应 [${invalidPair.expected.join('/')}]，当前为 "${invalidPair.sound}"`
      : undefined,
  };
}

const SOUND_PATTERNS: Record<string, RegExp> = {
  s: /^(?:ss|sc|ce|ci|cy|s|c|z)/i,
  z: /^(?:zz|se|z|s)/i,
  t: /^(?:tt|t)/i,
  d: /^(?:dd|d)/i,
  n: /^(?:kn|gn|nn|n)/i,
  m: /^(?:mb|mm|m)/i,
  r: /^(?:rr|wr|r)/i,
  l: /^(?:ll|l)/i,
  j: /^(?:dge|dg|ge|gi|gy|j|g)/i,
  sh: /^(?:sh|ch|ti|ci)/i,
  ch: /^(?:tch|ch)/i,
  k: /^(?:ck|ch|cc|k|c|q)/i,
  g: /^(?:gg|gh|g)/i,
  f: /^(?:ff|ph|gh|f)/i,
  v: /^(?:vv|v)/i,
  p: /^(?:pp|p)/i,
  b: /^(?:bb|b)/i,
};

export interface WordHighlightSegment {
  text: string;
  highlighted: boolean;
  digit?: string;
}

/**
 * Highlights consonant spellings in an English word that correspond to the Major System code.
 * Purely visual aid; gracefully leaves unmatched letters dimmed.
 */
export function highlightMajorWord(enWord: string, num: string, enCode: string): WordHighlightSegment[] {
  const parts = enCode.trim().toLowerCase().split('-');
  const digits = num.split('');
  if (parts.length !== digits.length || !enWord) {
    return [{ text: enWord, highlighted: false }];
  }

  const segments: WordHighlightSegment[] = [];
  let cursor = 0;
  let partIndex = 0;

  while (cursor < enWord.length) {
    if (partIndex < parts.length) {
      const sound = parts[partIndex];
      const pattern = SOUND_PATTERNS[sound];
      const remaining = enWord.slice(cursor);
      const match = pattern ? remaining.match(pattern) : null;
      if (match && match[0]) {
        // Avoid matching silent 'c' or 'g' incorrectly when 'gn'/'kn' applies at cursor
        segments.push({
          text: match[0],
          highlighted: true,
          digit: digits[partIndex],
        });
        cursor += match[0].length;
        partIndex += 1;
        continue;
      }
    }

    const last = segments[segments.length - 1];
    if (last && !last.highlighted) {
      last.text += enWord[cursor];
    } else {
      segments.push({ text: enWord[cursor], highlighted: false });
    }
    cursor += 1;
  }

  return segments;
}

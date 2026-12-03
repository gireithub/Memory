import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  absorbOverridesIntoMarkdown,
  comparePegNum,
  detectChangedMarkdownPegNums,
  detectChangedPegTracks,
  formatPegNumList,
  formatPegSequenceIndex,
  formatPegSequenceNum,
  getPegGroup,
  highlightMajorWord,
  mergePegsWithOverrides,
  migrateLegacyWeakOverrides,
  parsePegsMarkdown,
  reconcileDiskMarkdownWithOverrides,
  serializePegsMarkdown,
  validateMajorCode,
} from './pegParser';

const SYNTHETIC_MARKDOWN = `# 数字桩总表（示例测试集）

## 编码规则
- 0 = s/z, 1 = t/d, 2 = n, 3 = m, 4 = r, 5 = l, 6 = j/sh/ch, 7 = k/g, 8 = f/v, 9 = p/b

## 单位数
- 0--示例零--saw (锯子,/sɔ/,s)
- 1--示例一(象形)--tie (领带,/taɪ/,t)

## 两位数
- 03--示例零三(意义:测试,谐音:零三)--sum (总和,/sʌm/,s-m)
- 19--示例一九--TAP (水龙头,/tæp/,t-p)
- 62--示例六二(谐音:测试)--chin (下巴,/tʃɪn/,ch-n)
`;

const REAL_MD_PATH = path.resolve(process.cwd(), '数字桩.md');
const hasLocalRealMd = fs.existsSync(REAL_MD_PATH);

describe('pegParser (synthetic fixtures for CI without private pegs file)', () => {
  it('parses entries with parenthetical hints, commas, uppercase words, and digraphs in 1..9,0 / 01..99,00 order', () => {
    const pegs = parsePegsMarkdown(SYNTHETIC_MARKDOWN);
    expect(pegs).toHaveLength(5);
    // Canonical order places 1 before 0, and two-digits in 01..99, 00 order
    expect(pegs.map((p) => p.num)).toEqual(['1', '0', '03', '19', '62']);

    const byNum = new Map(pegs.map((p) => [p.num, p]));

    expect(byNum.get('0')).toMatchObject({
      num: '0',
      group: '1-0',
      zhWord: '示例零',
      zhHint: '',
      enWord: 'saw',
      enMeaning: '锯子',
      enKK: 'sɔ',
      enCode: 's',
    });

    expect(byNum.get('03')).toMatchObject({
      num: '03',
      group: '01-10',
      zhWord: '示例零三',
      zhHint: '意义:测试,谐音:零三',
      enWord: 'sum',
      enMeaning: '总和',
      enKK: 'sʌm',
      enCode: 's-m',
    });

    expect(byNum.get('19')).toMatchObject({
      group: '11-20',
      enWord: 'TAP',
      enMeaning: '水龙头',
      enCode: 't-p',
    });

    expect(byNum.get('62')).toMatchObject({
      group: '61-70',
      zhWord: '示例六二',
      zhHint: '谐音:测试',
      enWord: 'chin',
      enCode: 'ch-n',
    });
  });

  it('sorts and groups peg numbers with 0 after 9 and 00 after 99', () => {
    const sample = ['0', '00', '1', '9', '01', '10', '11', '99'];
    expect([...sample].sort(comparePegNum)).toEqual(['1', '9', '0', '01', '10', '11', '99', '00']);
    expect(getPegGroup('1')).toBe('1-0');
    expect(getPegGroup('0')).toBe('1-0');
    expect(getPegGroup('01')).toBe('01-10');
    expect(getPegGroup('10')).toBe('01-10');
    expect(getPegGroup('11')).toBe('11-20');
    expect(getPegGroup('90')).toBe('81-90');
    expect(getPegGroup('91')).toBe('91-00');
    expect(getPegGroup('99')).toBe('91-00');
    expect(getPegGroup('00')).toBe('91-00');
  });

  it('preserves header rules and supports lossless round-trip serialization after edits', () => {
    const pegs = parsePegsMarkdown(SYNTHETIC_MARKDOWN);
    const edited = pegs.map((p) =>
      p.num === '03'
        ? { ...p, zhWord: '示例改', zhHint: '谐音:新', enWord: 'seam', enMeaning: '接缝', enKK: 'sim', enCode: 's-m' }
        : p
    );

    const outMd = serializePegsMarkdown(SYNTHETIC_MARKDOWN, edited);
    expect(outMd).toContain('# 数字桩总表（示例测试集）');
    expect(outMd).toContain('## 编码规则');
    expect(outMd).toContain('- 03--示例改(谐音:新)--seam (接缝,/sim/,s-m)');

    const reparsed = parsePegsMarkdown(outMd);
    expect(reparsed).toHaveLength(5);
    expect(reparsed.find((p) => p.num === '03')).toMatchObject({
      zhWord: '示例改',
      zhHint: '谐音:新',
      enWord: 'seam',
      enMeaning: '接缝',
      enKK: 'sim',
      enCode: 's-m',
    });
  });

  it('validates Major System consonant mappings and rejects invalid ones', () => {
    expect(validateMajorCode('03', 's-m').valid).toBe(true);
    expect(validateMajorCode('23', 'n-m').valid).toBe(true);
    expect(validateMajorCode('62', 'ch-n').valid).toBe(true);
    expect(validateMajorCode('07', 's-m').valid).toBe(false);
    expect(validateMajorCode('07', 's').valid).toBe(false);
  });

  it('highlights Major System consonant spellings cleanly', () => {
    const segs = highlightMajorWord('chin', '62', 'ch-n');
    const highlighted = segs.filter((s) => s.highlighted).map((s) => s.text.toLowerCase());
    expect(highlighted).toEqual(['ch', 'n']);
  });

  it('keeps updated base markdown peg words when override only contains personalNote or weak flag', () => {
    const pegs = parsePegsMarkdown(SYNTHETIC_MARKDOWN);
    const updatedBase = pegs.map((p) => (p.num === '03' ? { ...p, zhWord: '新版示例' } : p));
    const merged = mergePegsWithOverrides(updatedBase, {
      '03': { num: '03', personalNote: '私有画面联想', flaggedWeak: true, updatedAt: 1000 },
    });
    const peg03 = merged.find((p) => p.num === '03');
    expect(peg03?.zhWord).toBe('新版示例');
    expect(peg03?.personalNote).toBe('私有画面联想');
    expect(peg03?.flaggedWeak).toBe(true);
    expect(peg03?.isModifiedFromSource).toBe(false);
  });

  it('detects changed peg tracks precisely when zhWord or enWord/enCode changes', () => {
    const prev = parsePegsMarkdown(SYNTHETIC_MARKDOWN);
    const next = prev.map((p) => {
      if (p.num === '03') return { ...p, zhWord: '新中文词' };
      if (p.num === '19') return { ...p, enWord: 'tub', enCode: 't-b' };
      if (p.num === '62') return { ...p, zhHint: '仅改标注不归零', enMeaning: '仅改释义' };
      return p;
    });

    const changes = detectChangedPegTracks(prev, next);
    expect(changes).toEqual([
      { num: '03', tracks: ['zh', 'both'] },
      { num: '19', tracks: ['en', 'both'] },
    ]);
  });

  it('migrates legacy global flaggedWeak into per-track flaggedWeakTracks using mistake logs', () => {
    const { overrides, changed } = migrateLegacyWeakOverrides(
      {
        '09': { num: '09', flaggedWeak: true, updatedAt: 1000 },
        '18': { num: '18', flaggedWeak: true, updatedAt: 1000 },
      },
      [
        {
          id: 'l1',
          cardKey: '09:zh:forward',
          num: '09',
          track: 'zh',
          direction: 'forward',
          rating: 1,
          responseMs: 2500,
          mode: 'flashcard',
          ts: 500,
        },
        {
          id: 'l2',
          cardKey: '09:en:forward',
          num: '09',
          track: 'en',
          direction: 'forward',
          rating: 4,
          responseMs: 900,
          mode: 'flashcard',
          ts: 600,
        },
      ],
      'zh'
    );

    expect(changed).toBe(true);
    expect(overrides['09'].flaggedWeak).toBeUndefined();
    expect(overrides['09'].flaggedWeakTracks).toEqual({ zh: true });
    expect(overrides['18'].flaggedWeakTracks).toEqual({ zh: true });
  });

  it('absorbs markdown word fields from overrides into markdown while preserving notes and weak flags', () => {
    const result = absorbOverridesIntoMarkdown({
      rawMarkdown: SYNTHETIC_MARKDOWN,
      overrides: {
        '03': {
          num: '03',
          zhWord: '灵山',
          zhHint: '谐音:新',
          personalNote: '大佛金光闪闪',
          flaggedWeakTracks: { zh: true },
          updatedAt: 5000,
        },
        '19': {
          num: '19',
          enWord: 'tub',
          enMeaning: '浴缸',
          enKK: 'tʌb',
          enCode: 't-b',
          updatedAt: 4000,
        },
      },
      now: 6000,
    });

    expect(result.markdownChanged).toBe(true);
    expect(result.overridesChanged).toBe(true);
    expect(result.changedNums).toEqual(['03', '19']);
    expect(result.absorbedNums).toEqual(['03', '19']);
    expect(result.markdown).toContain('- 03--灵山(谐音:新)--sum (总和,/sʌm/,s-m)');
    expect(result.markdown).toContain('- 19--示例一九--tub (浴缸,/tʌb/,t-b)');

    // Word fields cleared, personalNote & flaggedWeakTracks preserved, updatedAt advanced
    expect(result.overrides['03']).toEqual({
      num: '03',
      personalNote: '大佛金光闪闪',
      flaggedWeakTracks: { zh: true },
      updatedAt: 6000,
    });
    expect(result.overrides['19']).toEqual({
      num: '19',
      updatedAt: 6000,
    });
  });

  it('reconciles external disk markdown edits against overrides using timestamp precedence', () => {
    const diskMd = SYNTHETIC_MARKDOWN
      .replace('- 03--示例零三(意义:测试,谐音:零三)--sum (总和,/sʌm/,s-m)', '- 03--磁盘新词--sum (总和,/sʌm/,s-m)')
      .replace('- 19--示例一九--TAP (水龙头,/tæp/,t-p)', '- 19--磁盘旧改--TAP (水龙头,/tæp/,t-p)');

    const reconciled = reconcileDiskMarkdownWithOverrides({
      prevMarkdown: SYNTHETIC_MARKDOWN,
      diskMarkdown: diskMd,
      diskMtimeMs: 5000,
      overrides: {
        // Older override (< diskMtimeMs 5000) -> should be cleared so disk edit takes effect
        '03': {
          num: '03',
          zhWord: '旧iPhone词',
          personalNote: '保留笔记',
          flaggedWeakTracks: { en: true },
          updatedAt: 3000,
        },
        // Newer override (> diskMtimeMs 5000) -> should be preserved!
        '19': {
          num: '19',
          zhWord: '更新的iPhone词',
          updatedAt: 7000,
        },
      },
      now: 8000,
    });

    expect(reconciled.diskChangedNums).toEqual(['03', '19']);
    expect(reconciled.clearedOverrideNums).toEqual(['03']);
    expect(reconciled.overrides['03'].zhWord).toBeUndefined();
    expect(reconciled.overrides['03'].personalNote).toBe('保留笔记');
    expect(reconciled.overrides['03'].flaggedWeakTracks).toEqual({ en: true });
    expect(reconciled.overrides['19'].zhWord).toBe('更新的iPhone词');
    // Only 03 changed effective word (19 stayed '更新的iPhone词')
    expect(reconciled.effectiveTrackChanges).toEqual([{ num: '03', tracks: ['zh', 'both'] }]);
  });

  it('detects markdown diffs across all 6 fields and formats peg num lists concisely', () => {
    const a = parsePegsMarkdown(SYNTHETIC_MARKDOWN);
    const b = a.map((p) => (p.num === '62' ? { ...p, enMeaning: '下颚' } : p));
    expect(detectChangedMarkdownPegNums(a, b)).toEqual(['62']);
    expect(formatPegNumList(['01', '12'])).toBe('01、12');
    expect(formatPegNumList(['01', '02', '03', '04', '05', '06', '07'])).toBe(
      '01、02、03、04、05、06 等 7 个'
    );
  });

  it('formats peg sequence numbers using 1..9,0 for <=10, 01..99,00 for 11..100, and natural numbers for >100', () => {
    // <= 10 uses single-digit peg group (1..9, 0)
    expect(Array.from({ length: 6 }, (_, i) => formatPegSequenceIndex(i, 6))).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ]);
    expect(Array.from({ length: 10 }, (_, i) => formatPegSequenceIndex(i, 10))).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '0',
    ]);

    // 11..100 uses two-digit peg group (01..99, 00)
    expect(Array.from({ length: 11 }, (_, i) => formatPegSequenceIndex(i, 11))).toEqual([
      '01',
      '02',
      '03',
      '04',
      '05',
      '06',
      '07',
      '08',
      '09',
      '10',
      '11',
    ]);
    expect(formatPegSequenceNum(1, 21)).toBe('01');
    expect(formatPegSequenceNum(21, 21)).toBe('21');
    expect(formatPegSequenceNum(1, 100)).toBe('01');
    expect(formatPegSequenceNum(99, 100)).toBe('99');
    expect(formatPegSequenceNum(100, 100)).toBe('00');

    // > 100 falls back to plain natural numbers (1..N)
    expect(formatPegSequenceNum(1, 101)).toBe('1');
    expect(formatPegSequenceNum(10, 110)).toBe('10');
    expect(formatPegSequenceNum(100, 110)).toBe('100');
    expect(formatPegSequenceNum(110, 110)).toBe('110');
  });

  it('preserves CRLF line endings, handles special punctuation round-trip, and highlights scow cleanly', () => {
    const crlfMd = '# header\r\n- 07--示例零七(提示(内))--cat\'s (猫, 猫咪,/kæts/,s-k)\r\n';
    const parsed = parsePegsMarkdown(crlfMd);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      num: '07',
      zhWord: '示例零七',
      zhHint: '提示(内)',
      enWord: "cat's",
      enMeaning: '猫, 猫咪',
      enKK: 'kæts',
      enCode: 's-k',
    });

    const out = serializePegsMarkdown(crlfMd, parsed);
    expect(out).toBe(crlfMd);

    const scowSegs = highlightMajorWord('scow', '07', 's-k');
    const scowDigits = scowSegs.filter((s) => s.highlighted).map((s) => `${s.digit}:${s.text}`);
    expect(scowDigits).toEqual(['0:s', '7:c']);
  });
});

describe.runIf(hasLocalRealMd)('local private 数字桩.md integrity check', () => {
  it('parses all 110 pegs, validates every Major System code, and includes updated 08/09/18 pegs', () => {
    const realMarkdown = fs.readFileSync(REAL_MD_PATH, 'utf8');
    const pegs = parsePegsMarkdown(realMarkdown);
    expect(pegs).toHaveLength(110);
    expect(pegs.filter((p) => p.num.length === 1)).toHaveLength(10);
    expect(pegs.filter((p) => p.num.length === 2)).toHaveLength(100);
    expect(pegs[0].num).toBe('1');
    expect(pegs[9].num).toBe('0');
    expect(pegs[10].num).toBe('01');
    expect(pegs[109].num).toBe('00');

    const byNum = new Map(pegs.map((p) => [p.num, p]));
    expect(byNum.get('08')?.zhWord).toBe('篱笆');
    expect(byNum.get('09')?.zhWord).toBe('菱角');
    expect(byNum.get('18')?.zhWord).toBe('罗汉');

    for (const peg of pegs) {
      const res = validateMajorCode(peg.num, peg.enCode);
      expect(res.valid, `Peg ${peg.num} failed validation: ${res.message}`).toBe(true);
    }
  });
});

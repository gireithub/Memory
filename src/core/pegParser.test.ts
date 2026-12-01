import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  highlightMajorWord,
  mergePegsWithOverrides,
  parsePegsMarkdown,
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
  it('parses entries with parenthetical hints, commas, uppercase words, and digraphs', () => {
    const pegs = parsePegsMarkdown(SYNTHETIC_MARKDOWN);
    expect(pegs).toHaveLength(5);

    const byNum = new Map(pegs.map((p) => [p.num, p]));

    expect(byNum.get('0')).toMatchObject({
      num: '0',
      group: '0-9',
      zhWord: '示例零',
      zhHint: '',
      enWord: 'saw',
      enMeaning: '锯子',
      enKK: 'sɔ',
      enCode: 's',
    });

    expect(byNum.get('03')).toMatchObject({
      num: '03',
      group: '00-09',
      zhWord: '示例零三',
      zhHint: '意义:测试,谐音:零三',
      enWord: 'sum',
      enMeaning: '总和',
      enKK: 'sʌm',
      enCode: 's-m',
    });

    expect(byNum.get('19')).toMatchObject({
      enWord: 'TAP',
      enMeaning: '水龙头',
      enCode: 't-p',
    });

    expect(byNum.get('62')).toMatchObject({
      zhWord: '示例六二',
      zhHint: '谐音:测试',
      enWord: 'chin',
      enCode: 'ch-n',
    });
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
});

describe.runIf(hasLocalRealMd)('local private 数字桩.md integrity check', () => {
  it('parses all 110 pegs and validates every Major System code locally', () => {
    const realMarkdown = fs.readFileSync(REAL_MD_PATH, 'utf8');
    const pegs = parsePegsMarkdown(realMarkdown);
    expect(pegs).toHaveLength(110);
    expect(pegs.filter((p) => p.num.length === 1)).toHaveLength(10);
    expect(pegs.filter((p) => p.num.length === 2)).toHaveLength(100);

    for (const peg of pegs) {
      const res = validateMajorCode(peg.num, peg.enCode);
      expect(res.valid, `Peg ${peg.num} failed validation: ${res.message}`).toBe(true);
    }
  });
});

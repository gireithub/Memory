import { describe, expect, it } from 'vitest';
import { chunkDigitsToPegs, PI_DIGITS_100 } from './digitChunker';

describe('digitChunker', () => {
  it('splits even-length digit strings into 2-digit chunks', () => {
    const chunks = chunkDigitsToPegs('14159265', new Map());
    expect(chunks.map((c) => c.num)).toEqual(['14', '15', '92', '65']);
  });

  it('splits odd-length digit strings with trailing single digit mapped to 0-9', () => {
    const chunks = chunkDigitsToPegs('138-0013-8009', new Map());
    expect(chunks.map((c) => c.num)).toEqual(['13', '80', '01', '38', '00', '9']);
  });

  it('supports single-digit chunking when chunkSize is 1', () => {
    const chunks = chunkDigitsToPegs('04792', new Map(), 1);
    expect(chunks.map((c) => c.num)).toEqual(['0', '4', '7', '9', '2']);
  });

  it('provides exactly 100 decimal digits of Pi', () => {
    expect(PI_DIGITS_100).toHaveLength(100);
    expect(PI_DIGITS_100.startsWith('14159265358979323846')).toBe(true);
  });
});

import type { MergedPeg } from '../types/peg';

// First 100 decimal digits of Pi after "3."
export const PI_DIGITS_100 =
  '1415926535897932384626433832795028841971693993751058209749445923078164062862089986280348253421170679';

export interface DigitChunk {
  index: number;
  num: string; // 2-digit ("00"-"99") or trailing 1-digit ("0"-"9")
  peg?: MergedPeg;
}

/**
 * Splits an arbitrary digit string into 2-digit (or 1-digit) peg chunks.
 * In 2-digit mode, if the length is odd, the final single digit maps to the 0-9 unit peg.
 */
export function chunkDigitsToPegs(
  rawInput: string,
  pegMap: Map<string, MergedPeg>,
  chunkSize: 1 | 2 = 2
): DigitChunk[] {
  const digits = rawInput.replace(/\D/g, '');
  const chunks: DigitChunk[] = [];
  let i = 0;
  let idx = 0;

  while (i < digits.length) {
    const step = chunkSize === 1 ? 1 : i + 2 <= digits.length ? 2 : 1;
    const slice = digits.slice(i, i + step);
    chunks.push({
      index: idx,
      num: slice,
      peg: pegMap.get(slice),
    });
    i += slice.length;
    idx += 1;
  }

  return chunks;
}

export function generateRandomDigits(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String(Math.floor(Math.random() * 10));
  }
  return out;
}

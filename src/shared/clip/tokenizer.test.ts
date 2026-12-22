import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countPrompt, createTokenizer, stripEmphasis } from './tokenizer';

const tokenizer = createTokenizer(readFileSync('src/shared/clip/merges.txt', 'utf8'));

describe('CLIP tokenizer', () => {
  it.each([
    // Published results of the original CLIP tokenizer.
    ['a photo of a cat', [320, 1125, 539, 320, 2368]],
    ['hello world!', [3306, 1002, 256]],
    ['  Hello   WORLD! ', [3306, 1002, 256]],
    ['', []],
  ])('encodes %j', (text, ids) => {
    expect(tokenizer.encode(text)).toEqual(ids);
  });

  it('gives every byte of any script a token', () => {
    for (const text of ['café — 20–30', '日本語', '🎭', "it's 1girl"]) {
      const ids = tokenizer.encode(text);
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.every((id) => Number.isInteger(id) && id < 49406)).toBe(true);
    }
  });

  it('ignores weights but keeps escaped brackets', () => {
    expect(stripEmphasis('(masterpiece:1.3), [soft], ((a, b:1.2) c:.5), mira \\(oc\\), 3:4')).toBe(
      'masterpiece, soft, a, b c, mira (oc), 3:4',
    );
    expect(countPrompt(tokenizer, '(a photo of a cat:1.3)').tokens).toBe(5);
  });

  it('counts chunks of 75', () => {
    const words = (n: number) => 'cat '.repeat(n);
    expect([0, 1, 75, 76, 150, 151].map((n) => countPrompt(tokenizer, words(n)).chunks)).toEqual([1, 1, 1, 2, 2, 3]);
  });
});

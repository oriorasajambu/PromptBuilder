/** Tokens that fit in one pass of the CLIP text encoder, without its start and end marks. */
export const CHUNK_SIZE = 75;

const WORDS = /'s|'t|'re|'ve|'m|'ll|'d|\p{L}+|\p{N}|[^\s\p{L}\p{N}]+/giu;

/** CLIP writes every byte as a visible character. Printable ones stay, the rest move to 256 and up. */
function byteAlphabet() {
  const printable: number[] = [];
  for (const [from, to] of [[33, 126], [161, 172], [174, 255]] as const)
    for (let byte = from; byte <= to; byte += 1) printable.push(byte);
  const byByte = new Map(printable.map((byte) => [byte, String.fromCharCode(byte)]));
  const order = [...byByte.values()];
  for (let byte = 0, next = 256; byte < 256; byte += 1) {
    if (byByte.has(byte)) continue;
    const char = String.fromCharCode(next++);
    byByte.set(byte, char);
    order.push(char);
  }
  return { byByte, order };
}

export interface Tokenizer {
  encode(text: string): number[];
  count(text: string): number;
}

export function createTokenizer(mergesFile: string): Tokenizer {
  const { byByte, order } = byteAlphabet();
  const ranks = new Map<string, number>();
  const ids = new Map<string, number>();
  for (const char of order) ids.set(char, ids.size);
  for (const char of order) ids.set(`${char}</w>`, ids.size);
  for (const pair of mergesFile.trimEnd().split(/\r?\n/)) {
    ranks.set(pair, ranks.size);
    ids.set(pair.replace(' ', ''), ids.size);
  }
  const utf8 = new TextEncoder();
  const cache = new Map<string, number[]>();

  function encodeWord(word: string): number[] {
    const known = cache.get(word);
    if (known) return known;
    let parts = [...utf8.encode(word)].map((byte) => byByte.get(byte)!);
    parts[parts.length - 1] += '</w>';
    while (parts.length > 1) {
      let best = Infinity;
      let pair = '';
      for (let i = 0; i < parts.length - 1; i += 1) {
        const candidate = `${parts[i]} ${parts[i + 1]}`;
        const rank = ranks.get(candidate) ?? Infinity;
        if (rank < best) [best, pair] = [rank, candidate];
      }
      if (best === Infinity) break;
      const merged: string[] = [];
      for (let i = 0; i < parts.length; i += 1) {
        if (i < parts.length - 1 && `${parts[i]} ${parts[i + 1]}` === pair) {
          merged.push(pair.replace(' ', ''));
          i += 1;
        } else merged.push(parts[i]!);
      }
      parts = merged;
    }
    const result = parts.map((part) => ids.get(part)!);
    if (cache.size > 20_000) cache.clear();
    cache.set(word, result);
    return result;
  }

  const encode = (text: string) =>
    (text.replace(/\s+/g, ' ').trim().toLowerCase().match(WORDS) ?? []).flatMap(encodeWord);
  return { encode, count: (text) => encode(text).length };
}

/** Removes what Stable Diffusion tools read as emphasis: `(tag:1.2)` and `[tag]` become `tag`. Keeps `\(`. */
export const stripEmphasis = (prompt: string) =>
  prompt.replace(/\\([()[\]\\])|:\s*[+-]?\d*\.?\d+\s*(?=\))|[()[\]]/g, (_match, escaped: string | undefined) => escaped ?? '');

export interface TokenCount {
  tokens: number;
  chunks: number;
}

export function countPrompt(tokenizer: Tokenizer, prompt: string): TokenCount {
  const tokens = tokenizer.count(stripEmphasis(prompt));
  return { tokens, chunks: Math.max(1, Math.ceil(tokens / CHUNK_SIZE)) };
}

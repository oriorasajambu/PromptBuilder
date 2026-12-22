/** Splits a prompt on commas, but not inside brackets such as `(a, b:1.2)`. */
export function splitTags(prompt: string): string[] {
  const tags: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < prompt.length; i += 1) {
    const char = prompt[i]!;
    if (char === '\\') {
      current += char + (prompt[++i] ?? '');
      continue;
    }
    if ('([{'.includes(char)) depth += 1;
    else if (')]}'.includes(char)) depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      tags.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  tags.push(current);
  return tags.map((tag) => tag.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export const joinTags = (tags: string[]) => tags.join(', ');

/** `1girl`, `1boy`, `1male` or a labelled form such as `1male (engineer)`. */
export const isSubjectTag = (tag: string) => /^1(girl|boy|male|man|woman)\b/i.test(tag);

/** Drops brackets without a partner. One stray `(` would otherwise change the weight of everything after it. */
export function balanceBrackets(text: string): string {
  const partner: Record<string, string> = { ')': '(', ']': '[' };
  const drop = new Set<number>();
  const open: { char: string; index: number }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (char === '\\') i += 1;
    else if (char === '(' || char === '[') open.push({ char, index: i });
    else if (partner[char]) {
      if (open.at(-1)?.char === partner[char]) open.pop();
      else drop.add(i);
    }
  }
  for (const { index } of open) drop.add(index);
  return text.split('').filter((_, i) => !drop.has(i)).join('');
}

/** Tags written by a person: balanced, and without words that would break the prompt's structure. */
export const userTags = (text: string) =>
  splitTags(balanceBrackets(text.replace(/\bBREAK\b/g, ',').replace(/[\r\n]+/g, ','))).filter((tag) => !isSubjectTag(tag));

/** The same tag with another weight or letter case counts as a repeat. */
export const tagKey = (tag: string) =>
  tag
    .toLowerCase()
    .replace(/^\((.*?)(?::[\d.]+)?\)$/, '$1')
    .trim();

/**
 * Turns tags as Danbooru writes them, `tsunade_(naruto)`, into prompt form, `tsunade \(naruto\)`.
 * Without the backslashes the brackets would mean emphasis. Tags that are escaped or weighted stay as they are.
 */
export const danbooruTag = (text: string) =>
  splitTags(text)
    .map((tag) => (/^[^()\\:]+\([^()\\:]+\)$/.test(tag) ? tag.replace(/[()]/g, '\\$&') : tag).replace(/(?<=\w)_(?=[\w\\])/g, ' '))
    .join(', ');

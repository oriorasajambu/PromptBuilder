import { describe, expect, it } from 'vitest';
import { isSubjectTag, splitTags } from './tags';

describe('splitTags', () => {
  it('keeps weighted and bracketed tags whole', () => {
    expect(splitTags('(a, b:1.2), c,\n  d  e, [x: y, z] tail,')).toEqual(['(a, b:1.2)', 'c', 'd e', '[x: y, z] tail']);
  });
  it('survives an unmatched closing bracket', () => {
    expect(splitTags('a), b')).toEqual(['a)', 'b']);
  });
});

it('recognises subject tags', () => {
  expect(['1girl', '1male', '1male (as high priest)', '1girl/1boy'].every(isSubjectTag)).toBe(true);
  expect(['1girlish', '1930s atmosphere'].some(isSubjectTag)).toBe(false);
});

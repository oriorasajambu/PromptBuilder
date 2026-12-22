import { readFileSync } from 'node:fs';
import { seedSchema } from '../../src/shared/content';
import { Catalog } from '../../src/shared/selection';

export const seed = seedSchema.parse(JSON.parse(readFileSync('content/seed.json', 'utf8')));
export const catalog = new Catalog(seed.blocks, seed.groups);
export const slugOf = (code: string) => seed.blocks.find((b) => b.code === code)!.slug;

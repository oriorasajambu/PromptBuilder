/**
 * Turns the `characters` repository into content/seed.json and the images in public/images/backgrounds.
 * Usage: npm run content:import -- [path to characters]   (default: ../characters)
 */
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { type SeedImage, seedSchema } from '../src/shared/content';
import { parseCheatsheet } from './cheatsheet';

const source = path.resolve(process.argv[2] ?? '../characters');
const imageSource = path.join(source, 'Background');
const imageTarget = path.resolve('public/images/backgrounds');
const OUTPUT_WIDTH = 640;

/**
 * The originals show characters, so only a strip of scenery at one side is used.
 * Every strip was checked by eye. `width` is in thousandths of the image width.
 */
const cropsSchema = z.record(
  z.string(),
  z.object({ side: z.enum(['left', 'right']), width: z.number().int().min(80).max(275).default(275) }),
);
const TOP = 62;
const RATIO = 1.25;

const idOf = (file: string) =>
  /^BACKGROUND_(\d{4}-\d{2}-\d{2}-\d{6})__0\.webp$/.exec(file)?.[1] ??
  (() => {
    throw new Error(`Unexpected image name: ${file}`);
  })();

if (!existsSync(imageSource)) throw new Error(`No characters repository at ${source}`);
const parsed = parseCheatsheet(await readFile(path.join(source, 'Stable Diffusion Prompt Cheatsheet.md'), 'utf8'));
const crops = cropsSchema.parse(JSON.parse(await readFile('content/image-crops.json', 'utf8')));

const files = (await readdir(imageSource)).filter((f) => f.endsWith('.webp')).sort();
const missing = [...parsed.imageBlocks.keys()].filter((f) => !files.includes(f));
if (missing.length) throw new Error(`Images named in the cheat sheet do not exist: ${missing.join(', ')}`);
const unchecked = files.map(idOf).filter((id) => !crops[id]);
if (unchecked.length)
  throw new Error(`Add a character-free crop to content/image-crops.json for: ${unchecked.join(', ')}`);

async function convert(file: string): Promise<SeedImage> {
  const id = idOf(file);
  const crop = crops[id]!;
  const input = sharp(path.join(imageSource, file));
  const meta = await input.metadata();
  const unit = meta.width / 1000;
  const width = Math.round(crop.width * unit);
  const output = await input
    .extract({
      left: crop.side === 'left' ? 0 : meta.width - width,
      top: Math.round(TOP * unit),
      width,
      height: Math.round(width * RATIO),
    })
    .resize({ width: OUTPUT_WIDTH, withoutEnlargement: true })
    .webp({ quality: 76 })
    .toFile(path.join(imageTarget, `${id}.webp`));
  return { id, width: output.width, height: output.height, block: parsed.imageBlocks.get(file) ?? null };
}

await rm(imageTarget, { recursive: true, force: true });
await mkdir(imageTarget, { recursive: true });
const images: SeedImage[] = [];
const BATCH = 6;
for (let i = 0; i < files.length; i += BATCH) images.push(...(await Promise.all(files.slice(i, i + BATCH).map(convert))));

const seed = seedSchema.parse({ groups: parsed.groups, blocks: parsed.blocks, images });
await writeFile('content/seed.json', `${JSON.stringify(seed, null, 1)}\n`);
console.log(
  `${seed.blocks.length} blocks, ${seed.groups.length} groups, ${images.length} images (${images.filter((i) => !i.block).length} unassigned)`,
);

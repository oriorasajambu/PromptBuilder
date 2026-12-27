import { assemblePrompt, type CharacterTraits, type Parts } from './assemble';
import { danbooruTag } from './tags';

export class PromptGeneratorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromptGeneratorError';
  }
}

export interface GeneratorOptions {
  /** Raw UTF-8 text of characters list (one per line, `#` comments allowed). */
  charactersText: string;
  /** Parsed template map (name -> single-line prompt string). Optional when `templatesJson` is provided. */
  templates?: Record<string, string>;
  /** Raw UTF-8 JSON text of `templates.json` (used when `templates` is not provided). */
  templatesJson?: string;
  /** Template names to generate; empty array selects all templates unless `requireExplicitSelection` is true. */
  selectedTemplates?: readonly string[];
  /** When true, an empty `selectedTemplates` array throws `"No templates were selected."` instead of selecting all. */
  requireExplicitSelection?: boolean;
  /** Raw UTF-8 text of colors list (only required if selected templates use `{{color}}`). */
  colorsText?: string;
  /** Parsed clothing slots (only slots referenced by selected templates are required). */
  clothes?: Record<string, readonly string[]>;
  /** Raw UTF-8 JSON text of `clothes.json` (parsed only if selected templates reference `{{clothes.*}}` and `clothes` is not provided). */
  clothesJson?: string;
  /** Validates inputs and leaves random placeholders (`{{color}}`, `{{clothes.*}}`) unresolved. */
  dryRun?: boolean;
  /** Optional signed 64-bit integer seed string or bigint (e.g. `"42"` or `"-10"`). */
  seed?: string | bigint | null;
  /** Source labels used in error messages. */
  sources?: {
    characters?: string;
    templates?: string;
    colors?: string;
    clothes?: string;
  };
}

export interface PlannedOutput {
  templateName: string;
  fileName: string;
  prompts: string[];
}

export interface GenerationPlan {
  characterCount: number;
  outputs: PlannedOutput[];
  totalPrompts: number;
  warnings: string[];
}

export interface RequiredVariables {
  /** All non-character placeholder names found in the selected templates. */
  tokens: string[];
  usesColor: boolean;
  clothesSlots: string[];
}

export interface TemplateSummary {
  name: string;
  prompt: string;
  fileName: string;
  usesColor: boolean;
  clothesSlots: string[];
  clothesTokens: string[];
  error: string | null;
}

const CHARACTER_KEY = 'character';
const COLOR_KEY = 'color';
const PLACEHOLDER_REGEX = /\{\{([^{}]*)}}/g;
const SLOT_NAME_REGEX = /^[A-Za-z0-9_-]+$/;
const CLOTHES_PLACEHOLDER_REGEX = /^clothes\.([A-Za-z0-9_-]+)(?:\.(random))?$/;
const SEED_REGEX = /^[+-]?\d+$/;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

interface ClothesTag {
  slot: string;
  freshRandom: boolean;
}

function parseClothesTag(placeholder: string): ClothesTag | null {
  const match = CLOTHES_PLACEHOLDER_REGEX.exec(placeholder);
  if (!match) return null;
  return { slot: match[1]!, freshRandom: match[2] === 'random' };
}

export function isValidSlotName(slot: string): boolean {
  return SLOT_NAME_REGEX.test(slot);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Decodes raw bytes as strict UTF-8 and strips a leading BOM if present. */
export function decodeUtf8Strict(bytes: Uint8Array, source = 'input'): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    throw new PromptGeneratorError(`Input '${source}' is not valid UTF-8.`);
  }
}

/** Parses a signed 64-bit integer seed string (matching JVM `Long` semantics). */
export function parseSeed(raw: string | bigint | null | undefined): bigint | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'bigint') {
    if (raw < INT64_MIN || raw > INT64_MAX) {
      throw new PromptGeneratorError(`Invalid seed '${raw.toString()}': expected a signed 64-bit integer.`);
    }
    return raw;
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!SEED_REGEX.test(trimmed)) {
    throw new PromptGeneratorError(`Invalid seed '${trimmed}': expected a signed 64-bit integer.`);
  }
  const value = BigInt(trimmed);
  if (value < INT64_MIN || value > INT64_MAX) {
    throw new PromptGeneratorError(`Invalid seed '${trimmed}': expected a signed 64-bit integer.`);
  }
  return value;
}

interface RandomSource {
  nextInt(bound: number): number;
}

const LCG_MULTIPLIER = 0x5deece66dn;
const LCG_ADDEND = 0xbn;
const LCG_MASK = (1n << 48n) - 1n;

/**
 * Matches `java.util.Random` (48-bit LCG) so a signed 64-bit seed produces
 * the exact same sequence as the Kotlin CLI.
 */
export class JavaRandom implements RandomSource {
  private state: bigint;

  constructor(seed: bigint) {
    this.state = (seed ^ LCG_MULTIPLIER) & LCG_MASK;
  }

  private next(bits: number): number {
    this.state = (this.state * LCG_MULTIPLIER + LCG_ADDEND) & LCG_MASK;
    return Number(this.state >> BigInt(48 - bits));
  }

  nextInt(bound: number): number {
    if (!Number.isInteger(bound) || bound <= 0) {
      throw new RangeError(`bound must be positive: ${bound}`);
    }
    if ((bound & -bound) === bound) {
      return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    }
    let bits: number;
    let val: number;
    do {
      bits = this.next(31);
      val = bits % bound;
    } while (((bits - val + (bound - 1)) | 0) < 0);
    return val;
  }
}

function unseededRandom(): RandomSource {
  return {
    nextInt(bound: number) {
      if (typeof globalThis.crypto?.getRandomValues === 'function') {
        const limit = Math.floor(0x1_0000_0000 / bound) * bound;
        const buf = new Uint32Array(1);
        let value: number;
        do {
          globalThis.crypto.getRandomValues(buf);
          value = buf[0]!;
        } while (value >= limit);
        return value % bound;
      }
      return Math.floor(Math.random() * bound);
    },
  };
}

/** Parses newline-delimited items (characters or colors), stripping BOM, trimming, and skipping blank/`#` lines. */
export function parseLineList(
  text: string,
  options: {
    emptyMessage: string;
    duplicateWarning: (value: string) => string;
  },
): { values: string[]; warnings: string[] } {
  const cleaned = text.replace(/^\uFEFF/, '');
  const values = cleaned
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  if (values.length === 0) {
    throw new PromptGeneratorError(options.emptyMessage);
  }

  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const warnings: string[] = [];
  for (const [value, count] of counts) {
    if (count > 1) warnings.push(options.duplicateWarning(value));
  }
  return { values, warnings };
}

export function parseCharactersText(text: string, source = 'characters.txt'): { characters: string[]; warnings: string[] } {
  const { values, warnings } = parseLineList(text, {
    emptyMessage: `No characters found in '${source}'.`,
    duplicateWarning: (name) => `Duplicate character '${name}' will produce duplicate prompts.`,
  });
  return { characters: values, warnings };
}

export function parseColorsText(text: string, source = 'colors.txt'): { colors: string[]; warnings: string[] } {
  const { values, warnings } = parseLineList(text, {
    emptyMessage: `No colors found in '${source}'.`,
    duplicateWarning: (color) => `Duplicate color '${color}' is retained and can weight random selection.`,
  });
  return { colors: values, warnings };
}

/** Parses `templates.json` (`{ "templates": { "<name>": { "prompt": "..." } } }`), ignoring unknown keys. */
export function parseTemplatesJson(text: string, source = 'templates.json'): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new PromptGeneratorError(`Invalid templates JSON in '${source}': ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.templates)) {
    throw new PromptGeneratorError(`Invalid templates JSON in '${source}': expected a 'templates' object.`);
  }
  const templates: Record<string, string> = {};
  for (const [name, definition] of Object.entries(parsed.templates)) {
    if (!isPlainObject(definition) || typeof definition.prompt !== 'string') {
      throw new PromptGeneratorError(`Invalid templates JSON in '${source}': template '${name}' must have a string 'prompt'.`);
    }
    templates[name] = definition.prompt;
  }
  return templates;
}

/** Parses `clothes.json` (`{ "clothes": { "<slot>": ["..."] } }`), ignoring unknown keys. */
export function parseClothesJson(
  text: string,
  source = 'clothes.json',
): { clothes: Record<string, string[]>; warnings: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new PromptGeneratorError(`Invalid clothes JSON in '${source}': ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.clothes)) {
    throw new PromptGeneratorError(`Invalid clothes JSON in '${source}': expected a 'clothes' object.`);
  }
  const clothes: Record<string, string[]> = {};
  const warnings: string[] = [];
  for (const [slot, value] of Object.entries(parsed.clothes)) {
    if (!SLOT_NAME_REGEX.test(slot)) {
      throw new PromptGeneratorError(`Invalid clothing slot name '${slot}' in '${source}'; use only letters, digits, '_' or '-'.`);
    }
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new PromptGeneratorError(`Invalid clothes JSON in '${source}': slot '${slot}' must be an array of strings.`);
    }
    const items = value as string[];
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
    for (const [item, count] of counts) {
      if (count > 1) {
        warnings.push(`Duplicate value '${item}' in clothing slot '${slot}' is retained and can weight random selection.`);
      }
    }
    clothes[slot] = [...items];
  }
  return { clothes, warnings };
}

export function formatTemplatesJson(templates: Record<string, string>): string {
  const entries = Object.fromEntries(Object.entries(templates).map(([name, prompt]) => [name, { prompt }]));
  return JSON.stringify({ templates: entries }, null, 2);
}

export function formatClothesJson(clothes: Record<string, readonly string[]>): string {
  return JSON.stringify({ clothes }, null, 2);
}

/** Validates a template definition and returns all placeholder keys in appearance order. */
export function validateTemplate(name: string, template: string): string[] {
  if (!name.trim()) {
    throw new PromptGeneratorError('Template names must not be blank.');
  }
  if (!template.trim()) {
    throw new PromptGeneratorError(`Template '${name}' must not be blank.`);
  }
  if (template.includes('\n') || template.includes('\r')) {
    throw new PromptGeneratorError(`Template '${name}' must be a single line.`);
  }
  const placeholders: string[] = [];
  const withoutPlaceholders = template.replace(PLACEHOLDER_REGEX, (_match, inner: string) => {
    placeholders.push(inner);
    return '';
  });
  if (withoutPlaceholders.includes('{{') || withoutPlaceholders.includes('}}')) {
    throw new PromptGeneratorError(`Template '${name}' contains a malformed placeholder.`);
  }
  const characterCount = placeholders.filter((token) => token === CHARACTER_KEY).length;
  if (characterCount !== 1) {
    throw new PromptGeneratorError(`Template '${name}' must contain exactly one {{character}} token.`);
  }
  for (const placeholder of placeholders) {
    if (placeholder !== CHARACTER_KEY && placeholder !== COLOR_KEY && parseClothesTag(placeholder) === null) {
      throw new PromptGeneratorError(`Template '${name}' contains unknown placeholder {{${placeholder}}}.`);
    }
  }
  return placeholders;
}

function selectTemplates(
  templates: Record<string, string>,
  selectedNames: readonly string[],
  requireExplicitSelection = false,
): [name: string, prompt: string][] {
  const allEntries = Object.entries(templates);
  if (allEntries.length === 0) {
    throw new PromptGeneratorError('No templates are defined.');
  }
  if (selectedNames.length === 0) {
    if (requireExplicitSelection) {
      throw new PromptGeneratorError('No templates were selected.');
    }
    return allEntries;
  }

  const uniqueSelected = [...new Set(selectedNames)];
  const unknown = uniqueSelected.filter((name) => !Object.hasOwn(templates, name));
  if (unknown.length > 0) {
    throw new PromptGeneratorError(`Unknown template(s): ${unknown.join(', ')}.`);
  }
  return uniqueSelected.map((name) => [name, templates[name]!]);
}

/** Reports variables required by the selected templates (or all templates if none are specified). */
export function requiredVariables(
  templates: Record<string, string>,
  selectedTemplates: readonly string[] = [],
  requireExplicitSelection = false,
): RequiredVariables {
  const selected = selectTemplates(templates, selectedTemplates, requireExplicitSelection);
  const tokens = new Set<string>();
  const clothesSlots = new Set<string>();
  let usesColor = false;
  for (const [name, prompt] of selected) {
    for (const token of validateTemplate(name, prompt)) {
      if (token === CHARACTER_KEY) continue;
      tokens.add(token);
      if (token === COLOR_KEY) usesColor = true;
      const clothesTag = parseClothesTag(token);
      if (clothesTag) clothesSlots.add(clothesTag.slot);
    }
  }
  return {
    tokens: [...tokens],
    usesColor,
    clothesSlots: [...clothesSlots],
  };
}

/** Summarizes every template for display in the UI without throwing on invalid templates. */
export function summarizeTemplates(templates: Record<string, string>): TemplateSummary[] {
  const byLowerFile = new Map<string, string[]>();
  const entries = Object.entries(templates);
  for (const [name] of entries) {
    const fileName = `${sanitizeFileName(name)}.txt`.toLowerCase();
    const list = byLowerFile.get(fileName) ?? [];
    list.push(name);
    byLowerFile.set(fileName, list);
  }

  return entries.map(([name, prompt]) => {
    const fileName = `${sanitizeFileName(name)}.txt`;
    const colliding = byLowerFile.get(fileName.toLowerCase()) ?? [];
    try {
      const placeholders = validateTemplate(name, prompt);
      const usesColor = placeholders.includes(COLOR_KEY);
      const slots = new Set<string>();
      const tokens = new Set<string>();
      for (const token of placeholders) {
        const tag = parseClothesTag(token);
        if (tag) {
          slots.add(tag.slot);
          tokens.add(token);
        }
      }
      const collisionError =
        colliding.length > 1
          ? `Template names produce a case-insensitive filename collision: ${colliding.join(', ')}.`
          : null;
      return {
        name,
        prompt,
        fileName,
        usesColor,
        clothesSlots: [...slots],
        clothesTokens: [...tokens],
        error: collisionError,
      };
    } catch (error) {
      return {
        name,
        prompt,
        fileName,
        usesColor: false,
        clothesSlots: [],
        clothesTokens: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

/** Sanitizes a template name into a portable filename stem (matching the Kotlin CLI). */
export function sanitizeFileName(name: StringOrString): string {
  let sanitized = String(name).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[. _]+|[. _]+$/g, '');
  if (!sanitized) sanitized = 'template';
  const stem = sanitized.split('.')[0]!.toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(stem)) {
    sanitized = `_${sanitized}`;
  }
  return sanitized;
}
type StringOrString = string;

/**
 * Converts a PromptBuilder prompt (auto-assembled or custom text) into a single-line
 * Generator template containing `{{character}}`.
 */
export function promptToTemplate(input: {
  mode: 'auto' | 'custom';
  customText: string | null;
  positivePrompt?: string | null;
  character: CharacterTraits;
  parts?: Parts;
  extraTags?: string;
}): string {
  const flattenSingleLine = (raw: string) =>
    raw
      .replace(/\s*,\s*\bBREAK\b\s*/g, ', ')
      .replace(/\s*\bBREAK\b\s*/g, ', ')
      .replace(/[\r\n]+/g, ', ')
      .replace(/\s+,/g, ',')
      .replace(/,\s*,+/g, ', ')
      .replace(/^,\s*|\s*,\s*$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

  if (input.mode === 'auto' && input.parts) {
    const assembled = assemblePrompt({
      character: {
        name: '{{character}}',
        tag: '',
        gender: input.character.gender,
        hair: '',
        eyes: '',
        extraTags: '',
      },
      parts: input.parts,
      extraTags: input.extraTags ?? '',
    });
    return flattenSingleLine(assembled.text);
  }

  const rawText = input.customText ?? input.positivePrompt ?? '';
  const singleLine = flattenSingleLine(rawText);
  if (!singleLine) return '{{character}}';
  if (singleLine.includes('{{character}}')) return singleLine;

  const tagCandidate = input.character.tag.trim() ? danbooruTag(input.character.tag) : '';
  const nameCandidate = input.character.name.trim();
  for (const candidate of [tagCandidate, nameCandidate]) {
    if (candidate && singleLine.includes(candidate)) {
      return singleLine.replace(candidate, () => '{{character}}');
    }
  }

  const subjectMatch = /\b1(?:girl|boy|male|man|woman)\b/i.exec(singleLine);
  if (subjectMatch) {
    const end = subjectMatch.index + subjectMatch[0].length;
    return `${singleLine.slice(0, end)}, {{character}}${singleLine.slice(end)}`;
  }

  return `${singleLine}, {{character}}`;
}

function renderPrompt(
  template: string,
  character: string,
  placeholders: readonly string[],
  colors: readonly string[],
  clothes: Record<string, readonly string[]>,
  random: RandomSource,
  dryRun: boolean,
): string {
  let colorChoice: string | undefined;
  const clothingChoices = new Map<string, string>();
  let placeholderIndex = 0;

  return template.replace(PLACEHOLDER_REGEX, (match) => {
    const placeholder = placeholders[placeholderIndex++]!;
    if (placeholder === CHARACTER_KEY) return character;
    if (dryRun) return match;
    if (placeholder === COLOR_KEY) {
      if (colorChoice === undefined) {
        colorChoice = colors[random.nextInt(colors.length)]!;
      }
      return colorChoice;
    }
    const tag = parseClothesTag(placeholder);
    if (tag) {
      const values = clothes[tag.slot]!;
      if (tag.freshRandom) {
        return values[random.nextInt(values.length)]!;
      }
      let choice = clothingChoices.get(tag.slot);
      if (choice === undefined) {
        choice = values[random.nextInt(values.length)]!;
        clothingChoices.set(tag.slot, choice);
      }
      return choice;
    }
    return match;
  });
}

/** Generates prompts for all selected templates and characters in memory. */
export function generatePrompts(options: GeneratorOptions): GenerationPlan {
  const characterSource = options.sources?.characters ?? 'characters.txt';
  const templateSource = options.sources?.templates ?? 'templates.json';
  const colorSource = options.sources?.colors ?? 'colors.txt';
  const clothesSource = options.sources?.clothes ?? 'clothes.json';

  const { characters, warnings: characterWarnings } = parseCharactersText(options.charactersText, characterSource);
  const templates =
    options.templates ??
    (options.templatesJson !== undefined
      ? parseTemplatesJson(options.templatesJson, templateSource)
      : (() => {
          throw new PromptGeneratorError('No templates are defined.');
        })());

  const selected = selectTemplates(templates, options.selectedTemplates ?? [], options.requireExplicitSelection ?? false);
  if (selected.length === 0) {
    throw new PromptGeneratorError('No templates were selected.');
  }

  const parsedTemplates = selected.map(([name, prompt]) => ({
    name,
    prompt,
    placeholders: validateTemplate(name, prompt),
  }));

  const warnings: string[] = [...characterWarnings];

  const colorTemplates = parsedTemplates.filter((t) => t.placeholders.includes(COLOR_KEY));
  const clothesTemplates = parsedTemplates
    .map((t) => {
      const slots = [
        ...new Set(
          t.placeholders.flatMap((token) => {
            const tag = parseClothesTag(token);
            return tag ? [tag.slot] : [];
          }),
        ),
      ];
      return slots.length > 0 ? { name: t.name, slots } : null;
    })
    .filter((entry): entry is { name: string; slots: string[] } => entry !== null);

  let colors: string[] = [];
  if (colorTemplates.length > 0) {
    try {
      const parsed = parseColorsText(options.colorsText ?? '', colorSource);
      colors = parsed.colors;
      warnings.push(...parsed.warnings);
    } catch (error) {
      const names = colorTemplates.map((t) => `'${t.name}'`).join(', ');
      throw new PromptGeneratorError(
        `Template(s) ${names} require {{color}}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let clothes: Record<string, readonly string[]> = {};
  if (clothesTemplates.length > 0) {
    const referencedSlots = [...new Set(clothesTemplates.flatMap((t) => t.slots))];
    const wrapClothesError = (error: unknown): never => {
      const names = clothesTemplates.map((t) => `'${t.name}'`).join(', ');
      const slotTokens = referencedSlots.map((slot) => `{{clothes.${slot}}}`).join(', ');
      throw new PromptGeneratorError(
        `Template(s) ${names} require ${slotTokens}: ${error instanceof Error ? error.message : String(error)}`,
      );
    };

    if (options.clothes !== undefined) {
      clothes = options.clothes;
      for (const [slot, values] of Object.entries(clothes)) {
        if (!SLOT_NAME_REGEX.test(slot)) {
          wrapClothesError(
            new PromptGeneratorError(`Invalid clothing slot name '${slot}' in '${clothesSource}'; use only letters, digits, '_' or '-'.`),
          );
        }
        const counts = new Map<string, number>();
        for (const value of values) {
          counts.set(value, (counts.get(value) ?? 0) + 1);
        }
        for (const [value, count] of counts) {
          if (count > 1) {
            warnings.push(`Duplicate value '${value}' in clothing slot '${slot}' is retained and can weight random selection.`);
          }
        }
      }
    } else if (options.clothesJson !== undefined) {
      try {
        const parsed = parseClothesJson(options.clothesJson, clothesSource);
        clothes = parsed.clothes;
        warnings.push(...parsed.warnings);
      } catch (error) {
        wrapClothesError(error);
      }
    } else {
      wrapClothesError(new PromptGeneratorError(`No clothes data provided in '${clothesSource}'.`));
    }

    for (const { name, slots } of clothesTemplates) {
      for (const slot of slots) {
        const values = Object.hasOwn(clothes, slot) ? clothes[slot] : undefined;
        if (!values) {
          throw new PromptGeneratorError(`Template '${name}' references missing clothing slot '${slot}'.`);
        }
        if (values.length === 0 || values.some((value) => value.trim().length === 0)) {
          throw new PromptGeneratorError(
            `Template '${name}' references clothing slot '${slot}', which must contain only non-blank values.`,
          );
        }
      }
    }
  }

  const parsedSeed = parseSeed(options.seed);
  const random = parsedSeed !== null ? new JavaRandom(parsedSeed) : unseededRandom();
  const dryRun = options.dryRun ?? false;

  const outputs: PlannedOutput[] = parsedTemplates.map(({ name, prompt, placeholders }) => ({
    templateName: name,
    fileName: `${sanitizeFileName(name)}.txt`,
    prompts: characters.map((character) => renderPrompt(prompt, character, placeholders, colors, clothes, random, dryRun)),
  }));

  const byLowerName = new Map<string, string[]>();
  for (const output of outputs) {
    const key = output.fileName.toLowerCase();
    const list = byLowerName.get(key) ?? [];
    list.push(output.templateName);
    byLowerName.set(key, list);
  }
  for (const names of byLowerName.values()) {
    if (names.length > 1) {
      throw new PromptGeneratorError(`Template names produce a case-insensitive filename collision: ${names.join(', ')}.`);
    }
  }

  return {
    characterCount: characters.length,
    outputs,
    totalPrompts: characters.length * outputs.length,
    warnings,
  };
}

/** Formats one output file's prompt lines as UTF-8 text without a BOM. */
export const formatOutputText = (output: PlannedOutput): string => output.prompts.join('\n');

// --- Minimal zero-dependency ZIP writer (STORE, UTF-8 filenames) ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[i] = crc >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Builds a standards-compliant uncompressed ZIP archive with UTF-8 filenames and contents. */
export function buildZip(files: readonly { name: string; content: string }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true); // Local file header signature
    localView.setUint16(4, 20, true); // Version needed to extract
    localView.setUint16(6, 0x0800, true); // UTF-8 filename flag
    localView.setUint16(8, 0, true); // Compression: STORE
    localView.setUint16(10, 0, true); // Mod time
    localView.setUint16(12, 0x21, true); // Mod date (1980-01-01)
    localView.setUint32(14, crc, true);
    localView.setUint32(18, dataBytes.length, true);
    localView.setUint32(22, dataBytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true); // Extra length
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true); // Central directory header signature
    centralView.setUint16(4, 20, true); // Version made by
    centralView.setUint16(6, 20, true); // Version needed
    centralView.setUint16(8, 0x0800, true); // UTF-8 filename flag
    centralView.setUint16(10, 0, true); // Compression: STORE
    centralView.setUint16(12, 0, true); // Mod time
    centralView.setUint16(14, 0x21, true); // Mod date
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, dataBytes.length, true);
    centralView.setUint32(24, dataBytes.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint16(30, 0, true); // Extra length
    centralView.setUint16(32, 0, true); // Comment length
    centralView.setUint16(34, 0, true); // Disk number
    centralView.setUint16(36, 0, true); // Internal attrs
    centralView.setUint32(38, 0, true); // External attrs
    centralView.setUint32(42, offset, true); // Local header offset
    central.set(nameBytes, 46);

    localParts.push(local, dataBytes);
    centralParts.push(central);
    offset += local.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true); // End of central directory signature
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);

  const total = offset + centralSize + end.length;
  const result = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, end]) {
    result.set(part, pos);
    pos += part.length;
  }
  return result;
}

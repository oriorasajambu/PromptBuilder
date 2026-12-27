import { describe, expect, it } from 'vitest';
import {
  buildZip,
  decodeUtf8Strict,
  formatOutputText,
  generatePrompts,
  JavaRandom,
  parseClothesJson,
  parseSeed,
  parseTemplatesJson,
  PromptGeneratorError,
  promptToTemplate,
  requiredVariables,
  sanitizeFileName,
  summarizeTemplates,
} from './generator';

describe('generatePrompts', () => {
  it('generates one line per cleaned character and supports selected templates', () => {
    const templates = parseTemplatesJson(
      JSON.stringify({
        metadata: 'ignored',
        templates: {
          basic: { prompt: 'A portrait of {{character}}', notes: 'ignored' },
          other: { prompt: 'A pose: {{character}}' },
        },
      }),
    );

    const plan = generatePrompts({
      charactersText: '\uFEFF # comment\n Alice \r\n\rBob\n',
      templates,
      selectedTemplates: ['other', 'other'],
    });

    expect(plan.totalPrompts).toBe(2);
    expect(plan.outputs).toEqual([
      { templateName: 'other', fileName: 'other.txt', prompts: ['A pose: Alice', 'A pose: Bob'] },
    ]);
    expect(formatOutputText(plan.outputs[0]!)).toBe('A pose: Alice\nA pose: Bob');
  });

  it('dry run validates and reports planned files without selecting random values', () => {
    const plan = generatePrompts({
      charactersText: 'Alice\nBob\n',
      templates: {
        default: '{{character}}',
        colorful: '{{character}} {{color}}',
      },
      colorsText: 'red\nblue\n',
      dryRun: true,
      seed: '1',
    });

    expect(plan.totalPrompts).toBe(4);
    expect(plan.outputs.map((o) => o.fileName)).toEqual(['default.txt', 'colorful.txt']);
    expect(plan.outputs[1]!.prompts).toEqual(['Alice {{color}}', 'Bob {{color}}']);
  });

  it('rejects invalid template before returning any output', () => {
    expect(() =>
      generatePrompts({
        charactersText: 'Alice\nBob\n',
        templates: {
          first: '{{character}}',
          second: 'invalid',
        },
      }),
    ).toThrow(PromptGeneratorError);
  });

  it('rejects empty selection when requireExplicitSelection is enabled', () => {
    expect(() =>
      generatePrompts({
        charactersText: 'Alice\n',
        templates: { basic: '{{character}}' },
        selectedTemplates: [],
        requireExplicitSelection: true,
      }),
    ).toThrow('No templates were selected.');
  });

  it('rejects case-insensitive filename collisions', () => {
    expect(() =>
      generatePrompts({
        charactersText: 'Alice\n',
        templates: {
          Portrait: '{{character}}',
          portrait: '{{character}}',
        },
      }),
    ).toThrow(/collision/i);

    const summaries = summarizeTemplates({ Portrait: '{{character}}', portrait: '{{character}}' });
    expect(summaries.every((s) => s.error?.includes('collision'))).toBe(true);
  });

  it('sanitizes template names and prefixes Windows reserved names', () => {
    expect(sanitizeFileName('CON')).toBe('_CON');
    expect(sanitizeFileName('com1.txt')).toBe('_com1.txt');
    expect(sanitizeFileName('my / cool: template!')).toBe('my_cool_template');
    expect(sanitizeFileName('...___...')).toBe('template');
  });

  it('matches java.util.Random bit-for-bit across positive and negative 64-bit seeds', () => {
    const r1 = new JavaRandom(42n);
    const r2 = new JavaRandom(-9223372036854775808n);
    const drawn = [2, 3, 5, 15].map(
      (bound) => `${bound}:${r1.nextInt(bound)},${r1.nextInt(bound)},${r1.nextInt(bound)}|${r2.nextInt(bound)},${r2.nextInt(bound)}`,
    );
    expect(drawn).toEqual(['2:1,0,1|1,1', '3:2,0,1|1,2', '5:0,3,4|0,3', '15:8,2,2|11,6']);
  });

  it('seeded variables are repeatable and repeated tokens reuse the line choice', () => {
    const options = {
      charactersText: 'Alice\nBob\n',
      templates: {
        variables: '{{color}}/{{color}} {{clothes.top}}/{{clothes.top}} {{clothes.bottom}} {{character}}',
      },
      colorsText: 'red\nblue\n',
      clothes: {
        top: ['shirt', 'jacket'],
        bottom: ['skirt', 'pants'],
      },
      seed: '987654321',
    };

    const first = generatePrompts(options).outputs[0]!.prompts;
    const second = generatePrompts(options).outputs[0]!.prompts;

    expect(first).toEqual(second);
    for (const prompt of first) {
      const parts = prompt.split(' ');
      const [c1, c2] = parts[0]!.split('/');
      const [t1, t2] = parts[1]!.split('/');
      expect(['red', 'blue']).toContain(c1);
      expect(c1).toBe(c2);
      expect(['shirt', 'jacket']).toContain(t1);
      expect(t1).toBe(t2);
      expect(['skirt', 'pants']).toContain(parts[2]);
      expect(prompt.endsWith('Alice') || prompt.endsWith('Bob')).toBe(true);
    }
  });

  it('supports {{clothes.SLOT.random}} drawing fresh choices within one line', () => {
    const plan = generatePrompts({
      charactersText: Array.from({ length: 12 }, (_, i) => `C${i}`).join('\n'),
      templates: {
        combo: '{{character}}: {{clothes.item.random}}|{{clothes.item.random}}',
      },
      clothes: {
        item: ['a', 'b', 'c', 'd'],
      },
      seed: '42',
    });

    const pairs = plan.outputs[0]!.prompts.map((line) => line.split(': ')[1]!.split('|'));
    expect(pairs.some(([first, second]) => first !== second)).toBe(true);

    const summary = summarizeTemplates({ combo: '{{character}}: {{clothes.item.random}}' })[0]!;
    expect(summary.clothesSlots).toEqual(['item']);
    expect(summary.clothesTokens).toEqual(['clothes.item.random']);
  });

  it('only selected templates require variable files and slots', () => {
    const templates = {
      basic: '{{character}}',
      unused: '{{color}} {{clothes.missing}} {{character}}',
    };
    const vars = requiredVariables(templates, ['basic']);
    expect(vars).toEqual({ tokens: [], usesColor: false, clothesSlots: [] });

    const plan = generatePrompts({
      charactersText: 'Alice\nBob\n',
      templates,
      selectedTemplates: ['basic'],
      colorsText: '',
      clothesJson: 'not valid json',
    });
    expect(plan.outputs[0]!.prompts).toEqual(['Alice', 'Bob']);
  });

  it('wraps clothesJson and colorsText errors with the referencing template names', () => {
    expect(() =>
      generatePrompts({
        charactersText: 'Alice\n',
        templatesJson: JSON.stringify({ templates: { fashion: { prompt: '{{character}} {{clothes.top}}' } } }),
        clothesJson: '{broken',
      }),
    ).toThrow(/Template\(s\) 'fashion' require \{\{clothes\.top\}\}: Invalid clothes JSON/);

    expect(() =>
      generatePrompts({
        charactersText: 'Alice\n',
        templates: { colorful: '{{character}} {{color}}' },
        colorsText: '# only comments\n',
      }),
    ).toThrow(/Template\(s\) 'colorful' require \{\{color\}\}: No colors found/);
  });

  it('missing clothing slot errors identify template and slot', () => {
    expect(() =>
      generatePrompts({
        charactersText: 'Alice\n',
        templates: { fashion: '{{character}} {{clothes.formal}}' },
        clothes: { casual: ['shirt'] },
      }),
    ).toThrow(/fashion.*formal/);
  });

  it('rejects empty and blank clothing values in referenced slots', () => {
    for (const values of [[], ['shirt', '  ']]) {
      expect(() =>
        generatePrompts({
          charactersText: 'Alice\n',
          templates: { fashion: '{{character}} {{clothes.top}}' },
          clothes: { top: values },
        }),
      ).toThrow(/fashion.*top/);
    }
  });

  it('rejects unknown and malformed placeholders', () => {
    for (const placeholder of ['{{unknown}}', '{{clothes.bad.slot}}', '{{color', 'color}}', '{{character}}']) {
      expect(() =>
        generatePrompts({
          charactersText: 'Alice\n',
          templates: { bad: `{{character}} ${placeholder}` },
        }),
      ).toThrow(/bad/);
    }
  });

  it('reads BOM, comments, and warns on duplicates while retaining them for weighting', () => {
    const { warnings: clothesWarnings } = parseClothesJson('\uFEFF{"clothes":{"top":["blue coat","blue coat"]}}');
    const plan = generatePrompts({
      charactersText: '\uFEFF# chars\nAlice\nAlice\n',
      templates: { variables: '{{character}} {{color}} {{clothes.top}}' },
      colorsText: '\uFEFF# colors\n red \n\nred\nblue\n',
      clothesJson: '\uFEFF{"clothes":{"top":["blue coat","blue coat"]}}',
      seed: '17',
    });

    expect(plan.outputs[0]!.prompts).toHaveLength(2);
    for (const line of plan.outputs[0]!.prompts) {
      expect(line).toMatch(/^Alice (red|blue) blue coat$/);
    }
    expect(plan.warnings.some((w) => w.includes("Duplicate character 'Alice'"))).toBe(true);
    expect(plan.warnings.some((w) => w.includes("Duplicate color 'red'"))).toBe(true);
    expect(plan.warnings.filter((w) => w.includes("Duplicate value 'blue coat'"))).toHaveLength(1);
    expect(clothesWarnings.some((w) => w.includes("Duplicate value 'blue coat'"))).toBe(true);
  });

  it('does not rescan brace text introduced by variable values', () => {
    const plan = generatePrompts({
      charactersText: 'Alice\n',
      templates: { variables: '{{character}} {{color}} {{clothes.top}}' },
      colorsText: '{{clothes.missing}}\n',
      clothes: { top: ['{{color}} outfit'] },
      seed: '3',
    });

    expect(plan.outputs[0]!.prompts).toEqual(['Alice {{clothes.missing}} {{color}} outfit']);
  });

  it('rejects malformed UTF-8 bytes strictly', () => {
    expect(() => decodeUtf8Strict(new Uint8Array([0xc3, 0x28]), 'colors.txt')).toThrow(/colors\.txt.*valid UTF-8/i);
    expect(decodeUtf8Strict(new TextEncoder().encode('\uFEFFhello'))).toBe('hello');
  });

  it('validates signed 64-bit integer seeds', () => {
    expect(parseSeed('')).toBeNull();
    expect(parseSeed('  -9223372036854775808 ')).toBe(-9223372036854775808n);
    expect(parseSeed('9223372036854775807')).toBe(9223372036854775807n);
    expect(() => parseSeed('9223372036854775808')).toThrow(/signed 64-bit integer/);
    expect(() => parseSeed('abc')).toThrow(/signed 64-bit integer/);
  });

  it('converts auto and custom PromptBuilder prompts into single-line templates', () => {
    const autoTemplate = promptToTemplate({
      mode: 'auto',
      customText: null,
      character: {
        name: 'Tsunade',
        tag: 'tsunade_(naruto)',
        gender: 'female',
        hair: 'blonde hair',
        eyes: 'brown eyes',
        extraTags: 'forehead mark',
      },
      parts: {
        pose: { kind: 'pose', slug: 'pose/a-01', code: 'A-01', group: null, title: 'Standing', description: '', sort: 1, payload: { tags: 'standing' } },
        background: {
          kind: 'background',
          slug: 'background/rooftop',
          code: null,
          group: 'location/rooftop',
          title: 'Daytime',
          description: '',
          sort: 1,
          payload: { setting: 'school rooftop', lighting: 'sunlight', colorGrade: 'bright sky' },
        },
      },
      extraTags: 'wind',
    });
    expect(autoTemplate).not.toContain('\n');
    expect(autoTemplate).not.toContain('BREAK');
    expect(autoTemplate).not.toContain('blonde hair');
    expect(autoTemplate).toContain('1girl, {{character}}, standing, wind, (detailed background:1.2), school rooftop');

    const customWithTag = promptToTemplate({
      mode: 'custom',
      customText: 'masterpiece, 1girl, tsunade \\(naruto\\), standing,\nBREAK\nschool rooftop',
      character: { name: 'Tsunade', tag: 'tsunade_(naruto)', gender: 'female', hair: '', eyes: '', extraTags: '' },
    });
    expect(customWithTag).toBe('masterpiece, 1girl, {{character}}, standing, school rooftop');

    const customNoCharacter = promptToTemplate({
      mode: 'custom',
      customText: 'masterpiece, 1boy, casual jacket\nBREAK\ncity street',
      character: { name: '', tag: '', gender: 'male', hair: '', eyes: '', extraTags: '' },
    });
    expect(customNoCharacter).toBe('masterpiece, 1boy, {{character}}, casual jacket, city street');
  });

  it('builds a valid uncompressed ZIP archive containing UTF-8 files', () => {
    const zip = buildZip([
      { name: 'one.txt', content: 'Alice\nBob' },
      { name: 'two.txt', content: 'Aoi — 🌸' },
    ]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // Local header signature PK\x03\x04
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    // End of central directory signature PK\x05\x06 at the end
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    const decoded = new TextDecoder().decode(zip);
    expect(decoded).toContain('one.txt');
    expect(decoded).toContain('Alice\nBob');
    expect(decoded).toContain('two.txt');
    expect(decoded).toContain('Aoi — 🌸');
  });
});

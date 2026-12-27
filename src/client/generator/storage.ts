export interface GeneratorState {
  charactersText: string;
  templatesJson: string;
  colorsText: string;
  clothesJson: string;
  /** `null` selects every defined template; an array selects only the listed names. */
  selectedTemplates: string[] | null;
  seed: string;
  dryRun: boolean;
}

export interface GeneratorRouteState {
  addTemplate?: {
    name: string;
    prompt: string;
  };
}

export const EMPTY_GENERATOR_STATE: GeneratorState = {
  charactersText: '',
  templatesJson: '{\n  "templates": {}\n}',
  colorsText: '',
  clothesJson: '{\n  "clothes": {}\n}',
  selectedTemplates: null,
  seed: '',
  dryRun: false,
};

export const EXAMPLE_GENERATOR_STATE: GeneratorState = {
  charactersText: '# One character per line. Duplicates are kept with a warning.\nAlice\nBob\n',
  templatesJson: JSON.stringify(
    {
      templates: {
        classic: {
          prompt: 'A detailed portrait of ({{character}}:1.3)',
        },
        variable_demo: {
          prompt: 'A portrait of {{character}} wearing a {{color}} {{clothes.classic}}',
        },
      },
    },
    null,
    2,
  ),
  colorsText: '# One color phrase per line. Duplicate lines weight random selection.\nred\nblue\nsoft lavender\n',
  clothesJson: JSON.stringify(
    {
      clothes: {
        classic: ['dress', 'coat', 'sweater'],
      },
    },
    null,
    2,
  ),
  selectedTemplates: null,
  seed: '42',
  dryRun: false,
};

export function isGeneratorEmpty(state: GeneratorState): boolean {
  if (state.charactersText.trim() || state.colorsText.trim() || state.seed.trim()) return false;
  try {
    const templates = JSON.parse(state.templatesJson) as { templates?: Record<string, unknown> };
    if (templates?.templates && Object.keys(templates.templates).length > 0) return false;
  } catch {
    return false;
  }
  try {
    const clothes = JSON.parse(state.clothesJson) as { clothes?: Record<string, unknown> };
    if (clothes?.clothes && Object.keys(clothes.clothes).length > 0) return false;
  } catch {
    return false;
  }
  return true;
}

const PREFIX = 'promptbuilder:generator';
const VERSION = 1;
const keyOf = (userId: number) => `${PREFIX}:${userId}`;

export function readGeneratorState(userId: number): GeneratorState {
  try {
    const stored = JSON.parse(localStorage.getItem(keyOf(userId)) ?? 'null') as {
      version: number;
      state: Partial<GeneratorState>;
    } | null;
    if (stored?.version !== VERSION || !stored.state) return EMPTY_GENERATOR_STATE;
    const rawSelected = stored.state.selectedTemplates;
    const selectedTemplates = Array.isArray(rawSelected)
      ? rawSelected.filter((item): item is string => typeof item === 'string')
      : null;
    return {
      ...EMPTY_GENERATOR_STATE,
      ...stored.state,
      selectedTemplates,
    };
  } catch {
    return EMPTY_GENERATOR_STATE;
  }
}

export function writeGeneratorState(userId: number, state: GeneratorState) {
  try {
    localStorage.setItem(keyOf(userId), JSON.stringify({ version: VERSION, state }));
  } catch {
    // Without storage the inputs live until the page is closed.
  }
}

export function clearGeneratorState(userId: number) {
  try {
    localStorage.removeItem(keyOf(userId));
  } catch {
    // Nothing was stored.
  }
}

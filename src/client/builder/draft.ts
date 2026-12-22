import type { PromptInput, SavedPrompt } from '../../shared/api';
import { type CharacterTraits, DEFAULT_NEGATIVE_PROMPT } from '../../shared/assemble';
import type { Gender } from '../../shared/content';
import { EMPTY_SELECTION, type Selection, SLOTS } from '../../shared/selection';

export interface Draft {
  title: string;
  selection: Selection;
  character: CharacterTraits;
  extraTags: string;
  negativePrompt: string;
  /** Text edited by hand. Null means the prompt follows the chosen parts. */
  customText: string | null;
}

export const noCharacter = (gender: Gender): CharacterTraits => ({ name: '', tag: '', gender, hair: '', eyes: '', extraTags: '' });
export const NEW_DRAFT: Draft = {
  title: '',
  selection: EMPTY_SELECTION,
  character: noCharacter('female'),
  extraTags: '',
  negativePrompt: DEFAULT_NEGATIVE_PROMPT,
  customText: null,
};

export const fromPrompt = (prompt: SavedPrompt): Draft => ({
  title: prompt.title,
  // Everything in a saved prompt was chosen, so another shot must not replace it.
  selection: { parts: prompt.parts, locked: [], chosen: ['pose', 'gesture', 'expression'] },
  character: prompt.character,
  extraTags: prompt.extraTags,
  negativePrompt: prompt.negativePrompt,
  customText: prompt.customText,
});

export const toInput = (draft: Draft, fallbackTitle: string): PromptInput => ({
  title: draft.title.trim() || fallbackTitle,
  parts: draft.selection.parts,
  character: draft.character,
  extraTags: draft.extraTags,
  negativePrompt: draft.negativePrompt,
  mode: draft.customText === null ? 'auto' : 'custom',
  customText: draft.customText,
});

/** Whether saving would change anything. Locks are not saved, so they do not count. */
export function isChanged(draft: Draft, original: Draft): boolean {
  const essence = ({ selection, title, ...rest }: Draft) =>
    JSON.stringify([title.trim(), SLOTS.map((slot) => selection.parts[slot] ?? null), rest.character, rest.extraTags, rest.negativePrompt, rest.customText]);
  return essence(draft) !== essence(original);
}

// --- Kept in this browser until saved ---

const PREFIX = 'promptbuilder:draft';
const keyOf = (userId: number, promptId: number | null) => `${PREFIX}:${userId}:${promptId ?? 'new'}`;
const VERSION = 1;

/** `base` is the version of the saved prompt the draft started from. */
export function readDraft(userId: number, promptId: number | null, base: string | null): Draft | null {
  try {
    const stored = JSON.parse(localStorage.getItem(keyOf(userId, promptId)) ?? 'null') as { version: number; base: string | null; draft: Draft } | null;
    if (stored?.version !== VERSION || stored.base !== base) return null;
    const { draft } = stored;
    // Drafts from before characters had a tag.
    return { ...draft, character: { ...draft.character, tag: draft.character.tag ?? '' } };
  } catch {
    return null;
  }
}
export function writeDraft(userId: number, promptId: number | null, base: string | null, draft: Draft | null) {
  try {
    const key = keyOf(userId, promptId);
    if (draft) localStorage.setItem(key, JSON.stringify({ version: VERSION, base, draft }));
    else localStorage.removeItem(key);
  } catch {
    // Without storage the draft lives until the page is closed.
  }
}
export function clearDrafts(userId: number) {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(`${PREFIX}:${userId}:`)) localStorage.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}

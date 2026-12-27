import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { Character, Me, SavedPrompt } from '../../shared/api';
import { assemblePrompt, type CharacterTraits } from '../../shared/assemble';
import { promptToTemplate } from '../../shared/generator';
import { choosePart, fitOutfit, shuffle, type Slot, SLOTS, toggleLock } from '../../shared/selection';
import { api, errorMessage, isRefused } from '../api';
import { type Library, useCharacters, useLibrary, usePrompt } from '../api/queries';
import { type Draft, fromPrompt, isChanged, NEW_DRAFT, noCharacter, readDraft, toInput, writeDraft } from '../builder/draft';
import { shortName, SLOT_NAMES } from '../builder/labels';
import { Options } from '../builder/Options';
import { CopyAndSave, PromptDetails, type SaveState } from '../builder/PromptPanel';
import type { GeneratorRouteState } from '../generator/storage';
import { Button, ButtonLink, Field, IconButton, LoadFailed, Loading, Select } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/Layout';
import { useMediaQuery } from '../ui/useMediaQuery';

export function BuilderPage({ me }: { me: Me }) {
  const { id } = useParams();
  const promptId = id === undefined ? null : Number(id);
  const { library, error, refetch } = useLibrary();
  const characters = useCharacters();
  const prompt = usePrompt(promptId);

  if (prompt.error && isRefused(prompt.error, 'not_found'))
    return (
      <Page>
        <h1 className="text-[28px] font-bold">Prompt not found</h1>
        <p className="mt-1 mb-4 text-muted">It may have been deleted.</p>
        <ButtonLink to="/prompts">See your prompts</ButtonLink>
      </Page>
    );
  const failed = (!library && error) || (!characters.data && characters.error) || (!prompt.data && prompt.error);
  if (failed)
    return (
      <Page>
        <LoadFailed
          message={errorMessage(failed)}
          onRetry={() => {
            void refetch();
            void characters.refetch();
            if (promptId !== null) void prompt.refetch();
          }}
        />
      </Page>
    );
  if (!library || !characters.data || (promptId !== null && !prompt.data)) return <Loading />;
  return <Builder key={promptId ?? 'new'} me={me} library={library} characters={characters.data} saved={prompt.data ?? null} />;
}

const EMPTY = 'Not chosen';

function Builder({ me, library, characters, saved }: { me: Me; library: Library; characters: Character[]; saved: SavedPrompt | null }) {
  const { catalog } = library;
  const navigate = useNavigate();
  const client = useQueryClient();
  const isWide = useMediaQuery('(min-width: 1024px)');
  const arrivedSaved = (useLocation().state as { savedAt?: number } | null)?.savedAt ?? 0;

  const original = useMemo(() => (saved ? fromPrompt(saved) : NEW_DRAFT), [saved]);
  const base = saved?.updatedAt ?? null;
  const [draft, setDraft] = useState<Draft>(() => readDraft(me.id, saved?.id ?? null, base) ?? original);
  const [slot, setSlot] = useState<Slot>('shot');
  const [message, setMessage] = useState('');
  const [isOpen, setOpen] = useState(false);

  const change = (next: Draft, note = '') => {
    setDraft(next);
    setMessage(note);
    writeDraft(me.id, saved?.id ?? null, base, isChanged(next, original) ? next : null);
  };
  const openSlot = (target: Slot) => {
    setSlot(target);
    window.scrollTo({ top: 0 });
  };
  const { selection, character } = draft;
  const parts = catalog.parts(selection);
  const prompt = assemblePrompt({ character, parts, extraTags: draft.extraTags });
  const text = draft.customText ?? prompt.text;
  const changed = isChanged(draft, original);

  const place = parts.background && catalog.group(parts.background)?.title;
  const suggestedTitle = [character.name, place ?? parts.outfit?.title ?? parts.shot?.title].filter(Boolean).join(', ') || 'My prompt';

  const saving = useMutation({
    mutationFn: (input: Draft) => api.savePrompt(toInput(input, suggestedTitle), saved?.id),
    onSuccess: (result, sent) => {
      writeDraft(me.id, saved?.id ?? null, base, null);
      client.setQueryData(['prompt', result.id], result);
      void client.invalidateQueries({ queryKey: ['prompts'] });
      if (saved) setDraft((now) => (now === sent ? { ...now, title: result.title } : now));
      else void navigate(`/prompts/${result.id}`, { replace: true, state: { savedAt: Date.now() } });
    },
  });
  const save: SaveState = {
    run: () => saving.mutate(draft),
    pending: saving.isPending,
    possible: changed || !saved,
    savedAt: saving.isSuccess ? saving.submittedAt : arrivedSaved,
    error: saving.error && errorMessage(saving.error),
  };

  const chooseCharacter = (next: CharacterTraits) => {
    const fitted = fitOutfit(selection, catalog, next.gender);
    change({ ...draft, character: next, selection: fitted.selection }, fitted.replaced ? 'Outfit replaced to match the character.' : '');
  };
  const lockButton = (target: Slot, className = '') => {
    const locked = selection.locked.includes(target);
    return (
      <IconButton
        label={`${locked ? 'Unlock' : 'Lock'} ${SLOT_NAMES[target].toLowerCase()}`}
        className={`${locked ? 'text-accent' : 'text-muted'} ${className}`}
        onClick={() => change({ ...draft, selection: toggleLock(selection, target) })}
      >
        <Icon name={locked ? 'lock' : 'unlock'} />
      </IconButton>
    );
  };
  const shuffleAll = () =>
    change(
      { ...draft, selection: shuffle(selection, catalog, character.gender) },
      selection.locked.length === SLOTS.length ? 'Everything is locked, so nothing changed.' : 'Shuffled. Locked parts stayed the same.',
    );

  const characterSelect = <CharacterSelect characters={characters} current={character} onChoose={chooseCharacter} />;
  const extraTags = (
    <Field
      label="Extra tags"
      placeholder="wind, falling petals"
      value={draft.extraTags}
      maxLength={2000}
      onChange={(event) => change({ ...draft, extraTags: event.target.value })}
    />
  );
  const note = (
    <p role="status" className="text-sm text-success">
      {message}
    </p>
  );
  const options = (
    <Options
      key={slot}
      library={library}
      slot={slot}
      gender={character.gender}
      selected={selection.parts[slot]}
      onChoose={(slug) => change({ ...draft, selection: choosePart(selection, catalog, slot, slug) })}
      onClear={() => change({ ...draft, selection: { ...selection, parts: { ...selection.parts, [slot]: undefined } } })}
      action={isWide ? undefined : lockButton(slot, 'border border-control')}
    />
  );
  const sendToGenerator = () => {
    const templatePrompt = promptToTemplate({
      mode: draft.customText === null ? 'auto' : 'custom',
      customText: draft.customText,
      character,
      parts,
      extraTags: draft.extraTags,
    });
    const routeState: GeneratorRouteState = {
      addTemplate: {
        name: draft.title.trim() || suggestedTitle,
        prompt: templatePrompt,
      },
    };
    void navigate('/generator', { state: routeState });
  };
  const details = (
    <PromptDetails
      draft={draft}
      prompt={prompt}
      size={parts.shot ? `${parts.shot.payload.width} × ${parts.shot.payload.height} px` : null}
      suggestedTitle={suggestedTitle}
      changed={changed}
      isNew={!saved}
      onChange={(changes) => change({ ...draft, ...changes })}
      onDiscard={() => change(original)}
      onUseInGenerator={sendToGenerator}
    />
  );
  const title = <title>{`${saved ? saved.title : 'Builder'} · PromptBuilder`}</title>;

  if (isWide)
    return (
      <div className="grid grid-cols-[230px_minmax(0,1fr)_340px] items-start gap-5 px-6 py-5 xl:grid-cols-[274px_minmax(0,1fr)_minmax(400px,30vw)]">
        {title}
        <section aria-label="Prompt parts" className="sticky top-5 grid max-h-[calc(100dvh-40px)] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-1">
          <div className="rounded-panel bg-panel p-3">{characterSelect}</div>
          <div className="rounded-panel bg-panel p-2">
            {SLOTS.map((target) => (
              <div key={target} className={`flex items-center rounded-control ${target === slot ? 'bg-raised' : ''}`}>
                <button
                  type="button"
                  aria-pressed={target === slot}
                  onClick={() => openSlot(target)}
                  className="min-h-[60px] min-w-0 flex-1 cursor-pointer rounded-control py-1.5 pr-1 pl-3 text-left leading-snug"
                >
                  <span className={`block text-[15px] ${target === slot ? 'font-bold' : 'font-medium'}`}>{SLOT_NAMES[target]}</span>
                  <span className="block truncate text-sm text-muted">{parts[target] ? shortName(parts[target], catalog) : EMPTY}</span>
                </button>
                {lockButton(target)}
              </div>
            ))}
          </div>
          <Button onClick={shuffleAll}>
            <Icon name="dice" />
            Shuffle unlocked parts
          </Button>
          {note}
          {extraTags}
        </section>
        {options}
        <aside aria-label="Your prompt" className="sticky top-5 max-h-[calc(100dvh-40px)] overflow-y-auto rounded-panel bg-panel p-5">
          <CopyAndSave text={text} copyLabel="Copy prompt" saveLabel="Save prompt" save={save} />
          {details}
        </aside>
      </div>
    );

  return (
    <div className="pb-36">
      {title}
      <nav aria-label="Prompt parts" className="sticky top-0 z-10 grid grid-cols-3 gap-1 border-b border-divider bg-panel p-2">
        {SLOTS.map((target) => (
          <button
            key={target}
            type="button"
            aria-pressed={target === slot}
            onClick={() => openSlot(target)}
            className={`min-h-11 cursor-pointer rounded-control px-1 text-[15px] ${target === slot ? 'bg-raised font-bold' : 'font-medium'}`}
          >
            {SLOT_NAMES[target]}
          </button>
        ))}
      </nav>
      <div className="px-4 py-4">
        <div className="mb-4 flex items-center gap-3">
          <Button onClick={shuffleAll} className="flex-1">
            <Icon name="dice" />
            Shuffle unlocked parts
          </Button>
        </div>
        {note}
        {options}
      </div>
      <section aria-label="Your prompt" className="fixed inset-x-0 bottom-0 z-20 rounded-t-2xl border-t border-control bg-panel px-4 pt-1 pb-[max(12px,env(safe-area-inset-bottom))]">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls="prompt-drawer"
          onClick={() => setOpen(!isOpen)}
          className="flex min-h-12 w-full cursor-pointer items-center font-bold"
        >
          <span className="flex-1 text-left">Your prompt</span>
          <Icon name={isOpen ? 'down' : 'up'} size={22} />
        </button>
        <div id="prompt-drawer" hidden={!isOpen} className="mb-3 max-h-[60dvh] overflow-y-auto p-1">
          <div className="mb-3 grid gap-3">
            {characterSelect}
            {extraTags}
          </div>
          {details}
        </div>
        <CopyAndSave text={text} copyLabel="Copy" saveLabel="Save" save={save} />
      </section>
    </div>
  );
}

const sameTraits = (a: CharacterTraits, b: CharacterTraits) =>
  a.name === b.name && a.tag === b.tag && a.gender === b.gender && a.hair === b.hair && a.eyes === b.eyes && a.extraTags === b.extraTags;

/**
 * The prompt holds a copy of the character. If that copy matches no character any more,
 * it is offered as an option of its own, so nothing changes until the person picks another.
 */
function CharacterSelect({ characters, current, onChoose }: { characters: Character[]; current: CharacterTraits; onChoose: (c: CharacterTraits) => void }) {
  const match = characters.find((c) => sameTraits(c, current));
  const isBlank = sameTraits(current, noCharacter(current.gender));
  return (
    <Select
      label="Character"
      value={match ? String(match.id) : isBlank ? current.gender : 'copy'}
      onChange={(event) => {
        const { value } = event.target;
        if (value === 'female' || value === 'male') return onChoose(noCharacter(value));
        const chosen = characters.find((c) => String(c.id) === value);
        if (chosen) onChoose({ name: chosen.name, tag: chosen.tag, gender: chosen.gender, hair: chosen.hair, eyes: chosen.eyes, extraTags: chosen.extraTags });
      }}
    >
      {!match && !isBlank && <option value="copy">{current.name || 'Character'} (as in this prompt)</option>}
      {characters.length > 0 && (
        <optgroup label="Your characters">
          {characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Without a character">
        <option value="female">Anyone, female</option>
        <option value="male">Anyone, male</option>
      </optgroup>
    </Select>
  );
}

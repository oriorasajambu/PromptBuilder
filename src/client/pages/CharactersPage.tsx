import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Character, CharacterInput } from '../../shared/api';
import { danbooruTag } from '../../shared/tags';
import { api, errorMessage } from '../api';
import { useCharacters } from '../api/queries';
import { noCharacter } from '../builder/draft';
import { Button, ConfirmDialog, ErrorNote, Field, LoadFailed, Loading } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Page, PageHead } from '../ui/Layout';

const summary = ({ gender, tag, hair, eyes }: CharacterInput) => [gender === 'female' ? '1girl' : '1boy', tag && danbooruTag(tag), hair, eyes].filter(Boolean).join(', ');

export function CharactersPage() {
  const characters = useCharacters();
  // `counter` gives every new form a fresh start.
  const [editing, setEditing] = useState<{ id: number | null; counter: number } | null>(null);
  const list = characters.data;
  const startNew = () => setEditing({ id: null, counter: (editing?.counter ?? 0) + 1 });
  const current = editing ? list?.find((c) => c.id === editing.id) : list?.[0];
  return (
    <Page>
      <PageHead title="Characters" text="Save a look once and reuse it in any prompt.">
        <Button variant="primary" onClick={startNew}>
          <Icon name="plus" />
          New character
        </Button>
      </PageHead>
      {!list ? (
        characters.error ? (
          <LoadFailed message={errorMessage(characters.error)} onRetry={() => void characters.refetch()} />
        ) : (
          <Loading />
        )
      ) : (
        <div className="grid items-start gap-5 md:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)]">
          {list.length ? (
            <ul className="rounded-panel bg-panel p-2">
              {list.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-current={c.id === current?.id ? 'true' : undefined}
                    onClick={() => setEditing({ id: c.id, counter: 0 })}
                    className={`min-h-16 w-full cursor-pointer rounded-control px-3 py-2 text-left leading-snug ${c.id === current?.id ? 'bg-raised' : ''}`}
                  >
                    <span className="block font-bold wrap-anywhere">{c.name}</span>
                    <span className="block text-sm text-muted">{summary(c)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-panel bg-panel p-5">
              <h2 className="text-lg font-bold">No characters yet</h2>
              <p className="mt-1 text-muted">Fill in the form to add your first one.</p>
            </div>
          )}
          <CharacterForm
            key={current ? `${current.id}-${current.updatedAt}` : `new-${editing?.counter ?? 0}`}
            character={current ?? null}
            onSaved={(id) => setEditing({ id, counter: 0 })}
            onDeleted={() => setEditing(null)}
          />
        </div>
      )}
    </Page>
  );
}

function CharacterForm({ character, onSaved, onDeleted }: { character: Character | null; onSaved: (id: number) => void; onDeleted: () => void }) {
  const client = useQueryClient();
  const [input, setInput] = useState<CharacterInput>(() => {
    const { name, tag, gender, hair, eyes, extraTags } = character ?? noCharacter('female');
    return { name, tag, gender, hair, eyes, extraTags };
  });
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: () => api.saveCharacter(input, character?.id),
    onSuccess: (saved) => {
      client.setQueryData<Character[]>(['characters'], (list = []) =>
        [...list.filter((c) => c.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)),
      );
      onSaved(saved.id);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteCharacter(character!.id),
    onSuccess: () => {
      client.setQueryData<Character[]>(['characters'], (list = []) => list.filter((c) => c.id !== character!.id));
      onDeleted();
    },
  });
  const text = (key: 'name' | 'tag' | 'hair' | 'eyes' | 'extraTags') => ({
    value: input[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setInput({ ...input, [key]: event.target.value }),
  });
  return (
    <form
      aria-label={character ? `Edit ${character.name}` : 'New character'}
      className="grid gap-4.5 rounded-panel bg-panel p-6"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      {!character && <h2 className="text-xl font-bold">New character</h2>}
      {save.error && <ErrorNote>{errorMessage(save.error)}</ErrorNote>}
      <div className="grid gap-4.5 sm:grid-cols-2">
        <Field label="Name" maxLength={100} required {...text('name')} />
        <Field
          label="Danbooru tag"
          placeholder="tsunade \(naruto\)"
          hint="For a known character. Prompts use it instead of the name."
          maxLength={200}
          spellCheck={false}
          autoCapitalize="none"
          {...text('tag')}
        />
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Subject</legend>
        <div className="flex flex-wrap gap-x-6">
          {(['female', 'male'] as const).map((gender) => (
            <label key={gender} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="gender"
                className="size-5 accent-accent"
                checked={input.gender === gender}
                onChange={() => setInput({ ...input, gender })}
              />
              {gender === 'female' ? 'Female (1girl)' : 'Male (1boy)'}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4.5 sm:grid-cols-2">
        <Field label="Hair" placeholder="short silver hair" maxLength={300} {...text('hair')} />
        <Field label="Eyes" placeholder="grey eyes" maxLength={300} {...text('eyes')} />
      </div>
      <Field label="Extra tags" placeholder="adult, small scar on left cheek" maxLength={2000} {...text('extraTags')} />
      <p className="text-sm text-muted">Prompts you already saved keep the look they were saved with.</p>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" variant="primary" disabled={save.isPending}>
          Save character
        </Button>
        {character && <Button onClick={() => setAsking(true)}>Delete character</Button>}
      </div>
      {asking && character && (
        <ConfirmDialog
          title={`Delete ${character.name}?`}
          confirm="Delete character"
          cancel="Keep character"
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutate()}
          onClose={() => setAsking(false)}
        >
          Saved prompts that use this character stay as they are.
        </ConfirmDialog>
      )}
    </form>
  );
}

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Me, SavedPrompt } from '../../shared/api';
import { assemblePrompt } from '../../shared/assemble';
import { api, errorMessage, imageUrl, isRefused } from '../api';
import { type Library, useLibrary, usePrompts } from '../api/queries';
import { writeDraft } from '../builder/draft';
import { shortName } from '../builder/labels';
import { COPY_FAILED, copyText } from '../copy';
import { Button, ButtonLink, ConfirmDialog, inputClass, LoadFailed, Loading, Tag } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Page, PageHead } from '../ui/Layout';

function editedOn(iso: string): string {
  const date = new Date(iso);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return 'Edited today';
  if (days === 1) return 'Edited yesterday';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return `Edited ${date.toLocaleDateString('en', { month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })}`;
}

export function PromptsPage({ me }: { me: Me }) {
  const { library, error, refetch } = useLibrary();
  const prompts = usePrompts();
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<SavedPrompt | null>(null);
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: async (prompt: SavedPrompt) => {
      await api.deletePrompt(prompt.id).catch((reason: unknown) => {
        // Already gone, perhaps deleted in another tab.
        if (!isRefused(reason, 'not_found')) throw reason;
      });
      writeDraft(me.id, prompt.id, null, null);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['prompts'] });
      setDeleting(null);
    },
  });

  const failed = (!library && error) || (!prompts.data && prompts.error);
  const shown = prompts.data?.filter((p) => p.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Page>
      <PageHead title="Prompts" text="Saved prompts update when an admin edits a part. Custom prompts keep your text.">
        {!!prompts.data?.length && (
          <input
            type="search"
            aria-label="Search prompts"
            placeholder="Search prompts"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={`${inputClass} bg-panel sm:w-60`}
          />
        )}
        <ButtonLink to="/" variant="primary">
          <Icon name="plus" />
          New prompt
        </ButtonLink>
      </PageHead>
      {failed ? (
        <LoadFailed
          message={errorMessage(failed)}
          onRetry={() => {
            void refetch();
            void prompts.refetch();
          }}
        />
      ) : !library || !shown ? (
        <Loading />
      ) : !prompts.data?.length ? (
        <div className="rounded-panel bg-panel p-6">
          <h2 className="text-xl font-bold">No prompts yet</h2>
          <p className="mt-1.5 mb-4 text-muted">Build a prompt and save it to find it here.</p>
          <ButtonLink to="/" variant="primary">
            Build a prompt
          </ButtonLink>
        </div>
      ) : !shown.length ? (
        <p>No prompts match “{query}”.</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(340px,100%),1fr))] gap-4">
          {shown.map((prompt) => (
            <PromptCard key={prompt.id} prompt={prompt} library={library} onDelete={() => setDeleting(prompt)} />
          ))}
        </ul>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete “${deleting.title}”?`}
          confirm="Delete prompt"
          cancel="Keep prompt"
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutate(deleting)}
          onClose={() => {
            setDeleting(null);
            remove.reset();
          }}
        >
          You won't be able to get it back.
        </ConfirmDialog>
      )}
    </Page>
  );
}

function PromptCard({ prompt, library: { catalog, image }, onDelete }: { prompt: SavedPrompt; library: Library; onDelete: () => void }) {
  const parts = catalog.parts({ parts: prompt.parts, locked: [], chosen: [] });
  const picture = parts.background && image(parts.background.slug);
  const isArchived = Object.values(parts).some((part) => part && 'archived' in part && part.archived);
  const copy = useMutation({ mutationFn: () => copyText(prompt.customText ?? assemblePrompt({ ...prompt, parts }).text) });
  return (
    <li className="flex overflow-hidden rounded-panel bg-panel">
      {picture ? (
        <img src={imageUrl(picture)} alt="" loading="lazy" className="min-h-[216px] w-[110px] flex-none bg-raised object-cover" />
      ) : (
        <span aria-hidden="true" className="w-[110px] flex-none bg-raised" />
      )}
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <h2 className="text-lg leading-snug font-bold wrap-anywhere">{prompt.title}</h2>
        <p className="mt-1 text-sm text-muted">
          {[parts.outfit, parts.shot].flatMap((part) => (part ? [shortName(part, catalog)] : [])).join(', ') || 'No outfit or shot chosen'}
        </p>
        <p className="text-sm text-muted">{editedOn(prompt.updatedAt)}</p>
        <div className="my-2 flex flex-wrap gap-1.5">
          {prompt.mode === 'custom' && <Tag accent>Custom</Tag>}
          {isArchived && <Tag>Archived part</Tag>}
        </div>
        <div className="mt-auto flex flex-wrap gap-x-1 gap-y-2">
          <ButtonLink to={`/prompts/${prompt.id}`} aria-label={`Open ${prompt.title}`} className="px-3.5">
            Open
          </ButtonLink>
          <Button onClick={() => copy.mutate()} aria-label={`Copy ${prompt.title}`} className="px-3.5">
            Copy
          </Button>
          <Button variant="plain" onClick={onDelete} aria-label={`Delete ${prompt.title}`} className="px-3">
            Delete
          </Button>
        </div>
        <p role="status" className={`text-sm ${copy.data === false ? 'text-error' : 'text-success'}`}>
          {copy.data === true && 'Prompt copied.'}
          {copy.data === false && COPY_FAILED}
        </p>
      </div>
    </li>
  );
}

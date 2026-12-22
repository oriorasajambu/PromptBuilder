import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import type { AdminBlock, AdminContent, CreateBlockInput } from '../../../shared/api';
import type { Block, BlockKind, ContentGroup } from '../../../shared/content';
import { api, errorMessage, imageUrl, isRefused } from '../../api';
import { useAdminContent, useLibrary } from '../../api/queries';
import { Button, ConfirmDialog, ErrorNote, Field, inputClass, LoadFailed, Loading, Select, Tag, TextArea } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { PageHead } from '../../ui/Layout';

const KINDS: { kind: BlockKind; many: string; one: string }[] = [
  { kind: 'background', many: 'Backgrounds', one: 'background' },
  { kind: 'outfit', many: 'Outfits', one: 'outfit' },
  { kind: 'shot', many: 'Shots', one: 'shot' },
  { kind: 'pose', many: 'Poses', one: 'pose' },
  { kind: 'gesture', many: 'Gestures', one: 'gesture' },
  { kind: 'expression', many: 'Expressions', one: 'expression' },
];
const oneOf = (kind: BlockKind) => KINDS.find((k) => k.kind === kind)!.one;
const NEW_LOCATION = 'new';
const groupTitle = (group: ContentGroup) => (group.kind === 'outfit' ? `${group.title} (${group.gender})` : group.title);

export function ContentPage() {
  const content = useAdminContent();
  if (!content.data)
    return content.error ? <LoadFailed message={errorMessage(content.error)} onRetry={() => void content.refetch()} /> : <Loading />;
  return <Content content={content.data} />;
}

type Target = { slug: string } | { adding: number };

function Content({ content: { blocks, groups } }: { content: AdminContent }) {
  const { library } = useLibrary();
  const client = useQueryClient();
  const [kind, setKind] = useState<BlockKind>('background');
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Target | null>(null);
  const [isDirty, setDirty] = useState(false);
  /** Where the person wants to go while the form holds unsaved text. */
  const [waiting, setWaiting] = useState<(() => void) | null>(null);
  const [message, setMessage] = useState('');
  const editor = useRef<HTMLDivElement>(null);

  const groupOf = useMemo(() => new Map(groups.map((g) => [g.slug, g])), [groups]);
  const nameOf = (block: Block) => {
    const group = block.group ? groupOf.get(block.group) : undefined;
    if (block.kind === 'background') return { title: group?.title ?? '', detail: block.title };
    return { title: block.title, detail: group ? groupTitle(group) : (block.code ?? '') };
  };
  const ofKind = blocks.filter((b) => b.kind === kind);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = ofKind.filter((block) => {
    const { title, detail } = nameOf(block);
    const text = `${title} ${detail} ${block.code ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const adding = target && 'adding' in target;
  const current = adding ? undefined : (target && ofKind.find((b) => b.slug === target.slug)) || shown[0];

  const go = (move: () => void) => {
    const leave = () => {
      move();
      setDirty(false);
      setMessage('');
    };
    if (isDirty) setWaiting(() => leave);
    else leave();
  };
  const openPart = (slug: string) => {
    setTarget({ slug });
    // On a phone the form sits below the list.
    if (window.matchMedia('(max-width: 767px)').matches) requestAnimationFrame(() => editor.current?.scrollIntoView());
  };
  const saved = async (block: AdminBlock, note: string) => {
    await client.invalidateQueries({ queryKey: ['admin', 'content'] });
    void client.invalidateQueries({ queryKey: ['content'] });
    setTarget({ slug: block.slug });
    setDirty(false);
    setMessage(note);
  };

  return (
    <>
      <PageHead title="Content" text={`${blocks.length} parts. Changes reach every saved prompt that isn't custom.`}>
        <Button variant="primary" onClick={() => go(() => setTarget({ adding: Date.now() }))}>
          <Icon name="plus" />
          Add {oneOf(kind)}
        </Button>
      </PageHead>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]">
        <section aria-label="Parts" className="grid gap-3 rounded-panel bg-panel p-4 md:sticky md:top-5">
          <Select
            label="Type"
            value={kind}
            onChange={(event) => {
              const next = event.target.value as BlockKind;
              go(() => {
                setKind(next);
                setTarget(null);
                setQuery('');
              });
            }}
          >
            {KINDS.map(({ kind: value, many }) => (
              <option key={value} value={value}>
                {many} ({blocks.filter((b) => b.kind === value).length})
              </option>
            ))}
          </Select>
          <input
            type="search"
            aria-label="Search parts"
            placeholder="Search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              // Typing narrows the list, but the open part stays open.
              if (!target && current) setTarget({ slug: current.slug });
            }}
            className={inputClass}
          />
          {shown.length ? (
            <ul className="max-h-[300px] overflow-y-auto p-1 md:max-h-[calc(100dvh-280px)]">
              {shown.map((block) => {
                const { title, detail } = nameOf(block);
                const picture = block.kind === 'background' && library?.image(block.slug);
                const isCurrent = block.slug === current?.slug;
                return (
                  <li key={block.slug}>
                    <button
                      type="button"
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => go(() => openPart(block.slug))}
                      className={`flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-control p-1.5 text-left leading-snug ${isCurrent ? 'bg-raised' : ''}`}
                    >
                      {block.kind === 'background' &&
                        (picture ? (
                          <img src={imageUrl(picture)} alt="" loading="lazy" className="h-14 w-12 flex-none rounded-md object-cover" />
                        ) : (
                          <span className="h-14 w-12 flex-none rounded-md bg-ground" />
                        ))}
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-bold">{title}</span>
                        <span className="block text-sm text-muted">{detail}</span>
                      </span>
                      {block.archived && <Tag>Archived</Tag>}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-4 text-center text-muted">Nothing matches “{query}”.</p>
          )}
        </section>
        <div ref={editor}>
          {(adding || current) && (
          <Editor
            key={adding ? `new-${target.adding}` : `${current!.slug}-${current!.updatedAt}`}
            kind={kind}
            block={adding ? null : current!}
            groups={groups}
            blocks={blocks}
            message={message}
            onDirty={() => {
              setDirty(true);
              setMessage('');
            }}
            onSaved={saved}
            onReload={() => {
              setDirty(false);
              void client.invalidateQueries({ queryKey: ['admin', 'content'] });
            }}
          />
          )}
        </div>
      </div>
      {waiting && (
        <ConfirmDialog
          title="Leave without saving?"
          confirm="Discard changes"
          cancel="Keep editing"
          onClose={() => setWaiting(null)}
          onConfirm={() => {
            waiting();
            setWaiting(null);
          }}
        >
          Your changes to this part are not saved yet.
        </ConfirmDialog>
      )}
    </>
  );
}

/** Every field any kind can have. Each kind shows and sends its own. */
interface Form {
  title: string;
  description: string;
  group: string;
  newGroup: string;
  tags: string;
  hairTags: string;
  eyeTags: string;
  setting: string;
  lighting: string;
  colorGrade: string;
  width: string;
  height: string;
  pose: string;
  gesture: string;
  expression: string;
  plainBackground: boolean;
  note: string;
}
const EMPTY: Form = {
  title: '',
  description: '',
  group: '',
  newGroup: '',
  tags: '',
  hairTags: '',
  eyeTags: '',
  setting: '',
  lighting: '',
  colorGrade: '',
  width: '832',
  height: '1216',
  pose: '',
  gesture: '',
  expression: '',
  plainBackground: false,
  note: '',
};
function toForm(block: AdminBlock): Form {
  const form = { ...EMPTY, title: block.title, description: block.description, group: block.group ?? '' };
  if (block.kind !== 'shot') return { ...form, ...block.payload };
  const { width, height, expression, note, ...rest } = block.payload;
  return { ...form, ...rest, width: String(width), height: String(height), expression: expression ?? '', note: note ?? '' };
}

function toInput(kind: BlockKind, form: Form, before: AdminBlock | null): CreateBlockInput {
  const { title, description, tags, group } = form;
  const base = { title, description };
  switch (kind) {
    case 'background': {
      const payload = { setting: form.setting, lighting: form.lighting, colorGrade: form.colorGrade };
      return group === NEW_LOCATION ? { ...base, kind, newGroup: form.newGroup, payload } : { ...base, kind, group, payload };
    }
    case 'outfit': {
      const kept = before?.kind === 'outfit' ? before.payload : { sceneTags: '', details: [] };
      return { ...base, kind, group, payload: { ...kept, tags, hairTags: form.hairTags, eyeTags: form.eyeTags } };
    }
    case 'shot':
      return {
        ...base,
        kind,
        payload: {
          tags,
          width: Number(form.width),
          height: Number(form.height),
          pose: form.pose,
          gesture: form.gesture,
          expression: form.expression || null,
          plainBackground: form.plainBackground,
          note: form.note.trim() || null,
        },
      };
    default:
      return { ...base, kind, payload: { tags } };
  }
}

interface EditorProps {
  kind: BlockKind;
  block: AdminBlock | null;
  groups: ContentGroup[];
  blocks: AdminBlock[];
  message: string;
  onDirty: () => void;
  onSaved: (block: AdminBlock, message: string) => Promise<void>;
  onReload: () => void;
}
function Editor({ kind, block, groups, blocks, message, onDirty, onSaved, onReload }: EditorProps) {
  const [form, setForm] = useState<Form>(() => (block ? toForm(block) : EMPTY));
  const [askArchive, setAskArchive] = useState(false);
  const change = (changes: Partial<Form>) => {
    setForm({ ...form, ...changes });
    onDirty();
  };
  const save = useMutation({
    mutationFn: () => {
      const input = toInput(kind, form, block);
      if (!block) return api.admin.createBlock(input);
      const { title, description, payload } = input;
      return api.admin.updateBlock({ slug: block.slug, title, description, payload, updatedAt: block.updatedAt });
    },
    onSuccess: (result) => onSaved(result, block ? 'Changes saved.' : `${KINDS.find((k) => k.kind === kind)!.one.replace(/^./, (c) => c.toUpperCase())} added.`),
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => api.admin.archiveBlock({ slug: block!.slug, archived }),
    onSuccess: (result) => onSaved(result, result.archived ? 'Part archived.' : 'Part restored.'),
  });

  type TextKey = Exclude<keyof Form, 'plainBackground'>;
  const bind = (key: TextKey) => ({
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => change({ [key]: event.target.value }),
  });
  const codes = (wanted: BlockKind, selected: string) =>
    blocks
      .filter((b) => b.kind === wanted && (!b.archived || b.code === selected))
      .map((b) => (
        <option key={b.slug} value={b.code ?? ''}>
          {b.code} {b.title}
        </option>
      ));
  const choices = groups.filter((g) => g.kind === (kind === 'outfit' ? 'outfit' : 'location'));
  const group = block?.group ? groups.find((g) => g.slug === block.group) : undefined;
  const isStale = !!save.error && isRefused(save.error, 'changed_elsewhere');
  const isLocation = kind === 'background';

  return (
    <form
      aria-label={block ? `Edit ${block.title}` : `New ${oneOf(kind)}`}
      className="grid gap-4.5 rounded-panel bg-panel p-5 sm:p-6"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 className="text-xl font-bold wrap-anywhere">
          {block ? (isLocation ? (group?.title ?? block.title) : block.title) : `New ${oneOf(kind)}`}
        </h2>
        {block?.code && <Tag>{block.code}</Tag>}
        {block?.archived && <Tag accent>Archived</Tag>}
      </div>

      {(isLocation || kind === 'outfit') && !block && (
        <Select label={isLocation ? 'Location' : 'Category'} required {...bind('group')}>
          <option value="">Choose one</option>
          {isLocation && <option value={NEW_LOCATION}>Add a new location</option>}
          {choices.map((g) => (
            <option key={g.slug} value={g.slug}>
              {groupTitle(g)}
            </option>
          ))}
        </Select>
      )}
      {form.group === NEW_LOCATION && !block && <Field label="Name of the new location" maxLength={150} required {...bind('newGroup')} />}
      {kind === 'outfit' && group && <p className="text-[15px] text-muted">{groupTitle(group)}</p>}

      <Field label={isLocation ? 'Variant' : 'Name'} maxLength={150} required {...bind('title')} />
      {!isLocation && <Field label="Description" maxLength={1000} {...bind('description')} />}

      {isLocation ? (
        <>
          <TextArea label="Setting" rows={5} required {...bind('setting')} />
          <TextArea label="Lighting" rows={4} required {...bind('lighting')} />
          <TextArea label="Color grade" rows={3} required {...bind('colorGrade')} />
        </>
      ) : (
        <TextArea
          label="Tags"
          rows={kind === 'outfit' ? 8 : 4}
          hint={kind === 'outfit' ? 'Clothes and accessories only. The chosen background sets the place and light.' : undefined}
          required
          {...bind('tags')}
        />
      )}
      {kind === 'outfit' && (
        <div className="grid gap-4.5 sm:grid-cols-2">
          <Field label="Hair tags" hint="Used only when the character has no hair set." {...bind('hairTags')} />
          <Field label="Eye tags" hint="Used only when the character has no eyes set." {...bind('eyeTags')} />
        </div>
      )}
      {kind === 'shot' && (
        <>
          <div className="grid grid-cols-2 gap-4.5">
            <Field label="Width in pixels" type="number" min={64} max={4096} required {...bind('width')} />
            <Field label="Height in pixels" type="number" min={64} max={4096} required {...bind('height')} />
          </div>
          <div className="grid gap-4.5 sm:grid-cols-3">
            <Select label="Suggested pose" required {...bind('pose')}>
              <option value="">Choose one</option>
              {codes('pose', form.pose)}
            </Select>
            <Select label="Suggested gesture" required {...bind('gesture')}>
              <option value="">Choose one</option>
              {codes('gesture', form.gesture)}
            </Select>
            <Select label="Suggested expression" {...bind('expression')}>
              <option value="">Shot shows its own</option>
              {codes('expression', form.expression)}
            </Select>
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              className="size-5 accent-accent"
              checked={form.plainBackground}
              onChange={(event) => change({ plainBackground: event.target.checked })}
            />
            Uses its own plain background, so the chosen one is left out
          </label>
          <Field label="Tip shown in the builder" {...bind('note')} />
        </>
      )}

      {block && (
        <p className="text-[15px] text-muted">
          {block.usedBy === 0
            ? 'Not used in any saved prompt.'
            : `Used in ${block.usedBy} saved ${block.usedBy === 1 ? 'prompt' : 'prompts'}. Saving changes ${block.usedBy === 1 ? 'it' : 'them'} too.`}
        </p>
      )}
      {(save.error || archive.error) && <ErrorNote>{errorMessage(save.error ?? archive.error)}</ErrorNote>}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" variant="primary" disabled={save.isPending || isStale}>
          {block ? 'Save changes' : `Add ${oneOf(kind)}`}
        </Button>
        {isStale && <Button onClick={onReload}>Load the new version</Button>}
        {block &&
          (block.archived ? (
            <Button onClick={() => archive.mutate(false)} disabled={archive.isPending}>
              Restore part
            </Button>
          ) : (
            <Button onClick={() => setAskArchive(true)}>Archive part</Button>
          ))}
        <span role="status" className="text-sm text-success">
          {message}
        </span>
      </div>
      {askArchive && block && (
        <ConfirmDialog
          title={`Archive ${isLocation ? `${group?.title}, ${block.title}` : block.title}?`}
          confirm="Archive part"
          cancel="Keep part"
          busy={archive.isPending}
          error={archive.error ? errorMessage(archive.error) : undefined}
          onConfirm={() => archive.mutate(true, { onSuccess: () => setAskArchive(false) })}
          onClose={() => setAskArchive(false)}
        >
          It can't be added to prompts any more. Prompts that already use it keep it. Changes you made here and did not save are lost.
        </ConfirmDialog>
      )}
    </form>
  );
}

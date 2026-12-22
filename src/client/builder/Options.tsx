import { useDeferredValue, useId, useMemo, useState } from 'react';
import type { Block, Gender } from '../../shared/content';
import type { Slot } from '../../shared/selection';
import { imageUrl } from '../api';
import type { Library } from '../api/queries';
import { Button, inputClass, Tag } from '../ui/controls';
import { describe, SLOT_NAMES } from './labels';

interface Props {
  library: Library;
  slot: Slot;
  gender: Gender;
  selected: string | undefined;
  onChoose: (slug: string) => void;
  onClear: () => void;
  /** Extra control beside the title, used on phones for the lock. */
  action?: React.ReactNode;
}

export function Options({ library: { catalog, image }, slot, gender, selected, onChoose, onClear, action }: Props) {
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const all = useMemo(() => {
    const options: Block[] = catalog.options(slot, gender);
    const current = catalog.get(slot, selected);
    // An archived part is no longer on offer, but a prompt that uses it still shows it.
    const list = current && !options.includes(current) ? [current, ...options] : options;
    return list.map((block) => ({ block, ...describe(block, catalog) }));
  }, [catalog, slot, gender, selected]);
  const words = deferred.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.filter(({ block, title, detail }) => {
    const text = `${title} ${detail} ${block.description} ${block.code ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const name = useId();
  const current = catalog.get(slot, selected);
  const note = current?.kind === 'shot' ? current.payload.note : null;

  return (
    <section aria-label={`${SLOT_NAMES[slot]} options`} className="min-w-0">
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="text-2xl leading-tight font-bold lg:text-[28px]">{SLOT_NAMES[slot]}</h1>
        <span role="status" className="text-muted">
          {shown.length === 1 ? '1 option' : `${shown.length} options`}
        </span>
        <span className="ml-auto flex gap-2">
          {current && <Button onClick={onClear}>Clear</Button>}
          {action}
        </span>
        <input
          type="search"
          aria-label={`Search ${SLOT_NAMES[slot].toLowerCase()} options`}
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className={`${inputClass} bg-panel lg:w-56`}
        />
      </div>
      {note && (
        <p className="mb-4 rounded-control bg-panel px-4 py-3 text-[15px]">
          <strong>Tip:</strong> {note}
        </p>
      )}
      <div role="radiogroup" aria-label={SLOT_NAMES[slot]} className="grid grid-cols-[repeat(auto-fill,minmax(138px,1fr))] gap-3">
        {shown.map(({ block, title, detail }) => {
          const picture = block.kind === 'background' ? image(block.slug) : undefined;
          return (
            <label
              key={block.slug}
              className="relative flex cursor-pointer flex-col overflow-hidden rounded-[10px] bg-panel has-checked:ring-3 has-checked:ring-accent has-focus-visible:outline-3 has-focus-visible:outline-offset-4 has-focus-visible:outline-accent"
            >
              <input
                type="radio"
                name={name}
                value={block.slug}
                checked={block.slug === selected}
                onChange={() => onChoose(block.slug)}
                className="absolute top-2.5 right-2.5 size-5 accent-accent focus-visible:outline-none"
              />
              {block.kind === 'background' &&
                (picture ? (
                  <img
                    src={imageUrl(picture)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    width={picture.width}
                    height={picture.height}
                    className="h-[150px] w-full bg-raised object-cover"
                    // A missing file leaves the plain area behind.
                    onError={(event) => (event.currentTarget.style.visibility = 'hidden')}
                  />
                ) : (
                  <span className="flex h-[150px] items-center justify-center bg-raised text-sm text-muted">No image</span>
                ))}
              {block.kind === 'shot' && <Frame width={block.payload.width} height={block.payload.height} />}
              <span className="block px-3 pt-2.5 pb-3">
                <span className={`block text-[15px] leading-snug font-bold ${block.kind === 'background' ? '' : 'pr-6'}`}>{title}</span>
                <span className="block text-sm leading-snug text-muted">{detail}</span>
                {'archived' in block && !!block.archived && (
                  <span className="mt-2 block">
                    <Tag>Archived</Tag>
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
      {!shown.length && (
        <div className="py-12 text-center">
          <p className="mb-3">No options match “{deferred}”.</p>
          <Button onClick={() => setQuery('')}>Clear search</Button>
        </div>
      )}
    </section>
  );
}

/** The outline of the picture this shot is made for. */
function Frame({ width, height }: { width: number; height: number }) {
  const scale = 40 / Math.max(width, height);
  return (
    <span aria-hidden="true" className="flex h-[54px] items-center px-3 pt-3">
      <span className="block rounded-[3px] border-2 border-muted" style={{ width: width * scale, height: height * scale }} />
    </span>
  );
}

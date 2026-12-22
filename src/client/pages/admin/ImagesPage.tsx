import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { AdminContent, AssignImageInput, ContentImage } from '../../../shared/api';
import { api, errorMessage, imageUrl, isDemo } from '../../api';
import { useAdminContent, useAdminImages } from '../../api/queries';
import { Button, ConfirmDialog, ErrorNote, LoadFailed, Loading, Modal, Select, Tag } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { PageHead } from '../../ui/Layout';
import { type Crop, drawCrop, toWebp, WHOLE } from './crop';

/** Backgrounds by location, as choices for a select, and their full names. */
function useBackgrounds(content: AdminContent | undefined) {
  return useMemo(() => {
    const names = new Map<string, string>();
    const options: ReactNode[] = [];
    for (const group of content?.groups ?? []) {
      const variants = content!.blocks.filter((b) => b.group === group.slug && b.kind === 'background');
      if (!variants.length) continue;
      for (const v of variants) names.set(v.slug, `${group.title}, ${v.title}`);
      options.push(
        <optgroup key={group.slug} label={group.title}>
          {variants.map((v) => (
            <option key={v.slug} value={v.slug}>
              {group.title}, {v.title}
              {v.archived ? ' (archived)' : ''}
            </option>
          ))}
        </optgroup>,
      );
    }
    return { names, options };
  }, [content]);
}

export function ImagesPage() {
  const images = useAdminImages();
  const content = useAdminContent();
  const client = useQueryClient();
  const { names, options } = useBackgrounds(content.data);
  const [showAssigned, setShowAssigned] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [deleting, setDeleting] = useState<ContentImage | null>(null);
  const [note, setNote] = useState<{ text: string; undo?: { id: number; block: string | null } } | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    void client.invalidateQueries({ queryKey: ['content'] });
    await client.invalidateQueries({ queryKey: ['admin', 'images'] });
  };
  const assign = useMutation({
    mutationFn: ({ image, ...input }: AssignImageInput & { image: Pick<ContentImage, 'id' | 'block'> }) => api.admin.assignImage(image.id, input),
    onSuccess: async (result, { image, isPrimary }) => {
      await refresh();
      const place = result.block && names.get(result.block);
      setNote({
        text: isPrimary ? `Main image of ${place} changed.` : place ? `Assigned to ${place}.` : 'No longer assigned.',
        ...(isPrimary ? {} : { undo: { id: image.id, block: image.block } }),
      });
    },
  });
  const remove = useMutation({
    mutationFn: (image: ContentImage) => api.admin.deleteImage(image.id),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
      setNote({ text: 'Image deleted.' });
    },
  });

  const failed = (!images.data && images.error) || (!content.data && content.error);
  const assigned = images.data?.filter((i) => i.block) ?? [];
  const unassigned = images.data?.filter((i) => !i.block) ?? [];
  const shown = showAssigned ? assigned : unassigned;
  return (
    <>
      <PageHead title="Images" text="Assign an image to a background to show it in the builder.">
        {isDemo ? (
          <p className="text-[15px] text-muted">Uploads are turned off in the demo.</p>
        ) : (
          <Button variant="primary" onClick={() => picker.current?.click()}>
            <Icon name="plus" />
            Upload image
          </Button>
        )}
        <input
          ref={picker}
          type="file"
          accept="image/*"
          aria-label="Image file"
          hidden
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            // The same file can be picked again.
            event.target.value = '';
          }}
        />
      </PageHead>
      {failed ? (
        <LoadFailed
          message={errorMessage(failed)}
          onRetry={() => {
            void images.refetch();
            void content.refetch();
          }}
        />
      ) : !images.data || !content.data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Filter images" className="flex flex-wrap gap-2">
              {[false, true].map((value) => (
                <Button
                  key={String(value)}
                  aria-pressed={showAssigned === value}
                  onClick={() => setShowAssigned(value)}
                  className={showAssigned === value ? 'bg-raised font-bold!' : ''}
                >
                  {value ? `Assigned (${assigned.length})` : `Unassigned (${unassigned.length})`}
                </Button>
              ))}
            </div>
            <p role="status" className="ml-2 text-sm text-success">
              {note?.text}
            </p>
            {note?.undo && (
              <Button variant="plain" onClick={() => assign.mutate({ image: { id: note.undo!.id, block: null }, block: note.undo!.block })}>
                Undo
              </Button>
            )}
          </div>
          {assign.error && (
            <div className="mb-5">
              <ErrorNote>{errorMessage(assign.error)}</ErrorNote>
            </div>
          )}
          {shown.length ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] gap-4">
              {shown.map((image, index) => (
                <li key={image.id} className="flex flex-col overflow-hidden rounded-panel bg-panel">
                  <img
                    src={imageUrl(image)}
                    alt={`${image.block ? names.get(image.block) : 'Unassigned image'} ${index + 1}`}
                    loading="lazy"
                    decoding="async"
                    className="h-[190px] w-full bg-raised object-cover"
                  />
                  <div className="grid flex-1 content-start gap-3 p-3">
                    <Select
                      label="Background"
                      value={image.block ?? ''}
                      disabled={assign.isPending}
                      onChange={(event) => assign.mutate({ image, block: event.target.value || null })}
                    >
                      <option value="">{image.block ? 'Remove from background' : 'Choose a background'}</option>
                      {options}
                    </Select>
                    <div className="flex flex-wrap items-center gap-2">
                      {image.isPrimary && <Tag accent>Main image</Tag>}
                      {image.block && !image.isPrimary && (
                        <Button onClick={() => assign.mutate({ image, block: image.block, isPrimary: true })} disabled={assign.isPending}>
                          Make main image
                        </Button>
                      )}
                      {image.source === 'upload' && (
                        <Button variant="plain" onClick={() => setDeleting(image)}>
                          Delete
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">{showAssigned ? 'No image is assigned yet.' : 'Every image is assigned.'}</p>
          )}
        </>
      )}
      {file && (
        <UploadDialog
          file={file}
          onClose={() => setFile(null)}
          onUploaded={async () => {
            await refresh();
            setFile(null);
            setShowAssigned(false);
            setNote({ text: 'Image uploaded. It is the last one below.' });
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this image?"
          confirm="Delete image"
          cancel="Keep image"
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutate(deleting)}
          onClose={() => setDeleting(null)}
        >
          {deleting.block ? `It disappears from ${names.get(deleting.block)}.` : 'It is not used by any background.'}
        </ConfirmDialog>
      )}
    </>
  );
}

function UploadDialog({ file, onClose, onUploaded }: { file: File; onClose: () => void; onUploaded: () => Promise<void> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [crop, setCrop] = useState<Crop>(WHOLE);

  useEffect(() => {
    let gone = false;
    createImageBitmap(file).then(
      (bitmap) => (gone ? bitmap.close() : setImage(bitmap)),
      () => !gone && setUnreadable(true),
    );
    return () => {
      gone = true;
    };
  }, [file]);
  useEffect(() => {
    if (image && canvas.current) drawCrop(canvas.current, image, crop);
  }, [image, crop]);

  const upload = useMutation({
    mutationFn: async () => {
      const blob = await toWebp(canvas.current!);
      if (!blob) throw new Error('webp');
      return api.admin.uploadImage(blob);
    },
    onSuccess: onUploaded,
  });
  const error = unreadable
    ? "This file can't be read as an image. Choose a JPG, PNG or WebP file."
    : upload.error?.message === 'webp'
      ? "This browser can't prepare the image. Use a recent Chrome, Edge or Firefox."
      : upload.error && errorMessage(upload.error);
  const slider = (label: string, key: keyof Crop, min: number, max: number) => (
    <label className="grid gap-1 text-sm font-medium">
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step={0.01}
        value={crop[key]}
        onChange={(event) => setCrop({ ...crop, [key]: Number(event.target.value) })}
        className="h-11 w-full accent-accent"
      />
    </label>
  );
  return (
    <Modal title="Upload image" onClose={onClose}>
      <p className="mb-4 text-muted">Choose the part to show. Use scenery without people, because it stands for a background.</p>
      {!unreadable && (
        <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-4">
          <canvas ref={canvas} role="img" aria-label="Preview of the card image" className="aspect-[4/5] w-full rounded-control bg-raised" />
          <div className="grid content-start gap-1">
            {slider('Zoom', 'zoom', 1, 5)}
            {slider('Left to right', 'x', 0, 1)}
            {slider('Top to bottom', 'y', 0, 1)}
          </div>
        </div>
      )}
      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2.5">
        <Button variant="primary" onClick={() => upload.mutate()} disabled={!image || upload.isPending}>
          {upload.isPending ? 'Uploading…' : 'Upload image'}
        </Button>
        <Button data-start onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}

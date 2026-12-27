import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { type AssembledPrompt, type PromptSection, sectionText } from '../../shared/assemble';
import { countPrompt } from '../../shared/clip/tokenizer';
import { joinTags } from '../../shared/tags';
import { useTokenizer } from '../api/queries';
import { COPY_FAILED, copyText } from '../copy';
import { Button, ConfirmDialog, ErrorNote, Field, Tag, TextArea } from '../ui/controls';
import { Icon } from '../ui/Icon';
import type { Draft } from './draft';
import { SECTION_NAMES } from './labels';

export interface PanelProps {
  draft: Draft;
  prompt: AssembledPrompt;
  size: string | null;
  suggestedTitle: string;
  changed: boolean;
  isNew: boolean;
  onChange: (changes: Partial<Draft>) => void;
  onDiscard: () => void;
  onUseInGenerator?: () => void;
}

export function CopyAndSave({ text, saveLabel, copyLabel, save }: { text: string; saveLabel: string; copyLabel: string; save: SaveState }) {
  const copy = useMutation({
    mutationFn: async (copied: string) => {
      if (!(await copyText(copied))) throw new Error('copy');
    },
  });
  // Another action or a change of the text makes the old message wrong.
  const copied = copy.submittedAt > save.savedAt && copy.variables === text;
  return (
    <>
      <div className="flex flex-wrap gap-2.5">
        <Button variant="primary" className="flex-1 whitespace-nowrap" onClick={() => copy.mutate(text)}>
          <Icon name="copy" />
          {copyLabel}
        </Button>
        <Button className="flex-1 whitespace-nowrap" onClick={save.run} disabled={save.pending || !save.possible}>
          {save.pending ? 'Saving…' : saveLabel}
        </Button>
      </div>
      <p role="status" className={`mt-1.5 min-h-6 text-sm ${copied && copy.isError ? 'text-error' : 'text-success'}`}>
        {copied && copy.isSuccess && 'Prompt copied.'}
        {copied && copy.isError && COPY_FAILED}
        {!copied && save.savedAt > 0 && !save.possible && 'Prompt saved.'}
      </p>
      {save.error && (
        <div className="mb-3">
          <ErrorNote>{save.error}</ErrorNote>
        </div>
      )}
    </>
  );
}
export interface SaveState {
  run: () => void;
  pending: boolean;
  /** There is something to save. */
  possible: boolean;
  savedAt: number;
  error: string | null;
}

export function PromptDetails({ draft, prompt, size, suggestedTitle, changed, isNew, onChange, onDiscard, onUseInGenerator }: PanelProps) {
  const tokenizer = useTokenizer();
  const [asking, setAsking] = useState<'automatic' | 'discard' | null>(null);
  const isCustom = draft.customText !== null;
  const count = (text: string) => {
    if (!tokenizer.data) return tokenizer.isError ? 'token count unavailable' : 'counting tokens…';
    const { tokens, chunks } = countPrompt(tokenizer.data, text);
    return `${tokens} tokens, ${chunks} ${chunks === 1 ? 'chunk' : 'chunks'}`;
  };
  // Each side of BREAK is counted on its own, just as Stable Diffusion reads it.
  const [customSubject = '', ...customScene] = (draft.customText ?? '').split(/\bBREAK\b/);
  const subjectText = isCustom ? customSubject : sectionText(prompt.subject);
  const sceneText = isCustom ? customScene.join(' ') : sectionText(prompt.scene);

  return (
    <div className="grid gap-3">
      <Field
        label="Prompt name"
        value={draft.title}
        placeholder={suggestedTitle}
        maxLength={150}
        onChange={(event) => onChange({ title: event.target.value })}
      />
      <div className="flex justify-between gap-3 text-sm text-muted">
        <span>Character: {count(subjectText)}</span>
        {size && <span className="whitespace-nowrap">{size}</span>}
      </div>

      {isCustom ? (
        <>
          <div className="flex flex-wrap items-center gap-2.5">
            <Tag accent>Custom</Tag>
            <span className="text-sm text-muted">Your text is kept as is. Choosing other parts won't change it.</span>
          </div>
          <TextArea
            label="Prompt text"
            rows={16}
            maxLength={20_000}
            value={draft.customText ?? ''}
            onChange={(event) => onChange({ customText: event.target.value })}
          />
          {sceneText.trim() && <p className="text-sm text-muted">Background: {count(sceneText)}</p>}
          <Button className="justify-self-start" onClick={() => setAsking('automatic')}>
            Go back to automatic
          </Button>
        </>
      ) : (
        <div>
          <Sections sections={prompt.subject} />
          {prompt.expressionIgnored && <Notice>This shot shows several expressions of its own, so your expression is left out.</Notice>}
          {prompt.backgroundIgnored && <Notice>This shot uses a plain background, so your background is left out.</Notice>}
          {prompt.scene.length > 0 && (
            <>
              <div className="my-2 flex items-center gap-3 font-mono text-sm font-medium text-accent before:h-px before:flex-1 before:bg-accent after:h-px after:flex-1 after:bg-accent">
                BREAK
              </div>
              <p className="text-sm text-muted">Background: {count(sceneText)}</p>
              <Sections sections={prompt.scene} />
            </>
          )}
        </div>
      )}

      <TextArea
        label="Negative prompt"
        rows={2}
        maxLength={4000}
        value={draft.negativePrompt}
        onChange={(event) => onChange({ negativePrompt: event.target.value })}
      />
      <div className="flex flex-wrap gap-x-5">
        {!isCustom && (
          <button type="button" className="min-h-11 cursor-pointer text-[15px] font-medium text-accent" onClick={() => onChange({ customText: prompt.text })}>
            Edit text by hand
          </button>
        )}
        {onUseInGenerator && (
          <button type="button" className="min-h-11 cursor-pointer text-[15px] font-medium text-accent" onClick={onUseInGenerator}>
            Use in generator
          </button>
        )}
        {changed && (
          <button type="button" className="min-h-11 cursor-pointer text-[15px] font-medium text-accent" onClick={() => setAsking('discard')}>
            {isNew ? 'Start over' : 'Undo changes'}
          </button>
        )}
      </div>

      {asking === 'automatic' && (
        <ConfirmDialog
          title="Go back to automatic?"
          confirm="Use chosen parts"
          cancel="Keep my text"
          onClose={() => setAsking(null)}
          onConfirm={() => {
            onChange({ customText: null });
            setAsking(null);
          }}
        >
          The prompt is built from the chosen parts again. The text you edited is lost.
        </ConfirmDialog>
      )}
      {asking === 'discard' && (
        <ConfirmDialog
          title={isNew ? 'Start over?' : 'Undo your changes?'}
          confirm={isNew ? 'Clear everything' : 'Undo changes'}
          cancel="Keep editing"
          onClose={() => setAsking(null)}
          onConfirm={() => {
            onDiscard();
            setAsking(null);
          }}
        >
          {isNew ? 'All chosen parts and text are cleared.' : 'The prompt goes back to the last saved version.'}
        </ConfirmDialog>
      )}
    </div>
  );
}

const Notice = ({ children }: { children: React.ReactNode }) => <p className="my-2 rounded-control bg-raised px-3 py-2 text-sm">{children}</p>;

function Sections({ sections }: { sections: PromptSection[] }) {
  return sections.map(({ id, tags }) => (
    <div key={id} className="py-2">
      <div className="text-[13px] font-medium text-muted">{SECTION_NAMES[id]}</div>
      <div className="font-mono text-[13.5px] leading-relaxed wrap-anywhere">{joinTags(tags)}</div>
    </div>
  ));
}

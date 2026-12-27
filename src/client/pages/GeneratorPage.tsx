import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { Me, SavedPrompt } from '../../shared/api';
import { countPrompt, type Tokenizer } from '../../shared/clip/tokenizer';
import {
  buildZip,
  decodeUtf8Strict,
  formatClothesJson,
  formatOutputText,
  formatTemplatesJson,
  generatePrompts,
  type GenerationPlan,
  isValidSlotName,
  parseCharactersText,
  parseClothesJson,
  parseColorsText,
  parseSeed,
  parseTemplatesJson,
  type PlannedOutput,
  promptToTemplate,
  requiredVariables,
  summarizeTemplates,
  validateTemplate,
} from '../../shared/generator';
import { slugify } from '../../shared/slug';
import { danbooruTag } from '../../shared/tags';
import { type Library, useCharacters, useLibrary, usePrompts, useTokenizer } from '../api/queries';
import { COPY_FAILED, copyText } from '../copy';
import {
  EMPTY_GENERATOR_STATE,
  EXAMPLE_GENERATOR_STATE,
  type GeneratorRouteState,
  type GeneratorState,
  isGeneratorEmpty,
  readGeneratorState,
  writeGeneratorState,
} from '../generator/storage';
import { Button, ConfirmDialog, ErrorNote, Field, inputClass, Modal, Tag, TextArea } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Page, PageHead } from '../ui/Layout';

type Tab = 'characters' | 'templates' | 'variables';

const TABS: { id: Tab; label: string }[] = [
  { id: 'characters', label: 'Characters' },
  { id: 'templates', label: 'Templates' },
  { id: 'variables', label: 'Colors & Clothes' },
];

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadText(text: string, fileName: string, mime = 'text/plain;charset=utf-8') {
  downloadBlob(new Blob([text], { type: mime }), fileName);
}

function randomSeed(): string {
  const bytes = new BigInt64Array(1);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    const val = bytes[0]! & 0x7fff_ffff_ffff_ffffn;
    return val.toString();
  }
  return String(Math.floor(Math.random() * Number.MAX_SAFE_INTEGER));
}

function uniqueTemplateName(desired: string, existing: Record<string, string>): string {
  const base = desired.trim() || 'template';
  if (!Object.hasOwn(existing, base)) return base;
  let index = 2;
  while (Object.hasOwn(existing, `${base}_${index}`)) index += 1;
  return `${base}_${index}`;
}

function convertSavedPrompt(prompt: SavedPrompt, library: Library | undefined): string {
  const parts = library?.catalog.parts({ parts: prompt.parts, locked: [], chosen: [] });
  return promptToTemplate({
    mode: prompt.mode,
    customText: prompt.customText,
    positivePrompt: prompt.positivePrompt,
    character: prompt.character,
    parts,
    extraTags: prompt.extraTags,
  });
}

function FileUploadButton({
  label,
  inputLabel,
  accept,
  onText,
  onError,
}: {
  label: string;
  inputLabel: string;
  accept: string;
  onText: (text: string, fileName: string) => void;
  onError: (message: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        aria-label={inputLabel}
        accept={accept}
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const text = decodeUtf8Strict(bytes, file.name);
            onText(text, file.name);
          } catch (error) {
            onError(error instanceof Error ? error.message : String(error));
          }
        }}
      />
      <Button onClick={() => inputRef.current?.click()}>
        <Icon name="upload" size={16} />
        {label}
      </Button>
    </>
  );
}

type ConfirmAction =
  | { kind: 'example' }
  | { kind: 'clear' }
  | { kind: 'delete-template'; name: string }
  | { kind: 'delete-slot'; slot: string };

export function GeneratorPage({ me }: { me: Me }) {
  const location = useLocation();
  const navigate = useNavigate();
  const incoming = (location.state as GeneratorRouteState | null)?.addTemplate;

  const [state, setState] = useState<GeneratorState>(() => readGeneratorState(me.id));
  const [tab, setTab] = useState<Tab>(() => (incoming ? 'templates' : 'characters'));
  const [rawTemplates, setRawTemplates] = useState(false);
  const [rawClothes, setRawClothes] = useState(false);
  const [addingTemplate, setAddingTemplate] = useState<{ name: string; prompt: string; originalName: string | null } | null>(() =>
    incoming ? { name: incoming.name, prompt: incoming.prompt, originalName: null } : null,
  );
  const [editingSlot, setEditingSlot] = useState<{ slot: string; valuesText: string; originalSlot: string | null } | null>(null);
  const [pickingPrompt, setPickingPrompt] = useState(false);
  const [pickingOutfitGroup, setPickingOutfitGroup] = useState(false);
  const [confirming, setConfirming] = useState<ConfirmAction | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [plan, setPlan] = useState<GenerationPlan | null>(null);
  const [planWasDryRun, setPlanWasDryRun] = useState(false);
  const [notice, setNotice] = useState('');
  const seedId = useId();

  useEffect(() => {
    if (incoming) {
      void navigate('/generator', { replace: true, state: null });
    }
  }, [incoming, navigate]);

  const charactersQuery = useCharacters();
  const promptsQuery = usePrompts();
  const { library } = useLibrary();
  const tokenizer = useTokenizer();

  const update = (changes: Partial<GeneratorState>, status = '') => {
    setState((prev) => {
      const next = { ...prev, ...changes };
      writeGeneratorState(me.id, next);
      return next;
    });
    setImportError(null);
    setGenError(null);
    if (status) setNotice(status);
  };

  const isEmpty = useMemo(() => isGeneratorEmpty(state), [state]);

  const seedError = useMemo(() => {
    if (!state.seed.trim()) return undefined;
    try {
      parseSeed(state.seed);
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, [state.seed]);

  const characterPreview = useMemo(() => {
    if (!state.charactersText.trim()) return { characters: [] as string[], count: 0, warnings: [] as string[], error: null as string | null };
    try {
      const parsed = parseCharactersText(state.charactersText);
      return { characters: parsed.characters, count: parsed.characters.length, warnings: parsed.warnings, error: null };
    } catch (error) {
      return { characters: [], count: 0, warnings: [], error: error instanceof Error ? error.message : String(error) };
    }
  }, [state.charactersText]);

  const templatesPreview = useMemo(() => {
    try {
      const map = parseTemplatesJson(state.templatesJson);
      const summaries = summarizeTemplates(map);
      return { map, summaries, error: null as string | null };
    } catch (error) {
      return { map: null, summaries: [], error: error instanceof Error ? error.message : String(error) };
    }
  }, [state.templatesJson]);

  const colorPreview = useMemo(() => {
    if (!state.colorsText.trim()) return { count: 0, warnings: [] as string[], error: null as string | null };
    try {
      const parsed = parseColorsText(state.colorsText);
      return { count: parsed.colors.length, warnings: parsed.warnings, error: null };
    } catch (error) {
      return { count: 0, warnings: [], error: error instanceof Error ? error.message : String(error) };
    }
  }, [state.colorsText]);

  const clothesPreview = useMemo(() => {
    try {
      const parsed = parseClothesJson(state.clothesJson);
      return { map: parsed.clothes, warnings: parsed.warnings, error: null as string | null };
    } catch (error) {
      return { map: null, warnings: [], error: error instanceof Error ? error.message : String(error) };
    }
  }, [state.clothesJson]);

  const allTemplateNames = useMemo(() => (templatesPreview.map ? Object.keys(templatesPreview.map) : []), [templatesPreview.map]);

  const activeSelection = useMemo(() => {
    if (!templatesPreview.map) return [];
    if (state.selectedTemplates === null) return allTemplateNames;
    return state.selectedTemplates.filter((name) => Object.hasOwn(templatesPreview.map!, name));
  }, [allTemplateNames, state.selectedTemplates, templatesPreview.map]);

  const required = useMemo(() => {
    if (!templatesPreview.map || allTemplateNames.length === 0 || activeSelection.length === 0) return null;
    try {
      return requiredVariables(templatesPreview.map, activeSelection, true);
    } catch {
      return null;
    }
  }, [activeSelection, allTemplateNames.length, templatesPreview.map]);

  const outfitGroups = useMemo(() => {
    if (!library) return [];
    const grouped = new Map<string, { slug: string; slotName: string; label: string; tags: string[] }>();
    for (const gender of ['female', 'male'] as const) {
      for (const outfit of library.catalog.options('outfit', gender)) {
        const group = library.catalog.group(outfit);
        if (!group) continue;
        let entry = grouped.get(group.slug);
        if (!entry) {
          const rawSlot = group.slug.split('/').pop() || slugify(group.title) || 'outfit';
          const slotName = gender === 'male' ? `${rawSlot}-male` : rawSlot;
          entry = {
            slug: group.slug,
            slotName,
            label: `${group.title} (${gender})`,
            tags: [],
          };
          grouped.set(group.slug, entry);
        }
        if (outfit.payload.tags.trim()) entry.tags.push(outfit.payload.tags.trim());
      }
    }
    return [...grouped.values()].filter((g) => g.tags.length > 0);
  }, [library]);

  const isTemplateChecked = (name: string) =>
    state.selectedTemplates === null ? true : state.selectedTemplates.includes(name);

  const toggleTemplate = (name: string) => {
    const current = state.selectedTemplates === null ? allTemplateNames : activeSelection;
    const exists = current.includes(name);
    const nextList = exists ? current.filter((item) => item !== name) : [...current, name];
    const normalized = nextList.length === allTemplateNames.length ? null : nextList;
    update({ selectedTemplates: normalized });
  };

  const handleLoadSavedCharacters = () => {
    const saved = charactersQuery.data ?? [];
    if (!saved.length) {
      setNotice('No saved characters to load.');
      return;
    }
    const existing = new Set(characterPreview.characters);
    const freshLines = saved
      .map((c) => (c.tag.trim() ? danbooruTag(c.tag) : c.name.trim()))
      .filter((line) => line.length > 0 && !existing.has(line));

    if (freshLines.length === 0) {
      setNotice('All saved characters are already in the list.');
      return;
    }
    const current = state.charactersText.trim();
    const combined = current ? `${current}\n${freshLines.join('\n')}` : freshLines.join('\n');
    update(
      { charactersText: combined },
      `Added ${freshLines.length} saved ${freshLines.length === 1 ? 'character' : 'characters'}.`,
    );
  };

  const handleSaveTemplateModal = (name: string, prompt: string, originalName: string | null) => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const baseMap = templatesPreview.map ?? {};
    const nextMap: Record<string, string> = {};
    let placed = false;
    for (const [key, value] of Object.entries(baseMap)) {
      if (originalName !== null && key === originalName) {
        nextMap[trimmedName] = prompt;
        placed = true;
      } else if (key !== trimmedName) {
        nextMap[key] = value;
      }
    }
    if (!placed) nextMap[trimmedName] = prompt;

    let nextSelected: string[] | null = state.selectedTemplates;
    if (nextSelected !== null) {
      if (originalName && originalName !== trimmedName) {
        nextSelected = nextSelected.map((item) => (item === originalName ? trimmedName : item));
      } else if (originalName === null && !nextSelected.includes(trimmedName)) {
        nextSelected = [...nextSelected, trimmedName];
      }
    }
    update({ templatesJson: formatTemplatesJson(nextMap), selectedTemplates: nextSelected }, `Saved template “${trimmedName}”.`);
    setAddingTemplate(null);
  };

  const handleDeleteTemplate = (name: string) => {
    if (!templatesPreview.map) return;
    const nextMap = { ...templatesPreview.map };
    delete nextMap[name];
    const remainingNames = Object.keys(nextMap);
    const nextSelected =
      state.selectedTemplates === null
        ? null
        : state.selectedTemplates.filter((item) => item !== name && remainingNames.includes(item));
    update(
      {
        templatesJson: formatTemplatesJson(nextMap),
        selectedTemplates: nextSelected,
      },
      `Deleted template “${name}”.`,
    );
    setConfirming(null);
  };

  const handleSaveClothesSlot = (slot: string, values: string[], originalSlot: string | null) => {
    const trimmedSlot = slot.trim();
    const baseMap = clothesPreview.map ?? {};
    const nextMap: Record<string, string[]> = {};
    let placed = false;
    for (const [key, existing] of Object.entries(baseMap)) {
      if (originalSlot !== null && key === originalSlot) {
        nextMap[trimmedSlot] = values;
        placed = true;
      } else if (key !== trimmedSlot) {
        nextMap[key] = existing;
      }
    }
    if (!placed) nextMap[trimmedSlot] = values;
    update({ clothesJson: formatClothesJson(nextMap) }, `Saved clothing slot “${trimmedSlot}”.`);
    setEditingSlot(null);
  };

  const handleDeleteClothesSlot = (slot: string) => {
    if (!clothesPreview.map) return;
    const nextMap = { ...clothesPreview.map };
    delete nextMap[slot];
    update({ clothesJson: formatClothesJson(nextMap) }, `Deleted clothing slot “${slot}”.`);
    setConfirming(null);
  };

  const handleBulkAddSavedPrompts = (chosen: SavedPrompt[]) => {
    const nextMap = { ...(templatesPreview.map ?? {}) };
    const addedNames: string[] = [];
    for (const item of chosen) {
      const baseSlug = slugify(item.title).replace(/-/g, '_') || item.title.trim() || 'template';
      const name = uniqueTemplateName(baseSlug, nextMap);
      nextMap[name] = convertSavedPrompt(item, library);
      addedNames.push(name);
    }
    const nextSelected = state.selectedTemplates === null ? null : [...new Set([...state.selectedTemplates, ...addedNames])];
    update(
      { templatesJson: formatTemplatesJson(nextMap), selectedTemplates: nextSelected },
      `Added ${addedNames.length} ${addedNames.length === 1 ? 'template' : 'templates'} from saved prompts.`,
    );
    setPickingPrompt(false);
  };

  const handleGenerate = () => {
    setGenError(null);
    setImportError(null);
    setNotice('');
    try {
      const result = generatePrompts({
        charactersText: state.charactersText,
        templatesJson: state.templatesJson,
        selectedTemplates: state.selectedTemplates === null ? [] : activeSelection,
        requireExplicitSelection: state.selectedTemplates !== null,
        colorsText: state.colorsText,
        clothesJson: state.clothesJson,
        seed: state.seed,
        dryRun: state.dryRun,
      });
      setPlan(result);
      setPlanWasDryRun(state.dryRun);
    } catch (error) {
      setPlan(null);
      setGenError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleDownloadZip = () => {
    if (!plan || plan.outputs.length === 0) return;
    const zipBytes = buildZip(plan.outputs.map((output) => ({ name: output.fileName, content: formatOutputText(output) })));
    downloadBlob(new Blob([new Uint8Array(zipBytes)], { type: 'application/zip' }), 'generated-prompts.zip');
  };

  const handleLoadExampleClick = () => {
    if (isEmpty) {
      setPlan(null);
      update(EXAMPLE_GENERATOR_STATE, 'Loaded example inputs.');
    } else {
      setConfirming({ kind: 'example' });
    }
  };

  const clothesEntries = clothesPreview.map ? Object.entries(clothesPreview.map) : [];
  const missingRequiredSlots = useMemo(() => {
    if (!required || !clothesPreview.map) return [];
    return required.clothesSlots.filter((slot) => !Object.hasOwn(clothesPreview.map!, slot));
  }, [clothesPreview.map, required]);

  const variablesNeedAttention =
    (required?.usesColor && colorPreview.count === 0) || missingRequiredSlots.length > 0 || !!clothesPreview.error;

  const focusTab = (next: Tab) => {
    setTab(next);
    requestAnimationFrame(() => document.getElementById(`generator-tab-${next}`)?.focus());
  };

  return (
    <Page>
      <PageHead
        title="Generator"
        text="Create one prompt per character across your templates, with repeatable random colors and clothes."
      >
        <div className="flex flex-wrap gap-2">
          <Button onClick={handleLoadExampleClick}>Load example</Button>
          {!isEmpty && (
            <Button variant="plain" onClick={() => setConfirming({ kind: 'clear' })}>
              Clear all
            </Button>
          )}
        </div>
      </PageHead>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-panel bg-panel p-4 sm:p-5">
          <div role="tablist" aria-label="Generator inputs" className="flex flex-wrap gap-1 border-b border-divider pb-3">
            {TABS.map(({ id, label }, index) => (
              <button
                key={id}
                id={`generator-tab-${id}`}
                role="tab"
                type="button"
                tabIndex={tab === id ? 0 : -1}
                aria-selected={tab === id}
                aria-controls={`generator-panel-${id}`}
                onClick={() => setTab(id)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight') {
                    event.preventDefault();
                    focusTab(TABS[(index + 1) % TABS.length]!.id);
                  } else if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    focusTab(TABS[(index - 1 + TABS.length) % TABS.length]!.id);
                  } else if (event.key === 'Home') {
                    event.preventDefault();
                    focusTab(TABS[0]!.id);
                  } else if (event.key === 'End') {
                    event.preventDefault();
                    focusTab(TABS[TABS.length - 1]!.id);
                  }
                }}
                className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-3.5 text-[15px] ${
                  tab === id ? 'bg-raised font-bold' : 'font-medium text-muted'
                }`}
              >
                {label}
                {id === 'characters' && characterPreview.count > 0 && <Tag>{characterPreview.count}</Tag>}
                {id === 'templates' && allTemplateNames.length > 0 && <Tag>{allTemplateNames.length}</Tag>}
                {id === 'variables' && variablesNeedAttention && <Tag accent>Needed</Tag>}
              </button>
            ))}
          </div>

          {importError && <ErrorNote>{importError}</ErrorNote>}

          {tab === 'characters' && (
            <div id="generator-panel-characters" role="tabpanel" aria-labelledby="generator-tab-characters" className="grid grid-cols-[minmax(0,1fr)] gap-3">
              <div className="flex flex-wrap gap-2">
                <Button onClick={handleLoadSavedCharacters} disabled={!charactersQuery.data?.length}>
                  <Icon name="plus" size={16} />
                  Add saved characters
                </Button>
                <FileUploadButton
                  label="Import .txt"
                  inputLabel="Import characters file"
                  accept=".txt,text/plain"
                  onText={(text, fileName) => update({ charactersText: text }, `Loaded ${fileName}.`)}
                  onError={setImportError}
                />
                {state.charactersText.trim() && (
                  <Button onClick={() => downloadText(state.charactersText, 'characters.txt')}>
                    <Icon name="download" size={16} />
                    Download .txt
                  </Button>
                )}
              </div>

              <TextArea
                label="Characters (one per line)"
                rows={12}
                placeholder={'# Lines starting with # are ignored\ntsunade \\(naruto\\)\nalice\nbob'}
                hint="Blank lines and # comments are skipped. Duplicate characters are kept and produce a warning."
                value={state.charactersText}
                onChange={(event) => update({ charactersText: event.target.value })}
              />

              {characterPreview.error && <ErrorNote>{characterPreview.error}</ErrorNote>}
              {characterPreview.warnings.length > 0 && (
                <ul className="grid gap-1 rounded-control bg-raised p-3 text-sm text-muted">
                  {characterPreview.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'templates' && (
            <div id="generator-panel-templates" role="tabpanel" aria-labelledby="generator-tab-templates" className="grid grid-cols-[minmax(0,1fr)] gap-3">
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => setAddingTemplate({ name: '', prompt: '{{character}}', originalName: null })}>
                  <Icon name="plus" size={16} />
                  Add template
                </Button>
                <Button onClick={() => setPickingPrompt(true)} disabled={!promptsQuery.data?.length}>
                  From saved prompt
                </Button>
                <FileUploadButton
                  label="Import templates.json"
                  inputLabel="Import templates file"
                  accept=".json,application/json"
                  onText={(text, fileName) => {
                    try {
                      const parsed = parseTemplatesJson(text, fileName);
                      update({ templatesJson: formatTemplatesJson(parsed), selectedTemplates: null }, `Loaded ${fileName}.`);
                    } catch (error) {
                      setImportError(error instanceof Error ? error.message : String(error));
                    }
                  }}
                  onError={setImportError}
                />
                <Button onClick={() => downloadText(state.templatesJson, 'templates.json', 'application/json;charset=utf-8')}>
                  <Icon name="download" size={16} />
                  Download JSON
                </Button>
                <Button variant="plain" onClick={() => setRawTemplates((value) => !value)}>
                  {rawTemplates ? 'Show list' : 'Edit raw JSON'}
                </Button>
              </div>

              {rawTemplates ? (
                <>
                  <TextArea
                    label="templates.json"
                    rows={16}
                    spellCheck={false}
                    hint='Expected shape: { "templates": { "name": { "prompt": "... {{character}} ..." } } }. Unknown keys are ignored.'
                    value={state.templatesJson}
                    onChange={(event) => update({ templatesJson: event.target.value })}
                  />
                  {templatesPreview.error && <ErrorNote>{templatesPreview.error}</ErrorNote>}
                </>
              ) : templatesPreview.error ? (
                <ErrorNote>{templatesPreview.error}</ErrorNote>
              ) : templatesPreview.summaries.length === 0 ? (
                <div className="rounded-control bg-raised p-4 text-sm text-muted">
                  No templates yet. Add one, import a <code className="font-mono">templates.json</code> file, or load the example.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                    <span>
                      {activeSelection.length === allTemplateNames.length
                        ? `All ${allTemplateNames.length} ${allTemplateNames.length === 1 ? 'template' : 'templates'} selected.`
                        : `${activeSelection.length} of ${allTemplateNames.length} ${allTemplateNames.length === 1 ? 'template' : 'templates'} selected.`}
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <Button
                        variant="plain"
                        className="min-h-9 px-2.5 text-sm"
                        disabled={activeSelection.length === allTemplateNames.length}
                        onClick={() => update({ selectedTemplates: null })}
                      >
                        Select all
                      </Button>
                      <Button
                        variant="plain"
                        className="min-h-9 px-2.5 text-sm"
                        disabled={activeSelection.length === 0}
                        onClick={() => update({ selectedTemplates: [] })}
                      >
                        Clear selection
                      </Button>
                    </div>
                  </div>

                  <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
                    {templatesPreview.summaries.map((item) => {
                      const checked = isTemplateChecked(item.name);
                      return (
                        <li key={item.name} className="rounded-control border border-divider bg-ground p-3">
                          <div className="flex flex-wrap items-start gap-3">
                            <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                              <input
                                type="checkbox"
                                className="mt-1 size-5 flex-none accent-accent"
                                checked={checked}
                                onChange={() => toggleTemplate(item.name)}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block font-bold wrap-anywhere">{item.name}</span>
                                <span className="block font-mono text-xs text-muted wrap-anywhere">{item.fileName}</span>
                              </span>
                            </label>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.usesColor && <Tag accent>{'{{color}}'}</Tag>}
                              {item.clothesTokens.map((token) => (
                                <Tag key={token}>{`{{${token}}}`}</Tag>
                              ))}
                              <Button
                                className="min-h-9 px-2.5 text-sm"
                                aria-label={`Edit ${item.name}`}
                                onClick={() => setAddingTemplate({ name: item.name, prompt: item.prompt, originalName: item.name })}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="plain"
                                className="min-h-9 px-2.5 text-sm"
                                aria-label={`Delete ${item.name}`}
                                onClick={() => setConfirming({ kind: 'delete-template', name: item.name })}
                              >
                                Delete
                              </Button>
                            </div>
                          </div>
                          <p className="mt-2 line-clamp-2 font-mono text-xs text-muted wrap-anywhere">{item.prompt}</p>
                          {item.error && <p className="mt-1.5 text-sm text-error">{item.error}</p>}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          )}

          {tab === 'variables' && (
            <div id="generator-panel-variables" role="tabpanel" aria-labelledby="generator-tab-variables" className="grid grid-cols-[minmax(0,1fr)] gap-6">
              <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold">Colors (colors.txt)</h2>
                    {required?.usesColor ? <Tag accent>Required</Tag> : <Tag>Optional</Tag>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <FileUploadButton
                      label="Import .txt"
                      inputLabel="Import colors file"
                      accept=".txt,text/plain"
                      onText={(text, fileName) => update({ colorsText: text }, `Loaded ${fileName}.`)}
                      onError={setImportError}
                    />
                    {state.colorsText.trim() && (
                      <Button onClick={() => downloadText(state.colorsText, 'colors.txt')}>
                        <Icon name="download" size={16} />
                        Download .txt
                      </Button>
                    )}
                  </div>
                </div>
                <TextArea
                  label="One color phrase per line"
                  rows={6}
                  placeholder={'# Duplicate lines weight random selection\nred\nblue\nsoft lavender'}
                  value={state.colorsText}
                  onChange={(event) => update({ colorsText: event.target.value })}
                />
                {colorPreview.count > 0 && (
                  <p className="text-sm text-muted">
                    {colorPreview.count} {colorPreview.count === 1 ? 'color' : 'colors'} loaded.
                  </p>
                )}
                {colorPreview.warnings.length > 0 && (
                  <ul className="grid gap-1 rounded-control bg-raised p-3 text-sm text-muted">
                    {colorPreview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-divider pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold">Clothes (clothes.json)</h2>
                    {required && required.clothesSlots.length > 0 ? (
                      required.clothesSlots.map((slot) => (
                        <Tag key={slot} accent>{`{{clothes.${slot}}}`}</Tag>
                      ))
                    ) : (
                      <Tag>Optional</Tag>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => setEditingSlot({ slot: '', valuesText: '', originalSlot: null })}>
                      <Icon name="plus" size={16} />
                      Add slot
                    </Button>
                    <Button onClick={() => setPickingOutfitGroup(true)} disabled={outfitGroups.length === 0}>
                      From library outfits
                    </Button>
                    <FileUploadButton
                      label="Import .json"
                      inputLabel="Import clothes file"
                      accept=".json,application/json"
                      onText={(text, fileName) => {
                        try {
                          const parsed = parseClothesJson(text, fileName);
                          update({ clothesJson: formatClothesJson(parsed.clothes) }, `Loaded ${fileName}.`);
                        } catch (error) {
                          setImportError(error instanceof Error ? error.message : String(error));
                        }
                      }}
                      onError={setImportError}
                    />
                    <Button onClick={() => downloadText(state.clothesJson, 'clothes.json', 'application/json;charset=utf-8')}>
                      <Icon name="download" size={16} />
                      Download .json
                    </Button>
                    <Button variant="plain" onClick={() => setRawClothes((value) => !value)}>
                      {rawClothes ? 'Show slots' : 'Edit raw JSON'}
                    </Button>
                  </div>
                </div>

                {missingRequiredSlots.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-accent-tint p-3 text-sm">
                    <span>
                      Selected templates need missing clothing {missingRequiredSlots.length === 1 ? 'slot' : 'slots'}:{' '}
                      <strong>{missingRequiredSlots.join(', ')}</strong>.
                    </span>
                    <Button
                      className="min-h-9 px-3 text-sm"
                      onClick={() => setEditingSlot({ slot: missingRequiredSlots[0]!, valuesText: '', originalSlot: null })}
                    >
                      Add “{missingRequiredSlots[0]}”
                    </Button>
                  </div>
                )}

                {rawClothes ? (
                  <>
                    <TextArea
                      label="Clothing slots JSON"
                      rows={8}
                      spellCheck={false}
                      hint="Use {{clothes.slot}} to reuse one choice per line, or {{clothes.slot.random}} for a fresh choice each occurrence."
                      value={state.clothesJson}
                      onChange={(event) => update({ clothesJson: event.target.value })}
                    />
                    {clothesPreview.error && <ErrorNote>{clothesPreview.error}</ErrorNote>}
                  </>
                ) : clothesPreview.error ? (
                  <ErrorNote>{clothesPreview.error}</ErrorNote>
                ) : clothesEntries.length === 0 ? (
                  <div className="rounded-control bg-raised p-4 text-sm text-muted">
                    No clothing slots defined. Add a slot, import from library outfits, or upload a <code className="font-mono">clothes.json</code> file.
                  </div>
                ) : (
                  <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">
                    {clothesEntries.map(([slot, items]) => {
                      const hasBlank = items.length === 0 || items.some((value) => value.trim().length === 0);
                      const isUsed = required?.clothesSlots.includes(slot) ?? false;
                      return (
                        <li key={slot} className="rounded-control border border-divider bg-ground p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold wrap-anywhere">{slot}</span>
                              <Tag accent={isUsed}>{`{{clothes.${slot}}}`}</Tag>
                              <span className="text-sm text-muted">
                                {items.length} {items.length === 1 ? 'phrase' : 'phrases'}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              <Button
                                className="min-h-9 px-2.5 text-sm"
                                aria-label={`Edit slot ${slot}`}
                                onClick={() => setEditingSlot({ slot, valuesText: items.join('\n'), originalSlot: slot })}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="plain"
                                className="min-h-9 px-2.5 text-sm"
                                aria-label={`Delete slot ${slot}`}
                                onClick={() => setConfirming({ kind: 'delete-slot', slot })}
                              >
                                Delete
                              </Button>
                            </div>
                          </div>
                          {items.length > 0 && (
                            <p className="mt-1.5 line-clamp-2 font-mono text-xs text-muted wrap-anywhere">{items.join(' · ')}</p>
                          )}
                          {hasBlank && <p className="mt-1.5 text-sm text-error">Slot must contain at least one phrase and no blank values.</p>}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {clothesPreview.warnings.length > 0 && (
                  <ul className="grid gap-1 rounded-control bg-raised p-3 text-sm text-muted">
                    {clothesPreview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>

        <aside aria-label="Run settings" className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-panel bg-panel p-4 sm:p-5 lg:sticky lg:top-5">
          <h2 className="text-lg font-bold">Run settings</h2>

          <div>
            <label htmlFor={seedId} className="mb-1.5 block text-sm font-medium">
              Seed (optional)
            </label>
            <div className="flex gap-2">
              <input
                id={seedId}
                placeholder="Random every run"
                aria-invalid={seedError ? true : undefined}
                aria-describedby={`${seedId}-note`}
                value={state.seed}
                onChange={(event) => update({ seed: event.target.value })}
                className={`${inputClass} min-w-0 flex-1`}
              />
              <Button onClick={() => update({ seed: randomSeed() })} aria-label="Generate random seed" title="Generate random seed">
                <Icon name="dice" size={16} />
              </Button>
            </div>
            <p id={`${seedId}-note`} className={`mt-1.5 text-sm ${seedError ? 'text-error' : 'text-muted'}`}>
              {seedError ?? 'Signed 64-bit integer for repeatable choices.'}
            </p>
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]">
            <input
              type="checkbox"
              className="size-5 flex-none accent-accent"
              checked={state.dryRun}
              onChange={(event) => update({ dryRun: event.target.checked })}
            />
            <span>Dry run (validate only, keep variable placeholders)</span>
          </label>

          <dl className="grid grid-cols-2 gap-2 rounded-control bg-raised p-3 text-sm">
            <div>
              <dt className="text-muted">Characters</dt>
              <dd className="font-bold">{characterPreview.count}</dd>
            </div>
            <div>
              <dt className="text-muted">Templates</dt>
              <dd className="font-bold">
                {activeSelection.length}
                {state.selectedTemplates === null && allTemplateNames.length > 0 ? ' (all)' : ''}
              </dd>
            </div>
            <div className="col-span-2 border-t border-divider pt-2">
              <dt className="text-muted">Planned prompts</dt>
              <dd className="font-bold">{characterPreview.count * activeSelection.length}</dd>
            </div>
            {required && (
              <div className="col-span-2 pt-1">
                <dt className="text-muted">Required variables</dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">
                  {!required.usesColor && required.clothesSlots.length === 0 ? (
                    <span className="font-medium">None</span>
                  ) : (
                    <>
                      {required.usesColor && <Tag accent>{'{{color}}'}</Tag>}
                      {required.clothesSlots.map((slot) => (
                        <Tag key={slot} accent>{`{{clothes.${slot}}}`}</Tag>
                      ))}
                    </>
                  )}
                </dd>
              </div>
            )}
          </dl>

          {genError && <ErrorNote>{genError}</ErrorNote>}

          <Button variant="primary" onClick={handleGenerate} disabled={!!seedError}>
            {state.dryRun ? 'Validate (dry run)' : 'Generate prompts'}
          </Button>

          {notice && (
            <p role="status" className="text-sm text-success">
              {notice}
            </p>
          )}
        </aside>
      </div>

      {plan && (
        <section aria-label="Generated output" className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-4 rounded-panel bg-panel p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">
                {planWasDryRun
                  ? `Dry run: ${plan.totalPrompts} ${plan.totalPrompts === 1 ? 'prompt' : 'prompts'} across ${plan.outputs.length} ${plan.outputs.length === 1 ? 'file' : 'files'}`
                  : `Generated ${plan.totalPrompts} ${plan.totalPrompts === 1 ? 'prompt' : 'prompts'} across ${plan.outputs.length} ${plan.outputs.length === 1 ? 'file' : 'files'}`}
              </h2>
              <p className="text-sm text-muted">
                {plan.characterCount} {plan.characterCount === 1 ? 'character' : 'characters'} per template. Output files use UTF-8 without a BOM.
              </p>
            </div>
            {!planWasDryRun && plan.outputs.length > 0 && (
              <Button variant="primary" onClick={handleDownloadZip}>
                <Icon name="download" size={16} />
                Download all (.zip)
              </Button>
            )}
          </div>

          {plan.warnings.length > 0 && (
            <ul className="grid gap-1 rounded-control bg-raised p-3 text-sm text-muted">
              {plan.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}

          <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
            {plan.outputs.map((output) => (
              <OutputCard key={output.fileName} output={output} dryRun={planWasDryRun} tokenizer={tokenizer.data} />
            ))}
          </ul>
        </section>
      )}

      {addingTemplate && (
        <TemplateModal
          initial={addingTemplate}
          existingNames={allTemplateNames}
          tokenizer={tokenizer.data}
          onClose={() => setAddingTemplate(null)}
          onSave={handleSaveTemplateModal}
        />
      )}

      {editingSlot && (
        <ClothesSlotModal
          initial={editingSlot}
          existingSlots={clothesEntries.map(([slot]) => slot)}
          onClose={() => setEditingSlot(null)}
          onSave={handleSaveClothesSlot}
        />
      )}

      {pickingPrompt && (
        <SavedPromptModal
          prompts={promptsQuery.data ?? []}
          onClose={() => setPickingPrompt(false)}
          onAddBulk={handleBulkAddSavedPrompts}
          onCustomize={(chosen) => {
            setPickingPrompt(false);
            const baseSlug = slugify(chosen.title).replace(/-/g, '_') || chosen.title.trim() || 'template';
            const name = uniqueTemplateName(baseSlug, templatesPreview.map ?? {});
            setAddingTemplate({ name, prompt: convertSavedPrompt(chosen, library), originalName: null });
          }}
        />
      )}

      {pickingOutfitGroup && (
        <Modal title="Add slot from library outfits" onClose={() => setPickingOutfitGroup(false)}>
          <p className="mb-3 text-sm text-muted">
            Choose an outfit category to load its prompt tags into a clothing slot.
          </p>
          <ul className="grid max-h-80 gap-2 overflow-y-auto">
            {outfitGroups.map((group) => (
              <li key={group.slug}>
                <button
                  type="button"
                  onClick={() => {
                    setPickingOutfitGroup(false);
                    setEditingSlot({
                      slot: group.slotName,
                      valuesText: group.tags.join('\n'),
                      originalSlot: null,
                    });
                  }}
                  className="w-full cursor-pointer rounded-control border border-divider bg-ground p-3 text-left"
                >
                  <span className="block font-bold wrap-anywhere">{group.label}</span>
                  <span className="block text-sm text-muted">
                    {`{{clothes.${group.slotName}}} · ${group.tags.length} ${group.tags.length === 1 ? 'outfit' : 'outfits'}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-end">
            <Button data-start onClick={() => setPickingOutfitGroup(false)}>
              Cancel
            </Button>
          </div>
        </Modal>
      )}

      {confirming?.kind === 'example' && (
        <ConfirmDialog
          title="Load example inputs?"
          confirm="Load example"
          cancel="Keep my inputs"
          onConfirm={() => {
            setPlan(null);
            update(EXAMPLE_GENERATOR_STATE, 'Loaded example inputs.');
            setConfirming(null);
          }}
          onClose={() => setConfirming(null)}
        >
          Your current characters, templates, colors and clothing slots will be replaced.
        </ConfirmDialog>
      )}

      {confirming?.kind === 'clear' && (
        <ConfirmDialog
          title="Clear generator inputs?"
          confirm="Clear inputs"
          cancel="Keep my inputs"
          onConfirm={() => {
            setPlan(null);
            update(EMPTY_GENERATOR_STATE, 'Cleared generator inputs.');
            setConfirming(null);
          }}
          onClose={() => setConfirming(null)}
        >
          All characters, templates, colors and clothing slots in this browser will be cleared.
        </ConfirmDialog>
      )}

      {confirming?.kind === 'delete-template' && (
        <ConfirmDialog
          title={`Delete “${confirming.name}”?`}
          confirm="Delete template"
          cancel="Keep template"
          onConfirm={() => handleDeleteTemplate(confirming.name)}
          onClose={() => setConfirming(null)}
        >
          This template will be removed from your generator list.
        </ConfirmDialog>
      )}

      {confirming?.kind === 'delete-slot' && (
        <ConfirmDialog
          title={`Delete slot “${confirming.slot}”?`}
          confirm="Delete slot"
          cancel="Keep slot"
          onConfirm={() => handleDeleteClothesSlot(confirming.slot)}
          onClose={() => setConfirming(null)}
        >
          Templates that reference <code className="font-mono">{`{{clothes.${confirming.slot}}}`}</code> will need another slot.
        </ConfirmDialog>
      )}
    </Page>
  );
}

function OutputCard({
  output,
  dryRun,
  tokenizer,
}: {
  output: PlannedOutput;
  dryRun: boolean;
  tokenizer: Tokenizer | undefined;
}) {
  const [expanded, setExpanded] = useState(true);
  const text = formatOutputText(output);
  const copy = useMutation({
    mutationFn: async (copiedText: string) => {
      if (!(await copyText(copiedText))) throw new Error('copy');
    },
  });
  const isCurrentCopy = copy.variables === text;
  const sampleTokens = useMemo(() => {
    if (!tokenizer || output.prompts.length === 0) return null;
    const { tokens, chunks } = countPrompt(tokenizer, output.prompts[0]!);
    return `${tokens} tokens, ${chunks} ${chunks === 1 ? 'chunk' : 'chunks'} (first line)`;
  }, [output.prompts, tokenizer]);

  return (
    <li className="rounded-control border border-divider bg-ground p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-bold wrap-anywhere">{output.fileName}</h3>
          <p className="text-sm text-muted">
            Template: {output.templateName} · {output.prompts.length} {output.prompts.length === 1 ? 'prompt' : 'prompts'}
            {sampleTokens ? ` · ${sampleTokens}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button className="min-h-9 px-3 text-sm" aria-label={`Copy ${output.fileName}`} onClick={() => copy.mutate(text)}>
            <Icon name="copy" size={16} />
            Copy
          </Button>
          {!dryRun && (
            <Button className="min-h-9 px-3 text-sm" aria-label={`Download ${output.fileName}`} onClick={() => downloadText(text, output.fileName)}>
              <Icon name="download" size={16} />
              Download .txt
            </Button>
          )}
          <Button variant="plain" className="min-h-9 px-3 text-sm" onClick={() => setExpanded((value) => !value)}>
            {expanded ? 'Hide' : 'Preview'}
          </Button>
        </div>
      </div>
      {isCurrentCopy && (copy.isSuccess || copy.isError) && (
        <p role="status" className={`mt-1.5 text-sm ${copy.isError ? 'text-error' : 'text-success'}`}>
          {copy.isSuccess ? 'Output copied.' : COPY_FAILED}
        </p>
      )}
      {expanded && (
        <textarea
          readOnly
          aria-label={`Preview for ${output.fileName}`}
          rows={Math.min(8, Math.max(2, output.prompts.length))}
          value={text}
          className={`${inputClass} mt-3 py-2 font-mono text-xs leading-relaxed`}
        />
      )}
    </li>
  );
}

function TemplateModal({
  initial,
  existingNames,
  tokenizer,
  onClose,
  onSave,
}: {
  initial: { name: string; prompt: string; originalName: string | null };
  existingNames: readonly string[];
  tokenizer: Tokenizer | undefined;
  onClose: () => void;
  onSave: (name: string, prompt: string, originalName: string | null) => void;
}) {
  const [name, setName] = useState(initial.name);
  const [prompt, setPrompt] = useState(initial.prompt);
  const trimmedName = name.trim();
  const willReplaceExisting =
    trimmedName.length > 0 && trimmedName !== initial.originalName && existingNames.includes(trimmedName);

  const error = useMemo(() => {
    try {
      validateTemplate(trimmedName, prompt);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }, [trimmedName, prompt]);

  const tokenNote = useMemo(() => {
    if (!tokenizer || !prompt.trim()) return null;
    const { tokens, chunks } = countPrompt(tokenizer, prompt);
    return `${tokens} tokens, ${chunks} ${chunks === 1 ? 'chunk' : 'chunks'} (template baseline)`;
  }, [prompt, tokenizer]);

  return (
    <Modal title={initial.originalName ? `Edit “${initial.originalName}”` : 'Add template'} onClose={onClose}>
      <form
        className="mt-3 grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (error) return;
          onSave(trimmedName, prompt, initial.originalName);
        }}
      >
        <Field
          label="Template name"
          value={name}
          placeholder="classic"
          required
          onChange={(event) => setName(event.target.value)}
        />
        <TextArea
          label="Prompt (single line)"
          rows={6}
          hint="Must include {{character}} exactly once. Optional: {{color}}, {{clothes.slot}}, {{clothes.slot.random}}."
          value={prompt}
          required
          onChange={(event) => setPrompt(event.target.value)}
        />
        {tokenNote && <p className="text-sm text-muted">{tokenNote}</p>}
        {willReplaceExisting && (
          <p className="text-sm text-muted">A template named “{trimmedName}” already exists and will be replaced.</p>
        )}
        {error && (trimmedName.length > 0 || prompt !== initial.prompt) && <p className="text-sm text-error">{error}</p>}
        <div className="flex flex-wrap gap-2.5">
          <Button type="submit" variant="primary" disabled={!!error}>
            Save template
          </Button>
          <Button data-start onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ClothesSlotModal({
  initial,
  existingSlots,
  onClose,
  onSave,
}: {
  initial: { slot: string; valuesText: string; originalSlot: string | null };
  existingSlots: readonly string[];
  onClose: () => void;
  onSave: (slot: string, values: string[], originalSlot: string | null) => void;
}) {
  const [slot, setSlot] = useState(initial.slot);
  const [valuesText, setValuesText] = useState(initial.valuesText);
  const trimmedSlot = slot.trim();
  const parsedValues = useMemo(
    () =>
      valuesText
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#')),
    [valuesText],
  );
  const willReplaceExisting =
    trimmedSlot.length > 0 && trimmedSlot !== initial.originalSlot && existingSlots.includes(trimmedSlot);

  const error = useMemo(() => {
    if (!trimmedSlot) return 'Slot name is required.';
    if (!isValidSlotName(trimmedSlot)) return "Use only letters, digits, '_' or '-' in the slot name.";
    if (parsedValues.length === 0) return 'Enter at least one clothing phrase.';
    return null;
  }, [parsedValues.length, trimmedSlot]);

  return (
    <Modal title={initial.originalSlot ? `Edit slot “${initial.originalSlot}”` : 'Add clothing slot'} onClose={onClose}>
      <form
        className="mt-3 grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (error) return;
          onSave(trimmedSlot, parsedValues, initial.originalSlot);
        }}
      >
        <Field
          label="Slot name"
          placeholder="classic"
          hint={trimmedSlot && isValidSlotName(trimmedSlot) ? `Use as {{clothes.${trimmedSlot}}} or {{clothes.${trimmedSlot}.random}}.` : "Letters, digits, '_' and '-' only."}
          value={slot}
          required
          onChange={(event) => setSlot(event.target.value)}
        />
        <TextArea
          label="Clothing phrases (one per line)"
          rows={6}
          placeholder={'red dress\nblue coat\nstreetwear jacket'}
          hint="Blank lines and # comments are skipped. Duplicate lines weight random selection."
          value={valuesText}
          required
          onChange={(event) => setValuesText(event.target.value)}
        />
        {willReplaceExisting && (
          <p className="text-sm text-muted">Slot “{trimmedSlot}” already exists and will be replaced.</p>
        )}
        {error && (trimmedSlot.length > 0 || valuesText.trim().length > 0) && <p className="text-sm text-error">{error}</p>}
        <div className="flex flex-wrap gap-2.5">
          <Button type="submit" variant="primary" disabled={!!error}>
            Save slot
          </Button>
          <Button data-start onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SavedPromptModal({
  prompts,
  onClose,
  onAddBulk,
  onCustomize,
}: {
  prompts: SavedPrompt[];
  onClose: () => void;
  onAddBulk: (chosen: SavedPrompt[]) => void;
  onCustomize: (chosen: SavedPrompt) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const toggle = (id: number) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));

  const chosen = prompts.filter((p) => selectedIds.includes(p.id));

  return (
    <Modal title="Add templates from saved prompts" onClose={onClose}>
      <p className="mt-1 mb-3 text-sm text-muted">
        Each prompt is flattened to a single line with <code className="font-mono">{'{{character}}'}</code> in the character slot.
      </p>
      <ul className="grid max-h-80 gap-2 overflow-y-auto">
        {prompts.map((prompt) => {
          const checked = selectedIds.includes(prompt.id);
          return (
            <li key={prompt.id} className="flex items-center gap-2 rounded-control border border-divider bg-ground p-2.5">
              <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  className="mt-1 size-5 flex-none accent-accent"
                  checked={checked}
                  onChange={() => toggle(prompt.id)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-bold wrap-anywhere">{prompt.title}</span>
                  <span className="block text-sm text-muted">{prompt.character.name || 'No character'}</span>
                </span>
              </label>
              <Button className="min-h-9 px-2.5 text-sm" onClick={() => onCustomize(prompt)}>
                Customize
              </Button>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap justify-between gap-2.5">
        <Button variant="primary" disabled={chosen.length === 0} onClick={() => onAddBulk(chosen)}>
          {chosen.length > 0 ? `Add selected (${chosen.length})` : 'Add selected'}
        </Button>
        <Button data-start onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}

import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FilePlus2,
  Folder,
  Loader2,
  Star,
  Tag,
  Wand2,
  X,
} from 'lucide-react';
import type { FolderRecord, TagRecord, VaultItemRecord } from '../types';
import {
  formatShortlistAsMarkdown,
  gatherFolderScope,
  MAX_AI_ITEMS,
  requestFolderShortlist,
  type ShortlistResult,
} from '../lib/aiShortlist';
import { buildFolderPathMap } from '../lib/smartSearch';
import { CategoryIcon } from './FileIcons';

interface ShortlistModalProps {
  initialFolderId: string;
  folders: FolderRecord[];
  items: VaultItemRecord[];
  tags: TagRecord[];
  onClose: () => void;
  onSelectItem: (itemId: string) => void;
  onStarShortlisted: (itemIds: string[]) => Promise<void>;
  onTagShortlisted: (itemIds: string[], tagName: string) => Promise<void>;
  onCreateTags: (tagNames: string[]) => Promise<void>;
  onSaveAsNote: (data: {
    name: string;
    contentText: string;
    description: string;
    folderId: string;
    tags: string[];
  }) => Promise<void>;
}

const PRESET_CRITERIA = [
  { label: 'Core subjects', prompt: 'Identify the main subjects or topics and shortlist the most essential items.' },
  { label: 'Action items', prompt: 'Shortlist documents containing tasks, checklists, deadlines, or next steps.' },
  { label: 'Exam / study focus', prompt: 'Shortlist the highest-priority study topics, notes, and key reference materials.' },
  { label: 'Finance & legal', prompt: 'Shortlist financial records, invoices, expenses, budgets, and legal agreements.' },
  { label: 'Quick review', prompt: 'Shortlist the top items worth reading first to understand this folder.' },
];

const PRIORITY_TEXT_CLASS: Record<'high' | 'medium' | 'low', string> = {
  high: 'text-rose-700 dark:text-rose-400',
  medium: 'text-amber-700 dark:text-amber-400',
  low: 'text-[#6B7585] dark:text-[#8A94A6]',
};

export function ShortlistModal({
  initialFolderId,
  folders,
  items,
  tags,
  onClose,
  onSelectItem,
  onStarShortlisted,
  onTagShortlisted,
  onCreateTags,
  onSaveAsNote,
}: ShortlistModalProps) {
  const [folderId, setFolderId] = useState(initialFolderId);
  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  const [criteria, setCriteria] = useState('');
  const [maxItems, setMaxItems] = useState(8);
  const [speed, setSpeed] = useState<'fast' | 'deep'>('fast');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ShortlistResult | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionDone, setActionDone] = useState<string | null>(null);
  const [batchTagName, setBatchTagName] = useState('shortlisted');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const activeFolders = useMemo(
    () =>
      folders
        .filter((f) => !f.trashed)
        .sort((a, b) =>
          (pathMap.get(a.id) || a.name).localeCompare(pathMap.get(b.id) || b.name),
        ),
    [folders, pathMap],
  );

  const selectedFolderName = folderId
    ? pathMap.get(folderId) || folders.find((f) => f.id === folderId)?.name || 'Folder'
    : 'All folders (Vault root)';

  const itemById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const existingTagSlugs = useMemo(() => new Set(tags.map((t) => t.slug)), [tags]);

  const { scopedItems, subfolderNames } = useMemo(
    () => gatherFolderScope(folderId, includeSubfolders, folders, items),
    [folderId, includeSubfolders, folders, items],
  );

  const flashDone = (label: string) => {
    setActionDone(label);
    window.setTimeout(() => setActionDone(null), 2200);
  };

  const handleRun = async () => {
    setError('');
    setResult(null);
    setActionDone(null);
    setLoading(true);
    try {
      const res = await requestFolderShortlist({
        folderId,
        folderName: selectedFolderName,
        includeSubfolders,
        criteria,
        maxItems,
        speed,
        folders,
        items,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate shortlist.');
    } finally {
      setLoading(false);
    }
  };

  const handleStarAll = async () => {
    if (!result || result.shortlistedItems.length === 0) return;
    setActionBusy('star');
    try {
      await onStarShortlisted(result.shortlistedItems.map((i) => i.id));
      flashDone('Starred shortlisted items');
    } finally {
      setActionBusy(null);
    }
  };

  const handleTagAll = async () => {
    if (!result || result.shortlistedItems.length === 0 || !batchTagName.trim()) return;
    setActionBusy('tag');
    try {
      await onTagShortlisted(
        result.shortlistedItems.map((i) => i.id),
        batchTagName.trim(),
      );
      flashDone(`Applied tag "${batchTagName.trim()}"`);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveNote = async () => {
    if (!result) return;
    setActionBusy('note');
    try {
      const shortName = folderId
        ? folders.find((f) => f.id === folderId)?.name || 'Folder'
        : 'Vault';
      const markdown = formatShortlistAsMarkdown(selectedFolderName, criteria, result);
      await onSaveAsNote({
        name: `${shortName} — Shortlist.md`,
        contentText: markdown,
        description: result.summary.slice(0, 200),
        folderId,
        tags: [],
      });
      flashDone('Saved shortlist note');
    } finally {
      setActionBusy(null);
    }
  };

  const handleApplySuggestedTags = async () => {
    if (!result || result.suggestedTags.length === 0) return;
    setActionBusy('suggested');
    try {
      const missing = result.suggestedTags.filter((s) => !existingTagSlugs.has(s));
      if (missing.length > 0) {
        await onCreateTags(missing);
        flashDone(`Added ${missing.length} suggested tag${missing.length === 1 ? '' : 's'}`);
      } else {
        flashDone('All suggested tags already exist');
      }
    } finally {
      setActionBusy(null);
    }
  };

  const newSuggestedTags = useMemo(
    () => (result ? result.suggestedTags.filter((s) => !existingTagSlugs.has(s)) : []),
    [result, existingTagSlugs],
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/45" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Shortlist folder subjects and items"
        className="relative z-10 flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-[#E2E6EC] bg-white shadow-xl dark:border-[#263040] dark:bg-[#151B24]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#E2E6EC] px-6 py-4 dark:border-[#263040]">
          <div className="flex items-center gap-2.5">
            <Wand2 className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h2 className="font-display text-base font-semibold tracking-tight text-[#111827] dark:text-[#F3F5F8]">
              AI Folder Shortlist
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-md border border-[#E2E6EC] p-0.5 text-[11px] dark:border-[#263040]">
              <button
                type="button"
                onClick={() => setSpeed('fast')}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  speed === 'fast'
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4]'
                }`}
              >
                Fast
              </button>
              <button
                type="button"
                onClick={() => setSpeed('deep')}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  speed === 'deep'
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4]'
                }`}
              >
                Deep
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close shortlist panel"
              className="rounded p-1 text-[#6B7585] hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {/* Controls */}
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-12">
              <div className="sm:col-span-6">
                <label
                  htmlFor="sl-folder"
                  className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
                >
                  <Folder className="h-3.5 w-3.5" />
                  <span>Target folder</span>
                </label>
                <select
                  id="sl-folder"
                  value={folderId}
                  onChange={(e) => {
                    setFolderId(e.target.value);
                    setResult(null);
                    setError('');
                  }}
                  className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
                >
                  <option value="">All folders (Vault root)</option>
                  {activeFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {pathMap.get(f.id) || f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label
                  htmlFor="sl-max"
                  className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
                >
                  Shortlist size
                </label>
                <select
                  id="sl-max"
                  value={maxItems}
                  onChange={(e) => setMaxItems(Number(e.target.value))}
                  className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
                >
                  <option value={5}>Top 5 items</option>
                  <option value={8}>Top 8 items</option>
                  <option value={12}>Top 12 items</option>
                  <option value={20}>Top 20 items</option>
                </select>
              </div>

              <div className="flex items-end pb-2 sm:col-span-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#374151] dark:text-[#C9D1DC]">
                  <input
                    type="checkbox"
                    checked={includeSubfolders}
                    onChange={(e) => setIncludeSubfolders(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CBD5E1] accent-[#1D4ED8]"
                  />
                  <span>Include subfolders</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
              <span>
                {scopedItems.length} item{scopedItems.length === 1 ? '' : 's'} in scope
              </span>
              {subfolderNames.length > 0 && includeSubfolders && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {subfolderNames.length} subfolder{subfolderNames.length === 1 ? '' : 's'}
                  </span>
                </>
              )}
              {scopedItems.length > MAX_AI_ITEMS && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>First {MAX_AI_ITEMS} analyzed</span>
                </>
              )}
            </div>

            <div>
              <label
                htmlFor="sl-criteria"
                className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
              >
                What should AI shortlist for? (optional)
              </label>
              <textarea
                id="sl-criteria"
                rows={2}
                maxLength={600}
                value={criteria}
                onChange={(e) => setCriteria(e.target.value)}
                placeholder="e.g., Most important exam subjects, tax-related receipts, or documents needed before Friday…"
                className="w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 py-2 text-sm text-[#111827] placeholder-[#6B7585] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {PRESET_CRITERIA.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setCriteria(preset.prompt)}
                    className="rounded border border-[#E2E6EC] px-2.5 py-1 text-xs text-[#525C6B] transition-colors hover:border-[#1D4ED8]/40 hover:text-[#111827] dark:border-[#263040] dark:text-[#9AA5B4] dark:hover:text-white"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-[#6B7585] dark:text-[#8A94A6]">
                Uses folder structure, titles, tags, descriptions, and indexed text snippets.
              </span>
              <button
                type="button"
                onClick={handleRun}
                disabled={loading || scopedItems.length === 0}
                className="inline-flex h-10 items-center gap-2 rounded-md bg-[#1D4ED8] px-5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-55 whitespace-nowrap shrink-0"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Analyzing folder…</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-4 w-4" />
                    <span>Shortlist items</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Error state */}
          {error && (
            <div
              role="alert"
              className="mt-5 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          {/* Results */}
          {result && (
            <div className="mt-6 space-y-6 border-t border-[#E2E6EC] pt-6 dark:border-[#263040]">
              {/* Overview */}
              <div>
                <h3 className="text-xs font-medium text-[#6B7585] dark:text-[#8A94A6]">
                  Overview
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#111827] dark:text-[#F3F5F8]">
                  {result.summary}
                </p>
              </div>

              {/* Action Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[#E2E6EC] py-3 dark:border-[#263040]">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={actionBusy !== null || result.shortlistedItems.length === 0}
                    onClick={handleStarAll}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 text-xs font-medium text-[#111827] hover:bg-[#F1F3F6] disabled:opacity-50 dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                  >
                    <Star className="h-3.5 w-3.5 text-amber-500" />
                    <span>Star shortlisted</span>
                  </button>

                  <div className="flex items-center">
                    <input
                      type="text"
                      value={batchTagName}
                      maxLength={40}
                      onChange={(e) => setBatchTagName(e.target.value)}
                      aria-label="Tag name for shortlisted items"
                      className="h-8 w-28 rounded-l-md border border-[#E2E6EC] bg-[#F8F9FB] px-2 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
                    />
                    <button
                      type="button"
                      disabled={actionBusy !== null || !batchTagName.trim()}
                      onClick={handleTagAll}
                      className="inline-flex h-8 items-center gap-1.5 rounded-r-md border border-l-0 border-[#E2E6EC] bg-white px-2.5 text-xs font-medium text-[#111827] hover:bg-[#F1F3F6] disabled:opacity-50 dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                    >
                      <Tag className="h-3.5 w-3.5" />
                      <span>Tag all</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={handleSaveNote}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 text-xs font-medium text-[#111827] hover:bg-[#F1F3F6] disabled:opacity-50 dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    <span>Save as note</span>
                  </button>
                </div>

                {actionDone && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    {actionDone}
                  </span>
                )}
              </div>

              {/* Shortlisted Subjects */}
              {result.subjects.length > 0 && (
                <div>
                  <h3 className="mb-3 text-xs font-medium text-[#6B7585] dark:text-[#8A94A6]">
                    Shortlisted subjects ({result.subjects.length})
                  </h3>
                  <div className="divide-y divide-[#E2E6EC] rounded-lg border border-[#E2E6EC] dark:divide-[#263040] dark:border-[#263040]">
                    {result.subjects.map((subj) => (
                      <div key={subj.title} className="p-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h4 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F5F8]">
                            {subj.title}
                          </h4>
                          <span className={`text-xs font-medium capitalize ${PRIORITY_TEXT_CLASS[subj.priority]}`}>
                            {subj.priority} priority
                          </span>
                        </div>
                        {subj.summary && (
                          <p className="mt-1 text-xs leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
                            {subj.summary}
                          </p>
                        )}
                        {subj.itemIds.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1.5">
                            {subj.itemIds.map((id) => {
                              const it = itemById.get(id);
                              if (!it) return null;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => {
                                    onSelectItem(id);
                                    onClose();
                                  }}
                                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                                >
                                  <CategoryIcon category={it.category} className="h-3.5 w-3.5" />
                                  <span className="max-w-[200px] truncate">{it.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Ranked Shortlisted Items */}
              {result.shortlistedItems.length > 0 && (
                <div>
                  <h3 className="mb-3 text-xs font-medium text-[#6B7585] dark:text-[#8A94A6]">
                    Ranked items ({result.shortlistedItems.length})
                  </h3>
                  <div className="divide-y divide-[#E2E6EC] rounded-lg border border-[#E2E6EC] dark:divide-[#263040] dark:border-[#263040]">
                    {result.shortlistedItems.map((row, idx) => {
                      const original = itemById.get(row.id);
                      if (!original) return null;
                      return (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => {
                            onSelectItem(row.id);
                            onClose();
                          }}
                          className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]"
                        >
                          <div className="flex min-w-0 items-start gap-3">
                            <span className="mt-0.5 w-5 shrink-0 font-mono text-xs tabular-nums text-[#6B7585]">
                              {idx + 1}.
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <CategoryIcon category={original.category} className="h-4 w-4 shrink-0" />
                                <span className="truncate text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                                  {original.name}
                                </span>
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
                                {row.reason}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#6B7585] dark:text-[#8A94A6]">
                                <span>{row.subject}</span>
                                <span aria-hidden="true">·</span>
                                <span className={`capitalize ${PRIORITY_TEXT_CLASS[row.priority]}`}>
                                  {row.priority} priority
                                </span>
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                            {row.relevanceScore}/100
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Suggested Tags */}
              {result.suggestedTags.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#525C6B] dark:text-[#9AA5B4]">
                    <span>Suggested tags:</span>
                    {result.suggestedTags.map((t) => (
                      <span key={t} className="font-mono text-[#111827] dark:text-[#F3F5F8]">
                        #{t}
                      </span>
                    ))}
                  </div>
                  {newSuggestedTags.length > 0 && (
                    <button
                      type="button"
                      disabled={actionBusy !== null}
                      onClick={handleApplySuggestedTags}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline disabled:opacity-50 dark:text-[#60A5FA]"
                    >
                      Add {newSuggestedTags.length} new tag{newSuggestedTags.length === 1 ? '' : 's'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

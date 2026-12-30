import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckSquare,
  FilePlus2,
  FolderInput,
  FolderPlus,
  Loader2,
  Search,
  Send,
  Square,
  Star,
  StopCircle,
  Tag,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type { FolderRecord, TagRecord, VaultItemRecord } from '../types';
import {
  requestAiActionPlan,
  streamAiAnswer,
  type AiActionPlan,
  type AiActionStep,
  type AiActionType,
  type AiChatTurn,
  type AiSpeed,
} from '../lib/aiActions';
import { getDescendantFolderIds } from '../lib/smartSearch';
import { CategoryIcon } from './FileIcons';

interface AiCommandModalProps {
  scopeName: string;
  activeFolderId: string;
  folders: FolderRecord[];
  items: VaultItemRecord[];
  tags: TagRecord[];
  onClose: () => void;
  onOpenShortlist: () => void;
  onSelectItem?: (itemId: string) => void;
  onExecuteActions: (actions: AiActionStep[]) => Promise<string>;
}

const ASK_SUGGESTIONS = [
  'Summarize the key documents and deadlines in this vault.',
  'Compare my notes and highlight anything urgent or missing.',
  'Which items are untagged and how should I categorize them?',
  'List the top 5 subjects covered across all my folders.',
];

const ACTION_SUGGESTIONS = [
  'Auto-tag untagged files with clean descriptive tags',
  'Organize related items into clear subfolders and star key ones',
  'Create a summary note listing all documents and next actions',
  'Find finance-related files and tag them as finance',
];

function ActionTypeIcon({ type }: { type: AiActionType }) {
  switch (type) {
    case 'create_folder':
      return <FolderPlus className="h-4 w-4 text-blue-600 dark:text-blue-400" />;
    case 'create_tag':
      return <Tag className="h-4 w-4 text-teal-600 dark:text-teal-400" />;
    case 'tag_items':
      return <Tag className="h-4 w-4 text-blue-600 dark:text-blue-400" />;
    case 'move_items':
      return <FolderInput className="h-4 w-4 text-violet-600 dark:text-violet-400" />;
    case 'star_items':
      return <Star className="h-4 w-4 text-amber-500" />;
    case 'create_note':
      return <FilePlus2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    case 'run_search':
      return <Search className="h-4 w-4 text-slate-600 dark:text-slate-300" />;
  }
}

export function AiCommandModal({
  scopeName,
  activeFolderId,
  folders,
  items,
  tags,
  onClose,
  onOpenShortlist,
  onSelectItem,
  onExecuteActions,
}: AiCommandModalProps) {
  const [tab, setTab] = useState<'ask' | 'actions'>('ask');
  const [speed, setSpeed] = useState<AiSpeed>('fast');
  const [scopeMode, setScopeMode] = useState<'folder' | 'vault'>(
    activeFolderId ? 'folder' : 'vault',
  );

  // Streaming Q&A state
  const [prompt, setPrompt] = useState('');
  const [turns, setTurns] = useState<AiChatTurn[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamError, setStreamError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  // Action planner state
  const [goal, setGoal] = useState('');
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState('');
  const [plan, setPlan] = useState<AiActionPlan | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [executing, setExecuting] = useState(false);
  const [execResult, setExecResult] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const effectiveFolderId = activeFolderId && scopeMode === 'folder' ? activeFolderId : '';
  const effectiveScopeName = effectiveFolderId ? scopeName : 'Entire vault';
  const scopedCount = useMemo(() => {
    const activeItems = items.filter((i) => !i.trashed);
    if (!effectiveFolderId) return activeItems.length;
    const desc = getDescendantFolderIds(effectiveFolderId, folders.filter((f) => !f.trashed));
    return activeItems.filter((i) => i.folderId && desc.has(i.folderId)).length;
  }, [items, folders, effectiveFolderId]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        abortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      abortRef.current?.abort();
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, streaming]);

  const handleAsk = async (rawText?: string) => {
    const q = (rawText ?? prompt).trim();
    if (!q || streaming) return;
    setPrompt('');
    setStreamError('');

    const priorTurns = turns;
    setTurns((prev) => [...prev, { role: 'user', text: q }, { role: 'assistant', text: '' }]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamAiAnswer({
        prompt: q,
        scopeName: effectiveScopeName,
        folderId: effectiveFolderId,
        speed,
        folders,
        items,
        tags,
        history: priorTurns,
        signal: controller.signal,
        onDelta: (chunk) => {
          setTurns((prev) => {
            if (prev.length === 0) return prev;
            const next = [...prev];
            const last = next[next.length - 1];
            if (last.role === 'assistant') {
              next[next.length - 1] = { ...last, text: last.text + chunk };
            }
            return next;
          });
        },
      });
    } catch (err) {
      if ((err as { name?: string }).name !== 'AbortError') {
        setStreamError(err instanceof Error ? err.message : 'Request failed.');
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleBuildPlan = async (rawGoal?: string) => {
    const g = (rawGoal ?? goal).trim();
    if (!g || planning) return;
    setGoal(g);
    setPlanError('');
    setExecResult('');
    setPlan(null);
    setPlanning(true);
    try {
      const nextPlan = await requestAiActionPlan({
        goal: g,
        scopeName: effectiveScopeName,
        activeFolderId,
        folderId: effectiveFolderId,
        speed,
        folders,
        items,
        tags,
      });
      setPlan(nextPlan);
      setSelectedIds(new Set(nextPlan.actions.map((a) => a.id)));
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Could not build plan.');
    } finally {
      setPlanning(false);
    }
  };

  const handleApplySelected = async () => {
    if (!plan || executing) return;
    const chosen = plan.actions.filter((a) => selectedIds.has(a.id));
    if (chosen.length === 0) return;
    setExecuting(true);
    setPlanError('');
    try {
      const summary = await onExecuteActions(chosen);
      setExecResult(summary);
      setPlan(null);
      setSelectedIds(new Set());
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Failed to apply actions.');
    } finally {
      setExecuting(false);
    }
  };

  const toggleAction = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderCitedText = (text: string) => {
    const regex = /\[\[([^|\]]+)\|([^\]]+)\]\]/g;
    const nodes: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let key = 0;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(text.slice(lastIndex, match.index));
      }
      const rawId = match[1].trim();
      const rawLabel = match[2].trim();
      const item = itemById.get(rawId);
      if (item && onSelectItem) {
        nodes.push(
          <button
            key={`cite-${key++}`}
            type="button"
            onClick={() => {
              onSelectItem(item.id);
              onClose();
            }}
            className="mx-0.5 inline-flex items-center gap-1 rounded border border-[#1D4ED8]/25 bg-[#1D4ED8]/[0.07] px-1.5 py-0.5 align-baseline text-[12px] font-medium text-[#1D4ED8] transition-colors hover:bg-[#1D4ED8]/15 dark:border-[#60A5FA]/30 dark:bg-[#60A5FA]/10 dark:text-[#93C5FD] dark:hover:bg-[#60A5FA]/20"
            title={`Open ${item.name}`}
          >
            <CategoryIcon category={item.category} className="h-3 w-3 shrink-0" />
            <span className="max-w-[220px] truncate">{rawLabel || item.name}</span>
          </button>,
        );
      } else {
        nodes.push(rawLabel || rawId);
      }
      lastIndex = regex.lastIndex;
    }

    if (lastIndex < text.length) {
      nodes.push(text.slice(lastIndex));
    }
    return nodes.length > 0 ? nodes : text;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/45"
        onClick={() => {
          abortRef.current?.abort();
          onClose();
        }}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Folio AI Command Center"
        className="relative z-10 flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-[#E2E6EC] bg-white shadow-xl dark:border-[#263040] dark:bg-[#151B24]"
      >
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#E2E6EC] px-5 py-3.5 dark:border-[#263040]">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <h2 className="font-display text-base font-semibold tracking-tight text-[#111827] dark:text-[#F3F5F8]">
                Folio AI
              </h2>
            </div>

            <div className="flex items-center rounded-md bg-[#E9EDF2] p-0.5 dark:bg-[#0D1117]">
              <button
                type="button"
                onClick={() => setTab('ask')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === 'ask'
                    ? 'bg-white text-[#111827] shadow-sm dark:bg-[#263040] dark:text-white'
                    : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:text-white'
                }`}
              >
                Ask &amp; Stream
              </button>
              <button
                type="button"
                onClick={() => setTab('actions')}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === 'actions'
                    ? 'bg-white text-[#111827] shadow-sm dark:bg-[#263040] dark:text-white'
                    : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:text-white'
                }`}
              >
                Auto-Actions
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenShortlist();
                }}
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium text-[#525C6B] transition-colors hover:text-[#111827] whitespace-nowrap shrink-0 dark:text-[#9AA5B4] dark:hover:text-white"
              >
                <Wand2 className="h-3 w-3" />
                Shortlist
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Speed Mode */}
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
              onClick={() => {
                abortRef.current?.abort();
                onClose();
              }}
              aria-label="Close Folio AI"
              className="rounded p-1 text-[#6B7585] hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scope metadata bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E2E6EC] bg-[#F8F9FB] px-5 py-2 text-xs text-[#6B7585] dark:border-[#263040] dark:bg-[#0D1117]/60 dark:text-[#8A94A6]">
          <span className="truncate">
            Scope:{' '}
            <span className="font-medium text-[#111827] dark:text-[#F3F5F8]">
              {effectiveScopeName}
            </span>
            {' · '}
            <span className="font-mono tabular-nums">{scopedCount}</span>{' '}
            {scopedCount === 1 ? 'item' : 'items'} indexed
            {scopedCount > 1000 && ' (first 1000 analyzed)'}
          </span>
          <div className="flex items-center gap-3">
            {activeFolderId && (
              <div className="flex items-center rounded border border-[#E2E6EC] bg-white p-0.5 text-[11px] dark:border-[#263040] dark:bg-[#151B24]">
                <button
                  type="button"
                  onClick={() => setScopeMode('folder')}
                  className={`rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                    scopeMode === 'folder'
                      ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]'
                      : 'text-[#6B7585] hover:text-[#111827] dark:hover:text-white'
                  }`}
                >
                  This folder
                </button>
                <button
                  type="button"
                  onClick={() => setScopeMode('vault')}
                  className={`rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                    scopeMode === 'vault'
                      ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]'
                      : 'text-[#6B7585] hover:text-[#111827] dark:hover:text-white'
                  }`}
                >
                  Entire vault
                </button>
              </div>
            )}
            <span className="hidden font-mono text-[11px] sm:inline">⌘J</span>
          </div>
        </div>

        {/* Body */}
        {tab === 'ask' ? (
          <div className="flex min-h-[360px] flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
              {turns.length === 0 ? (
                <div className="space-y-4 py-4">
                  <p className="text-sm text-[#525C6B] dark:text-[#9AA5B4]">
                    Ask anything across your folders, notes, tags, and indexed file contents. Responses stream live.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {ASK_SUGGESTIONS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => void handleAsk(s)}
                        className="flex items-start justify-between gap-2 rounded-md border border-[#E2E6EC] bg-[#FAFBFC] p-3 text-left text-xs leading-relaxed text-[#374151] transition-colors hover:border-[#1D4ED8]/40 hover:bg-white dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#C9D1DC] dark:hover:border-[#60A5FA]/50"
                      >
                        <span>{s}</span>
                        <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                turns.map((turn, idx) => (
                  <div
                    key={idx}
                    className={
                      turn.role === 'user'
                        ? 'ml-auto max-w-[85%] rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm text-white'
                        : 'rounded-lg border border-[#E2E6EC] bg-[#F8F9FB] px-4 py-3 text-sm leading-relaxed text-[#111827] whitespace-pre-wrap dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]'
                    }
                  >
                    {turn.role === 'assistant'
                      ? turn.text
                        ? renderCitedText(turn.text)
                        : streaming && idx === turns.length - 1
                        ? 'Thinking…'
                        : ''
                      : turn.text}
                  </div>
                ))
              )}

              {streamError && (
                <div
                  role="alert"
                  className="rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  {streamError}
                </div>
              )}
              <div ref={scrollEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAsk();
              }}
              className="flex shrink-0 items-center gap-2 border-t border-[#E2E6EC] bg-white px-5 py-3 dark:border-[#263040] dark:bg-[#151B24]"
            >
              <input
                ref={inputRef}
                type="text"
                value={prompt}
                maxLength={1200}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask Folio AI anything about your documents…"
                className="h-10 flex-1 rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3.5 text-sm text-[#111827] placeholder-[#6B7585] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
              />
              {streaming ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border border-[#E2E6EC] px-3.5 text-sm font-medium text-[#111827] hover:bg-[#F1F3F6] dark:border-[#263040] dark:text-[#F3F5F8]"
                >
                  <StopCircle className="h-4 w-4 text-rose-500" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!prompt.trim()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  Send
                </button>
              )}
            </form>
          </div>
        ) : (
          /* Auto-Actions Tab */
          <div className="flex min-h-[360px] flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleBuildPlan();
                }}
                className="space-y-3"
              >
                <label
                  htmlFor="ai-goal"
                  className="block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
                >
                  Describe what you want Folio AI to organize, tag, move, create, or search
                </label>
                <div className="flex gap-2">
                  <input
                    id="ai-goal"
                    type="text"
                    value={goal}
                    maxLength={800}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder="e.g., Group finance files into a folder, tag untagged items, star urgent notes…"
                    className="h-10 flex-1 rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3.5 text-sm text-[#111827] placeholder-[#6B7585] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
                  />
                  <button
                    type="submit"
                    disabled={planning || !goal.trim()}
                    className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap"
                  >
                    {planning ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Planning…
                      </>
                    ) : (
                      <>
                        <Zap className="h-4 w-4" />
                        Build plan
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {ACTION_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void handleBuildPlan(s)}
                      className="rounded border border-[#E2E6EC] px-2.5 py-1 text-xs text-[#525C6B] transition-colors hover:border-[#1D4ED8]/40 hover:text-[#111827] dark:border-[#263040] dark:text-[#9AA5B4] dark:hover:text-white"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </form>

              {planError && (
                <div
                  role="alert"
                  className="rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  {planError}
                </div>
              )}

              {execResult && (
                <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>{execResult}</span>
                </div>
              )}

              {plan && (
                <div className="space-y-4 border-t border-[#E2E6EC] pt-4 dark:border-[#263040]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-[#111827] dark:text-[#F3F5F8]">{plan.summary}</p>
                    <span className="font-mono text-xs tabular-nums text-[#6B7585]">
                      {selectedIds.size}/{plan.actions.length} selected
                    </span>
                  </div>

                  {plan.actions.length === 0 ? (
                    <p className="py-4 text-center text-sm text-[#6B7585]">
                      No concrete vault changes needed for this request.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E2E6EC] rounded-lg border border-[#E2E6EC] dark:divide-[#263040] dark:border-[#263040]">
                      {plan.actions.map((act) => {
                        const checked = selectedIds.has(act.id);
                        return (
                          <button
                            key={act.id}
                            type="button"
                            onClick={() => toggleAction(act.id)}
                            className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors ${
                              checked
                                ? 'bg-[#1D4ED8]/[0.03] dark:bg-[#60A5FA]/[0.06]'
                                : 'opacity-65 hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]'
                            }`}
                          >
                            <span className="mt-0.5 shrink-0 text-[#6B7585]">
                              {checked ? (
                                <CheckSquare className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                              ) : (
                                <Square className="h-4 w-4" />
                              )}
                            </span>
                            <span className="mt-0.5 shrink-0">
                              <ActionTypeIcon type={act.type} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-baseline gap-2">
                                <span className="text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                                  {act.label}
                                </span>
                                <span className="font-mono text-[11px] text-[#6B7585]">
                                  {act.targetName}
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-[#525C6B] dark:text-[#9AA5B4]">
                                {act.reason}
                              </p>
                              {act.itemIds.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] text-[#6B7585]">
                                  {act.itemIds.slice(0, 5).map((id) => {
                                    const it = itemById.get(id);
                                    return it ? (
                                      <span key={id} className="truncate max-w-[180px]">
                                        · {it.name}
                                      </span>
                                    ) : null;
                                  })}
                                  {act.itemIds.length > 5 && (
                                    <span className="font-mono">+{act.itemIds.length - 5} more</span>
                                  )}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {plan.actions.length > 0 && (
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPlan(null)}
                        className="rounded-md border border-[#E2E6EC] px-4 py-2 text-sm font-medium text-[#525C6B] hover:bg-[#F1F3F6] dark:border-[#263040] dark:text-[#9AA5B4]"
                      >
                        Discard
                      </button>
                      <button
                        type="button"
                        disabled={executing || selectedIds.size === 0}
                        onClick={() => void handleApplySelected()}
                        className="inline-flex items-center gap-2 rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
                      >
                        {executing ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Applying…
                          </>
                        ) : (
                          <>
                            <Check className="h-4 w-4" />
                            Apply {selectedIds.size} action{selectedIds.size === 1 ? '' : 's'}
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

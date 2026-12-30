import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Copy,
  HardDrive,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { FolderRecord, VaultItemRecord } from '../types';
import { getTotalLocalBlobBytes } from '../lib/blobStore';
import { formatBytes, formatRelativeDate } from '../lib/fileUtils';
import { buildFolderPathMap } from '../lib/smartSearch';
import { CategoryIcon } from './FileIcons';

interface StorageCleanupModalProps {
  folders: FolderRecord[];
  items: VaultItemRecord[];
  onClose: () => void;
  onSelectItem: (itemId: string) => void;
  onTrashItems: (itemIds: string[]) => Promise<void>;
}

interface DuplicateGroup {
  key: string;
  reason: string;
  items: VaultItemRecord[];
  reclaimableBytes: number;
}

export function StorageCleanupModal({
  folders,
  items,
  onClose,
  onSelectItem,
  onTrashItems,
}: StorageCleanupModalProps) {
  const [tab, setTab] = useState<'duplicates' | 'largest'>('duplicates');
  const [localBytes, setLocalBytes] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void getTotalLocalBlobBytes().then((bytes) => {
      if (active) setLocalBytes(bytes);
    });
    return () => {
      active = false;
    };
  }, [items.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pathMap = useMemo(() => buildFolderPathMap(folders), [folders]);

  const activeItems = useMemo(() => items.filter((i) => !i.trashed), [items]);
  const totalVaultBytes = useMemo(
    () => activeItems.reduce((sum, it) => sum + (it.sizeBytes || 0), 0),
    [activeItems],
  );

  // Group duplicates by (name + sizeBytes) OR identical non-empty text (>80 chars)
  const duplicateGroups = useMemo<DuplicateGroup[]>(() => {
    const byNameSize = new Map<string, VaultItemRecord[]>();
    const byContent = new Map<string, VaultItemRecord[]>();

    for (const item of activeItems) {
      if (item.sizeBytes > 0) {
        const key = `ns::${item.name.trim().toLowerCase()}::${item.sizeBytes}`;
        const arr = byNameSize.get(key) || [];
        arr.push(item);
        byNameSize.set(key, arr);
      }
      const normalized = (item.contentText || '').trim();
      if (normalized.length >= 80) {
        const sig = `${normalized.length}::${normalized.slice(0, 240)}`;
        const arr = byContent.get(sig) || [];
        arr.push(item);
        byContent.set(sig, arr);
      }
    }

    const seenSet = new Set<string>();
    const groups: DuplicateGroup[] = [];

    const pushGroup = (key: string, reason: string, rawList: VaultItemRecord[]) => {
      if (rawList.length < 2) return;
      const sorted = [...rawList].sort((a, b) => {
        const am = a.updatedAt ? a.updatedAt.toMillis() : 0;
        const bm = b.updatedAt ? b.updatedAt.toMillis() : 0;
        return bm - am;
      });
      const sigIds = sorted.map((x) => x.id).sort().join(',');
      if (seenSet.has(sigIds)) return;
      seenSet.add(sigIds);
      const reclaimableBytes = sorted
        .slice(1)
        .reduce((sum, it) => sum + (it.sizeBytes || 0), 0);
      groups.push({ key, reason, items: sorted, reclaimableBytes });
    };

    for (const [k, list] of byNameSize.entries()) {
      pushGroup(k, 'Same name & size', list);
    }
    for (const [k, list] of byContent.entries()) {
      pushGroup(k, 'Matching content', list);
    }

    return groups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);
  }, [activeItems]);

  const totalReclaimable = useMemo(
    () => duplicateGroups.reduce((sum, g) => sum + g.reclaimableBytes, 0),
    [duplicateGroups],
  );

  const largestItems = useMemo(
    () =>
      [...activeItems]
        .filter((it) => it.sizeBytes > 0)
        .sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0))
        .slice(0, 50),
    [activeItems],
  );
  const maxItemBytes = largestItems.length > 0 ? largestItems[0].sizeBytes || 1 : 1;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleTrashGroupExtras = async (group: DuplicateGroup) => {
    const extras = group.items.slice(1).map((i) => i.id);
    if (extras.length === 0) return;
    setBusy(true);
    try {
      await onTrashItems(extras);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of extras) next.delete(id);
        return next;
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTrashAllExtras = async () => {
    const extras = Array.from(
      new Set(duplicateGroups.flatMap((g) => g.items.slice(1).map((i) => i.id))),
    );
    if (extras.length === 0) return;
    setBusy(true);
    try {
      await onTrashItems(extras);
      setSelectedIds(new Set());
    } finally {
      setBusy(false);
    }
  };

  const handleTrashSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await onTrashItems(ids);
      setSelectedIds(new Set());
    } finally {
      setBusy(false);
    }
  };

  const formatLocation = (folderId: string) =>
    folderId ? pathMap.get(folderId) || 'Folder' : 'Vault root';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/45" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Storage and duplicate cleanup"
        className="relative z-10 flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-[#E2E6EC] bg-white shadow-xl dark:border-[#263040] dark:bg-[#151B24]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#E2E6EC] px-6 py-4 dark:border-[#263040]">
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h2 className="font-display text-base font-semibold tracking-tight text-[#111827] dark:text-[#F3F5F8]">
              Storage &amp; Cleanup
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close storage cleanup"
            className="rounded p-1 text-[#6B7585] hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid shrink-0 grid-cols-3 divide-x divide-[#E2E6EC] border-b border-[#E2E6EC] bg-[#F8F9FB] dark:divide-[#263040] dark:border-[#263040] dark:bg-[#0D1117]/60">
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#6B7585] dark:text-[#8A94A6]">Vault total</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#111827] dark:text-[#F3F5F8]">
              {formatBytes(totalVaultBytes)}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#6B7585] dark:text-[#8A94A6]">Stored locally</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#111827] dark:text-[#F3F5F8]">
              {formatBytes(localBytes)}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[#6B7585] dark:text-[#8A94A6]">
              Duplicate sets · Reclaimable
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#111827] dark:text-[#F3F5F8]">
              {duplicateGroups.length} · {formatBytes(totalReclaimable)}
            </div>
          </div>
        </div>

        {/* Tabs & Bulk Action */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E2E6EC] px-6 py-2.5 dark:border-[#263040]">
          <div className="flex items-center rounded-md bg-[#E9EDF2] p-0.5 dark:bg-[#0D1117]">
            <button
              type="button"
              onClick={() => {
                setTab('duplicates');
                setSelectedIds(new Set());
              }}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'duplicates'
                  ? 'bg-white text-[#111827] shadow-sm dark:bg-[#263040] dark:text-white'
                  : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4]'
              }`}
            >
              Duplicates ({duplicateGroups.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('largest');
                setSelectedIds(new Set());
              }}
              className={`rounded px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'largest'
                  ? 'bg-white text-[#111827] shadow-sm dark:bg-[#263040] dark:text-white'
                  : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4]'
              }`}
            >
              Largest files ({largestItems.length})
            </button>
          </div>

          {tab === 'duplicates' && duplicateGroups.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTrashAllExtras()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 px-3 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Trash all extras (keep newest)
            </button>
          )}

          {tab === 'largest' && selectedIds.size > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTrashSelected()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Move {selectedIds.size} to trash
            </button>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {tab === 'duplicates' ? (
            duplicateGroups.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <Copy className="h-8 w-8 text-[#94A3B8]" />
                <p className="mt-3 text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                  No duplicates detected
                </p>
                <p className="mt-1 max-w-sm text-xs text-[#6B7585] dark:text-[#8A94A6]">
                  Files with matching name and size or notes with identical text will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {duplicateGroups.map((group) => (
                  <div
                    key={group.key}
                    className="overflow-hidden rounded-lg border border-[#E2E6EC] dark:border-[#263040]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E6EC] bg-[#F8F9FB] px-4 py-2 text-xs dark:border-[#263040] dark:bg-[#0D1117]/60">
                      <span className="font-mono text-[#6B7585] dark:text-[#8A94A6]">
                        {group.reason} · {group.items.length} copies · save{' '}
                        {formatBytes(group.reclaimableBytes)}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleTrashGroupExtras(group)}
                        className="font-medium text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400"
                      >
                        Keep newest
                      </button>
                    </div>
                    <div className="divide-y divide-[#E2E6EC] dark:divide-[#263040]">
                      {group.items.map((it, idx) => (
                        <div
                          key={it.id}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectItem(it.id);
                              onClose();
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <CategoryIcon category={it.category} className="h-4 w-4 shrink-0" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-medium text-[#111827] dark:text-[#F3F5F8]">
                                  {it.name}
                                </span>
                                {idx === 0 && (
                                  <span className="shrink-0 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                    Newest
                                  </span>
                                )}
                              </div>
                              <div className="truncate font-mono text-[11px] text-[#6B7585] dark:text-[#8A94A6]">
                                {formatLocation(it.folderId)} ·{' '}
                                {formatRelativeDate(it.updatedAt ? it.updatedAt.toDate() : null)}
                              </div>
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-3">
                            <span className="font-mono text-xs tabular-nums text-[#6B7585]">
                              {formatBytes(it.sizeBytes)}
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onTrashItems([it.id])}
                              aria-label={`Move ${it.name} to trash`}
                              className="rounded p-1 text-[#94A3B8] hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : largestItems.length === 0 ? (
            <p className="py-12 text-center text-sm text-[#6B7585]">
              No sized files found in your vault yet.
            </p>
          ) : (
            <div className="divide-y divide-[#E2E6EC] rounded-lg border border-[#E2E6EC] dark:divide-[#263040] dark:border-[#263040]">
              {largestItems.map((it) => {
                const checked = selectedIds.has(it.id);
                const pct = Math.max(2, Math.round(((it.sizeBytes || 0) / maxItemBytes) * 100));
                return (
                  <div
                    key={it.id}
                    className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSelect(it.id)}
                      aria-label={`Select ${it.name}`}
                      className="shrink-0 text-[#94A3B8] hover:text-[#111827] dark:hover:text-white"
                    >
                      {checked ? (
                        <CheckSquare className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                      ) : (
                        <Square className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectItem(it.id);
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <CategoryIcon category={it.category} className="h-4 w-4 shrink-0" />
                        <span className="truncate font-medium text-[#111827] dark:text-[#F3F5F8]">
                          {it.name}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-3">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#E2E6EC] dark:bg-[#263040]">
                          <div
                            className="h-full bg-[#1D4ED8] dark:bg-[#60A5FA]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="max-w-[160px] shrink-0 truncate font-mono text-[11px] text-[#6B7585]">
                          {formatLocation(it.folderId)}
                        </span>
                      </div>
                    </button>
                    <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums text-[#6B7585]">
                      {formatBytes(it.sizeBytes)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

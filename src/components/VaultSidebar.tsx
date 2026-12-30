import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  FolderOpen,
  FolderPlus,
  GraduationCap,
  Layers,
  LogOut,
  Moon,
  Plus,
  Star,
  Sun,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  COLOR_MAP,
  type ActiveScope,
  type FolderRecord,
  type TagRecord,
  type VaultItemRecord,
} from '../types';
import { getTotalLocalBlobBytes } from '../lib/blobStore';
import { formatBytes } from '../lib/fileUtils';
import { BrandMark } from './FileIcons';

interface VaultSidebarProps {
  user: { displayName: string; email: string; photoURL: string };
  folders: FolderRecord[];
  tags: TagRecord[];
  items: VaultItemRecord[];
  scope: ActiveScope;
  onSelectScope: (scope: ActiveScope) => void;
  onCreateFolder: (parentId: string) => void;
  onManageTags: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenCleanup?: () => void;
  workspaceMode?: 'vault' | 'pyq';
  onSelectMode?: (mode: 'vault' | 'pyq') => void;
  onDropMoveToFolder?: (
    payload: { type: 'items' | 'folder'; ids: string[] },
    destFolderId: string,
  ) => void;
}

export function VaultSidebar({
  user,
  folders,
  tags,
  items,
  scope,
  onSelectScope,
  onCreateFolder,
  onManageTags,
  theme,
  onToggleTheme,
  onSignOut,
  mobileOpen,
  onCloseMobile,
  onOpenCleanup,
  workspaceMode = 'vault',
  onSelectMode,
  onDropMoveToFolder,
}: VaultSidebarProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [localBytes, setLocalBytes] = useState<number>(0);

  useEffect(() => {
    let active = true;
    void getTotalLocalBlobBytes().then((bytes) => {
      if (active) setLocalBytes(bytes);
    });
    return () => {
      active = false;
    };
  }, [items.length]);

  const activeFolders = useMemo(
    () => folders.filter((f) => !f.trashed).sort((a, b) => a.name.localeCompare(b.name)),
    [folders],
  );

  const childrenMap = useMemo(() => {
    const map = new Map<string, FolderRecord[]>();
    for (const f of activeFolders) {
      const key = f.parentId || '';
      const arr = map.get(key) || [];
      arr.push(f);
      map.set(key, arr);
    }
    return map;
  }, [activeFolders]);

  const counts = useMemo(() => {
    const activeItems = items.filter((i) => !i.trashed);
    const trashedItems = items.filter((i) => i.trashed);
    const trashedFolders = folders.filter((f) => f.trashed);
    const weekAgo = Date.now() - 7 * 86400000;
    const tagCounts = new Map<string, number>();
    const folderDirectCounts = new Map<string, number>();

    for (const it of activeItems) {
      for (const s of it.tags) {
        tagCounts.set(s, (tagCounts.get(s) || 0) + 1);
      }
      if (it.folderId) {
        folderDirectCounts.set(it.folderId, (folderDirectCounts.get(it.folderId) || 0) + 1);
      }
    }

    return {
      all: activeItems.length,
      recent: activeItems.filter((i) => (i.updatedAt ? i.updatedAt.toMillis() : 0) >= weekAgo).length,
      starred: activeItems.filter((i) => i.starred).length + activeFolders.filter((f) => f.starred).length,
      untagged: activeItems.filter((i) => i.tags.length === 0).length,
      trash: trashedItems.length + trashedFolders.length,
      tagCounts,
      folderDirectCounts,
    };
  }, [items, folders, activeFolders]);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const select = (next: ActiveScope) => {
    onSelectScope(next);
    onCloseMobile();
  };

  const handleFolderDragOver = (e: React.DragEvent, targetId: string) => {
    if (!onDropMoveToFolder) return;
    if (e.dataTransfer.types.includes('application/x-folio-move')) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverFolderId !== targetId) setDragOverFolderId(targetId);
    }
  };

  const handleFolderDrop = (e: React.DragEvent, targetId: string) => {
    if (!onDropMoveToFolder) return;
    const raw = e.dataTransfer.getData('application/x-folio-move');
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    try {
      const parsed = JSON.parse(raw) as { type?: 'items' | 'folder'; ids?: string[] };
      if ((parsed.type === 'items' || parsed.type === 'folder') && Array.isArray(parsed.ids)) {
        onDropMoveToFolder({ type: parsed.type, ids: parsed.ids }, targetId);
      }
    } catch {
      // ignore invalid payload
    }
  };

  const renderFolderBranch = (parentId: string, depth: number) => {
    const list = childrenMap.get(parentId) || [];
    if (list.length === 0) return null;

    return list.map((folder) => {
      const isSelected =
        workspaceMode === 'vault' && scope.type === 'folder' && scope.folderId === folder.id;
      const isDropTarget = dragOverFolderId === folder.id;
      const hasChildren = (childrenMap.get(folder.id) || []).length > 0;
      const isOpen = expanded.has(folder.id);
      const color = COLOR_MAP[folder.color] || COLOR_MAP.slate;
      const directCount = counts.folderDirectCounts.get(folder.id) || 0;

      return (
        <div key={folder.id}>
          <div
            onDragOver={(e) => handleFolderDragOver(e, folder.id)}
            onDragLeave={() => {
              if (dragOverFolderId === folder.id) setDragOverFolderId(null);
            }}
            onDrop={(e) => handleFolderDrop(e, folder.id)}
            className={`group flex h-8 items-center gap-1 rounded-md pr-1.5 text-sm transition-colors ${
              isDropTarget
                ? 'bg-[#1D4ED8]/15 font-medium text-[#1D4ED8] ring-2 ring-[#1D4ED8] dark:bg-[#60A5FA]/20 dark:text-[#93C5FD] dark:ring-[#60A5FA]'
                : isSelected
                ? 'bg-[#1D4ED8]/10 font-medium text-[#1D4ED8] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]'
                : 'text-[#374151] hover:bg-[#F1F3F6] dark:text-[#C9D1DC] dark:hover:bg-[#1C2430]'
            }`}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(folder.id);
              }}
              aria-label={isOpen ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
              className={`flex h-5 w-4 shrink-0 items-center justify-center text-[#6B7585] ${
                hasChildren ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => select({ type: 'folder', folderId: folder.id })}
              className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
            >
              {isSelected ? (
                <FolderOpen className={`h-4 w-4 shrink-0 ${color.text}`} />
              ) : (
                <Folder className={`h-4 w-4 shrink-0 ${color.text}`} />
              )}
              <span className="truncate">{folder.name}</span>
            </button>
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6B7585] group-hover:hidden">
              {directCount > 0 ? directCount : ''}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCreateFolder(folder.id);
              }}
              title={`New subfolder inside ${folder.name}`}
              aria-label={`New subfolder inside ${folder.name}`}
              className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-[#6B7585] hover:bg-[#E2E6EC] hover:text-[#111827] group-hover:flex dark:hover:bg-[#263040] dark:hover:text-white"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
          {hasChildren && isOpen && renderFolderBranch(folder.id, depth + 1)}
        </div>
      );
    });
  };

  const navItemClass = (active: boolean) =>
    `flex h-8 w-full items-center justify-between gap-2 rounded-md px-2.5 text-sm transition-colors ${
      active
        ? 'bg-[#1D4ED8]/10 font-medium text-[#1D4ED8] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]'
        : 'text-[#374151] hover:bg-[#F1F3F6] dark:text-[#C9D1DC] dark:hover:bg-[#1C2430]'
    }`;

  const sidebarContent = (
    <aside className="flex h-full w-[260px] flex-col border-r border-[#E2E6EC] bg-white dark:border-[#263040] dark:bg-[#151B24]">
      {/* Brand header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E2E6EC] px-4 dark:border-[#263040]">
        <button
          type="button"
          onClick={() => select({ type: 'all' })}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
        >
          <BrandMark className="h-6 w-6" />
          <span className="font-display text-base font-semibold tracking-tight text-[#111827] dark:text-[#F3F5F8]">
            Folio
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close sidebar"
          className="rounded p-1 text-[#6B7585] hover:bg-[#F1F3F6] lg:hidden dark:hover:bg-[#1C2430]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Navigation */}
      <div className="flex-1 overflow-y-auto px-3 py-4">
        {/* Library */}
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => select({ type: 'all' })}
            onDragOver={(e) => handleFolderDragOver(e, '__root__')}
            onDragLeave={() => {
              if (dragOverFolderId === '__root__') setDragOverFolderId(null);
            }}
            onDrop={(e) => handleFolderDrop(e, '')}
            className={`${navItemClass(workspaceMode === 'vault' && scope.type === 'all')} ${
              dragOverFolderId === '__root__'
                ? 'ring-2 ring-[#1D4ED8] bg-[#1D4ED8]/15 dark:ring-[#60A5FA]'
                : ''
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Layers className="h-4 w-4 shrink-0" />
              <span>All items</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#6B7585]">
              {counts.all}
            </span>
          </button>

          <button
            type="button"
            onClick={() => select({ type: 'recent' })}
            className={navItemClass(workspaceMode === 'vault' && scope.type === 'recent')}
          >
            <span className="flex items-center gap-2.5">
              <Clock className="h-4 w-4 shrink-0" />
              <span>Recent</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#6B7585]">
              {counts.recent || ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => select({ type: 'starred' })}
            className={navItemClass(workspaceMode === 'vault' && scope.type === 'starred')}
          >
            <span className="flex items-center gap-2.5">
              <Star className="h-4 w-4 shrink-0" />
              <span>Starred</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#6B7585]">
              {counts.starred || ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => select({ type: 'untagged' })}
            className={navItemClass(workspaceMode === 'vault' && scope.type === 'untagged')}
          >
            <span className="flex items-center gap-2.5">
              <Tag className="h-4 w-4 shrink-0" />
              <span>Untagged</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#6B7585]">
              {counts.untagged || ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => select({ type: 'trash' })}
            className={navItemClass(workspaceMode === 'vault' && scope.type === 'trash')}
          >
            <span className="flex items-center gap-2.5">
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>Trash</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-[#6B7585]">
              {counts.trash || ''}
            </span>
          </button>

          {onSelectMode && (
            <>
              <div className="my-2 border-t border-[#E2E6EC] dark:border-[#263040]" />
              <button
                type="button"
                onClick={() => {
                  onSelectMode('pyq');
                  onCloseMobile();
                }}
                className={navItemClass(workspaceMode === 'pyq')}
              >
                <span className="flex items-center gap-2.5">
                  <GraduationCap className="h-4 w-4 shrink-0" />
                  <span>PYQ Analyzer</span>
                </span>
              </button>
            </>
          )}
        </div>

        {/* Folders Section */}
        <div className="mt-6">
          <div className="mb-1.5 flex items-center justify-between px-2.5">
            <span className="text-xs font-medium text-[#6B7585] dark:text-[#8A94A6]">
              Folders
            </span>
            <button
              type="button"
              onClick={() => onCreateFolder('')}
              title="Create folder"
              aria-label="Create folder"
              className="rounded p-1 text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>
          {activeFolders.length === 0 ? (
            <button
              type="button"
              onClick={() => onCreateFolder('')}
              className="w-full rounded-md px-2.5 py-2 text-left text-xs text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              No folders yet — click to create
            </button>
          ) : (
            <div className="space-y-0.5">{renderFolderBranch('', 0)}</div>
          )}
        </div>

        {/* Tags Section */}
        <div className="mt-6">
          <div className="mb-1.5 flex items-center justify-between px-2.5">
            <span className="text-xs font-medium text-[#6B7585] dark:text-[#8A94A6]">
              Tags
            </span>
            <button
              type="button"
              onClick={onManageTags}
              title="Manage tags"
              aria-label="Manage tags"
              className="rounded p-1 text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          {tags.length === 0 ? (
            <button
              type="button"
              onClick={onManageTags}
              className="w-full rounded-md px-2.5 py-2 text-left text-xs text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              No tags yet — click to add
            </button>
          ) : (
            <div className="space-y-0.5">
              {tags
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((tag) => {
                  const isSelected =
                    workspaceMode === 'vault' && scope.type === 'tag' && scope.slug === tag.slug;
                  const c = COLOR_MAP[tag.color] || COLOR_MAP.slate;
                  const count = counts.tagCounts.get(tag.slug) || 0;
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => select({ type: 'tag', slug: tag.slug })}
                      className={navItemClass(isSelected)}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className={`h-2 w-2 shrink-0 rounded-sm ${c.dot}`} />
                        <span className="truncate">{tag.name}</span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[#6B7585]">
                        {count || ''}
                      </span>
                    </button>
                  );
                })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom User & Theme Strip */}
      <div className="shrink-0 border-t border-[#E2E6EC] p-3 dark:border-[#263040]">
        <button
          type="button"
          onClick={onOpenCleanup}
          className="mb-2.5 flex w-full items-center justify-between rounded px-1.5 py-1 font-mono text-[11px] tabular-nums text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:text-[#8A94A6] dark:hover:bg-[#1C2430] dark:hover:text-white"
          title="Open Storage & duplicate cleanup"
        >
          <span>{localBytes > 0 ? 'Stored locally' : 'Storage & cleanup'}</span>
          <span>{localBytes > 0 ? formatBytes(localBytes) : 'Review'}</span>
        </button>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName}
                referrerPolicy="no-referrer"
                className="h-7 w-7 shrink-0 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1D4ED8] text-xs font-semibold text-white">
                {user.displayName.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-[#111827] dark:text-[#F3F5F8]">
                {user.displayName}
              </div>
              <div className="truncate text-[11px] text-[#6B7585] dark:text-[#8A94A6]">
                {user.email}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={onToggleTheme}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="flex h-7 w-7 items-center justify-center rounded text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              title="Sign out"
              aria-label="Sign out"
              className="flex h-7 w-7 items-center justify-center rounded text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-rose-600 dark:hover:bg-[#1C2430] dark:hover:text-rose-400"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop static sidebar */}
      <div className="hidden h-full shrink-0 lg:block">{sidebarContent}</div>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}

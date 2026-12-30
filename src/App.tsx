import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Globe,
  Grid3X3,
  List,
  Menu,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Square,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  COLOR_MAP,
  type AccentColor,
  type ActiveScope,
  type FolderRecord,
  type ItemKind,
  type SortDirection,
  type SortField,
  type TagRecord,
  type VaultItemRecord,
  type ViewMode,
} from './types';
import {
  auth,
  db,
  getFirebaseErrorMessage,
  handleFirestoreError,
  OperationType,
  signOutUser,
  testConnection,
} from './lib/firebase';
import { getStorageEstimate } from './lib/blobStore';
import {
  collectFilesFromDataTransfer,
  collectFilesFromFileList,
  formatBytes,
  formatRelativeDate,
  MAX_RECOMMENDED_FOLDER_BYTES,
  type CollectedUploadFile,
} from './lib/fileUtils';
import {
  buildFolderPathMap,
  getDescendantFolderIds,
  parseSmartQuery,
  searchFolders,
  searchVaultItems,
  type SearchMatch,
} from './lib/smartSearch';
import {
  bulkAddTagToItems,
  bulkMoveItems,
  createFolder,
  createLinkItem,
  createNoteItem,
  createTag,
  deleteTagAndDetach,
  ensureUserProfile,
  loadSampleWorkspace,
  moveFolder,
  moveItemToFolder,
  permanentlyDeleteFolderTree,
  permanentlyDeleteItems,
  reattachLocalFile,
  reindexItemText,
  setFolderTrashed,
  setItemsTrashed,
  toggleFolderStar,
  toggleItemStar,
  updateFolderDetails,
  updateItemDetails,
  updateItemTagsOnly,
  updateTag,
  updateUserTheme,
  uploadCollectedFiles,
  type UploadProgressInfo,
} from './lib/vaultService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CategoryIcon } from './components/FileIcons';
import { AiCommandModal } from './components/AiCommandModal';
import { ItemInspector } from './components/ItemInspector';
import { PyqAnalyzerView } from './components/PyqAnalyzerView';
import { ShortlistModal } from './components/ShortlistModal';
import { StorageCleanupModal } from './components/StorageCleanupModal';
import type { AiActionStep } from './lib/aiActions';
import { SignInScreen } from './components/SignInScreen';
import { SmartSearchBar } from './components/SmartSearchBar';
import {
  FolderModal,
  ManageTagsModal,
  MoveModal,
  NewLinkModal,
  NewNoteModal,
} from './components/VaultModals';
import { VaultSidebar } from './components/VaultSidebar';

const RECENT_SEARCH_KEY = 'folio_recent_searches';
const THEME_STORAGE_KEY = 'folio_theme';

type KindFilter = 'all' | ItemKind;

function readInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
}

function readRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

interface ToastState {
  message: string;
  tone: 'info' | 'success' | 'error';
}

function VaultWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profileSeeded, setProfileSeeded] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(readInitialTheme);

  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [items, setItems] = useState<VaultItemRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  const [workspaceMode, setWorkspaceMode] = useState<'vault' | 'pyq'>('vault');
  const [scope, setScope] = useState<ActiveScope>({ type: 'all' });
  const [searchText, setSearchText] = useState('');
  const [recentSearches, setRecentSearches] = useState<string[]>(readRecentSearches);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [includeSubfoldersInView, setIncludeSubfoldersInView] = useState(false);
  const [sortField, setSortField] = useState<SortField>('updatedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [bulkTagMenuOpen, setBulkTagMenuOpen] = useState(false);
  const [folderMenuId, setFolderMenuId] = useState<string | null>(null);

  // Modals
  const [folderModal, setFolderModal] = useState<{
    parentId: string;
    editing?: FolderRecord | null;
  } | null>(null);
  const [newNoteOpen, setNewNoteOpen] = useState(false);
  const [newLinkOpen, setNewLinkOpen] = useState(false);
  const [manageTagsOpen, setManageTagsOpen] = useState(false);
  const [shortlistFolderId, setShortlistFolderId] = useState<string | null>(null);
  const [aiCommandOpen, setAiCommandOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [dropFolderHighlightId, setDropFolderHighlightId] = useState<string | null>(null);
  const [moveModal, setMoveModal] = useState<{
    type: 'items' | 'folder';
    itemIds?: string[];
    folderId?: string;
  } | null>(null);

  // Drag & Drop + Upload progress
  const [draggingOver, setDraggingOver] = useState(false);
  const dragCounterRef = useRef(0);
  const [uploadStatus, setUploadStatus] = useState<UploadProgressInfo | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // Sync Tailwind v4 dark class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Startup connectivity check + Auth gate
  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          const prof = await ensureUserProfile(nextUser);
          setProfileSeeded(prof.seeded);
          if (prof.theme === 'dark' || prof.theme === 'light') {
            setTheme(prof.theme);
          }
        } catch (err) {
          showToast(getFirebaseErrorMessage(err), 'error');
        }
      } else {
        setFolders([]);
        setTags([]);
        setItems([]);
        setSelectedItemId(null);
        setCheckedIds(new Set());
        setDataLoading(false);
      }
    });
    return () => unsub();
  }, [showToast]);

  // Close dropdown menus on outside click & Cmd+J shortcut for Folio AI
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false);
      }
      setFolderMenuId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j' && user) {
        e.preventDefault();
        setAiCommandOpen((open) => !open);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [user]);

  // Subscribe to Firestore collections (owner-scoped, bounded with limit)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    setDataLoading(true);

    let loadedFlags = { folders: false, tags: false, items: false };
    const markLoaded = (key: keyof typeof loadedFlags) => {
      loadedFlags = { ...loadedFlags, [key]: true };
      if (loadedFlags.folders && loadedFlags.tags && loadedFlags.items) {
        setDataLoading(false);
      }
    };

    const foldersPath = `users/${uid}/folders`;
    const foldersQ = query(
      collection(db, foldersPath),
      where('ownerId', '==', uid),
      limit(1000),
    );
    const unsubFolders = onSnapshot(
      foldersQ,
      (snap) => {
        const list: FolderRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<FolderRecord, 'id'>),
        }));
        setFolders(list);
        markLoaded('folders');
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, foldersPath);
      },
    );

    const tagsPath = `users/${uid}/tags`;
    const tagsQ = query(
      collection(db, tagsPath),
      where('ownerId', '==', uid),
      limit(300),
    );
    const unsubTags = onSnapshot(
      tagsQ,
      (snap) => {
        const list: TagRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TagRecord, 'id'>),
        }));
        setTags(list);
        markLoaded('tags');
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, tagsPath);
      },
    );

    const itemsPath = `users/${uid}/items`;
    const itemsQ = query(
      collection(db, itemsPath),
      where('ownerId', '==', uid),
      limit(2000),
    );
    const unsubItems = onSnapshot(
      itemsQ,
      (snap) => {
        const list: VaultItemRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<VaultItemRecord, 'id'>),
        }));
        setItems(list);
        if (snap.size >= 2000) {
          showToast('Showing the first 2,000 items in your vault.', 'info');
        }
        markLoaded('items');
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, itemsPath);
      },
    );

    return () => {
      unsubFolders();
      unsubTags();
      unsubItems();
    };
  }, [authReady, uid, showToast]);

  // Clear selection when scope changes
  useEffect(() => {
    setCheckedIds(new Set());
  }, [scope, searchText]);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const tagBySlug = useMemo(() => new Map(tags.map((t) => [t.slug, t])), [tags]);
  const folderPathMap = useMemo(() => buildFolderPathMap(folders), [folders]);

  const activeFolderId = scope.type === 'folder' ? scope.folderId : '';

  const parsedQuery = useMemo(() => parseSmartQuery(searchText), [searchText]);
  const isSearching = Boolean(parsedQuery.raw);

  // Build visible folders & items for current scope / search
  const { visibleFolders, visibleItemMatches, scopeTitle, breadcrumbs } = useMemo(() => {
    const sortItems = (list: SearchMatch<VaultItemRecord>[]) => {
      if (isSearching && parsedQuery.terms.length > 0) return list; // keep relevance order
      return [...list].sort((a, b) => {
        const dir = sortDir === 'asc' ? 1 : -1;
        switch (sortField) {
          case 'name':
            return a.item.name.localeCompare(b.item.name) * dir;
          case 'sizeBytes':
            return (a.item.sizeBytes - b.item.sizeBytes) * dir;
          case 'category':
            return a.item.category.localeCompare(b.item.category) * dir;
          case 'updatedAt':
          default: {
            const am = a.item.updatedAt ? a.item.updatedAt.toMillis() : 0;
            const bm = b.item.updatedAt ? b.item.updatedAt.toMillis() : 0;
            return (am - bm) * dir;
          }
        }
      });
    };

    const crumbs: Array<{ label: string; scope: ActiveScope }> = [
      { label: 'All items', scope: { type: 'all' } },
    ];

    if (isSearching) {
      const matchedItems = searchVaultItems(
        items,
        folders,
        tags,
        parsedQuery,
        scope.type === 'trash',
      ).filter((m) => (kindFilter === 'all' ? true : m.item.kind === kindFilter));
      const matchedFolders = searchFolders(folders, parsedQuery, scope.type === 'trash');
      return {
        visibleFolders: matchedFolders,
        visibleItemMatches: sortItems(matchedItems),
        scopeTitle: `Search results`,
        breadcrumbs: [{ label: 'Search', scope }],
      };
    }

    let nextFolders: FolderRecord[] = [];
    let nextItems: VaultItemRecord[] = [];
    let title = 'All items';

    if (scope.type === 'all') {
      nextFolders = folders.filter((f) => !f.trashed && f.parentId === '');
      nextItems = items.filter((i) => !i.trashed && i.folderId === '');
      title = 'All items';
    } else if (scope.type === 'recent') {
      const weekAgo = Date.now() - 7 * 86400000;
      nextItems = items.filter(
        (i) => !i.trashed && (i.updatedAt ? i.updatedAt.toMillis() : 0) >= weekAgo,
      );
      title = 'Recent';
      crumbs.push({ label: 'Recent', scope });
    } else if (scope.type === 'starred') {
      nextFolders = folders.filter((f) => !f.trashed && f.starred);
      nextItems = items.filter((i) => !i.trashed && i.starred);
      title = 'Starred';
      crumbs.push({ label: 'Starred', scope });
    } else if (scope.type === 'untagged') {
      nextItems = items.filter((i) => !i.trashed && i.tags.length === 0);
      title = 'Untagged';
      crumbs.push({ label: 'Untagged', scope });
    } else if (scope.type === 'trash') {
      nextFolders = folders.filter((f) => f.trashed);
      nextItems = items.filter((i) => i.trashed);
      title = 'Trash';
      crumbs.push({ label: 'Trash', scope });
    } else if (scope.type === 'tag') {
      const t = tagBySlug.get(scope.slug);
      nextItems = items.filter((i) => !i.trashed && i.tags.includes(scope.slug));
      title = t ? t.name : scope.slug;
      crumbs.push({ label: `Tag: ${title}`, scope });
    } else if (scope.type === 'folder') {
      const current = folderById.get(scope.folderId);
      const activeFoldersList = folders.filter((f) => !f.trashed);
      nextFolders = activeFoldersList.filter((f) => f.parentId === scope.folderId);
      if (includeSubfoldersInView) {
        const descIds = getDescendantFolderIds(scope.folderId, activeFoldersList);
        nextItems = items.filter((i) => !i.trashed && i.folderId && descIds.has(i.folderId));
      } else {
        nextItems = items.filter((i) => !i.trashed && i.folderId === scope.folderId);
      }
      title = current ? current.name : 'Folder';

      // Build folder ancestor breadcrumbs
      const chain: FolderRecord[] = [];
      let cursor = current;
      let guard = 0;
      while (cursor && guard < 20) {
        chain.unshift(cursor);
        cursor = cursor.parentId ? folderById.get(cursor.parentId) : undefined;
        guard += 1;
      }
      for (const f of chain) {
        crumbs.push({ label: f.name, scope: { type: 'folder', folderId: f.id } });
      }
    } else if (scope.type === 'category') {
      nextItems = items.filter((i) => !i.trashed && i.category === scope.category);
      title = CATEGORY_LABELS[scope.category];
      crumbs.push({ label: title, scope });
    }

    const filteredItems =
      kindFilter === 'all' ? nextItems : nextItems.filter((i) => i.kind === kindFilter);

    const sortedFolders = [...nextFolders].sort((a, b) => a.name.localeCompare(b.name));
    const matches: SearchMatch<VaultItemRecord>[] = filteredItems.map((item) => ({
      item,
      score: 1,
      reasons: [],
      snippet: '',
    }));

    return {
      visibleFolders: sortedFolders,
      visibleItemMatches: sortItems(matches),
      scopeTitle: title,
      breadcrumbs: crumbs,
    };
  }, [
    isSearching,
    parsedQuery,
    items,
    folders,
    tags,
    scope,
    kindFilter,
    sortField,
    sortDir,
    folderById,
    tagBySlug,
    includeSubfoldersInView,
  ]);

  const totalVisibleBytes = useMemo(
    () => visibleItemMatches.reduce((sum, m) => sum + (m.item.sizeBytes || 0), 0),
    [visibleItemMatches],
  );

  const selectedMatch = useMemo(() => {
    if (!selectedItemId) return null;
    const found = visibleItemMatches.find((m) => m.item.id === selectedItemId);
    if (found) return found;
    const raw = items.find((i) => i.id === selectedItemId);
    return raw ? { item: raw, score: 1, reasons: [], snippet: '' } : null;
  }, [selectedItemId, visibleItemMatches, items]);

  const commitRecentSearch = useCallback((q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setRecentSearches((prev) => {
      const next = [trimmed, ...prev.filter((item) => item !== trimmed)].slice(0, 8);
      try {
        localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleToggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user) {
      await updateUserTheme(user.uid, next).catch(() => undefined);
    }
  };

  const runUpload = useCallback(
    async (collected: CollectedUploadFile[], emptyFolders: string[][] = []) => {
      if (!user) return;
      if (collected.length === 0 && emptyFolders.length === 0) return;

      const totalBytes = collected.reduce((sum, entry) => sum + (entry.file.size || 0), 0);
      const estimate = await getStorageEstimate();
      if (estimate && totalBytes > estimate.availableBytes && estimate.quotaBytes > 0) {
        showToast(
          `Low browser storage (${formatBytes(estimate.availableBytes)} free for ${formatBytes(totalBytes)}). Some files may save as metadata only.`,
          'info',
        );
      } else if (totalBytes > MAX_RECOMMENDED_FOLDER_BYTES) {
        showToast(
          `Uploading large folder (${formatBytes(totalBytes)}). Keep this tab open until finished.`,
          'info',
        );
      }

      const initialTags = scope.type === 'tag' ? [scope.slug] : [];
      const targetFolder = scope.type === 'folder' ? scope.folderId : '';

      const controller = new AbortController();
      uploadAbortRef.current = controller;

      setUploadStatus({
        done: 0,
        total: collected.length,
        uploadedBytes: 0,
        totalBytes,
        currentName: 'Preparing…',
      });
      try {
        const res = await uploadCollectedFiles(
          user.uid,
          collected,
          emptyFolders,
          folders,
          targetFolder,
          initialTags,
          (info) => {
            setUploadStatus(info);
          },
          controller.signal,
        );
        const parts: string[] = [];
        if (res.createdFolders > 0) {
          parts.push(`${res.createdFolders} folder${res.createdFolders === 1 ? '' : 's'}`);
        }
        if (res.createdItems > 0) {
          parts.push(`${res.createdItems} file${res.createdItems === 1 ? '' : 's'}`);
        }
        const suffix: string[] = [];
        if (res.totalBytes > 0) suffix.push(formatBytes(res.totalBytes));
        if (res.metadataOnlyCount > 0) {
          suffix.push(`${res.metadataOnlyCount} metadata-only`);
        }
        if (res.failedCount > 0) {
          suffix.push(`${res.failedCount} failed`);
        }
        const detail = suffix.length > 0 ? ` (${suffix.join(' · ')})` : '';
        if (res.cancelled) {
          showToast(`Upload cancelled. Saved ${parts.join(' and ') || '0 items'}${detail}.`, 'info');
        } else {
          showToast(
            `Saved ${parts.join(' and ') || 'items'} to vault${detail}.`,
            res.failedCount > 0 ? 'info' : 'success',
          );
        }
      } catch (err) {
        showToast(getFirebaseErrorMessage(err), 'error');
      } finally {
        uploadAbortRef.current = null;
        setUploadStatus(null);
      }
    },
    [user, scope, folders, showToast],
  );

  const handleDropMoveToFolder = useCallback(
    async (payload: { type: 'items' | 'folder'; ids: string[] }, destFolderId: string) => {
      if (!user || payload.ids.length === 0) return;
      const destName = destFolderId
        ? folderById.get(destFolderId)?.name || 'folder'
        : 'Vault root';
      try {
        if (payload.type === 'folder') {
          const movingFolderId = payload.ids[0];
          if (!movingFolderId || movingFolderId === destFolderId) return;
          const desc = getDescendantFolderIds(movingFolderId, folders);
          if (destFolderId && desc.has(destFolderId)) {
            showToast('Cannot move a folder into itself or a subfolder.', 'error');
            return;
          }
          const src = folderById.get(movingFolderId);
          if (src && src.parentId === destFolderId) return;
          await moveFolder(user.uid, movingFolderId, destFolderId);
          showToast(`Moved "${src?.name || 'folder'}" to ${destName}.`, 'success');
        } else {
          const targets = payload.ids.filter((id) => {
            const it = items.find((x) => x.id === id);
            return it && it.folderId !== destFolderId;
          });
          if (targets.length === 0) return;
          await bulkMoveItems(user.uid, targets, destFolderId);
          setCheckedIds(new Set());
          showToast(
            `Moved ${targets.length} item${targets.length === 1 ? '' : 's'} to ${destName}.`,
            'success',
          );
        }
      } catch (err) {
        showToast(getFirebaseErrorMessage(err), 'error');
      }
    },
    [user, folders, items, folderById, showToast],
  );

  // Drag-and-drop handlers for EXTERNAL files AND folders (ignores internal moves)
  const handleDragEnter = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-folio-move')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes('Files')) {
      setDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-folio-move')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDraggingOver(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-folio-move')) return;
    e.preventDefault();
  };

  const handleDrop = async (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-folio-move')) {
      setDropFolderHighlightId(null);
      return;
    }
    e.preventDefault();
    dragCounterRef.current = 0;
    setDraggingOver(false);
    if (!user) return;
    const { files, emptyFolders } = await collectFilesFromDataTransfer(e.dataTransfer);
    await runUpload(files, emptyFolders);
  };

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleChecked =
    visibleItemMatches.length > 0 &&
    visibleItemMatches.every((m) => checkedIds.has(m.item.id));

  const toggleCheckAll = () => {
    if (allVisibleChecked) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(visibleItemMatches.map((m) => m.item.id)));
    }
  };

  const checkedItems = useMemo(
    () => items.filter((i) => checkedIds.has(i.id)),
    [items, checkedIds],
  );

  const handleFolderTrash = async (folder: FolderRecord, trashed: boolean) => {
    if (!user) return;
    const descFolders = getDescendantFolderIds(folder.id, folders);
    const descItemIds = items
      .filter((it) => it.folderId && descFolders.has(it.folderId))
      .map((it) => it.id);
    try {
      await setFolderTrashed(user.uid, folder.id, trashed, Array.from(descFolders), descItemIds);
      if (scope.type === 'folder' && descFolders.has(scope.folderId) && trashed) {
        setScope({ type: 'all' });
      }
      showToast(trashed ? `Moved "${folder.name}" to trash.` : `Restored "${folder.name}".`, 'info');
    } catch (err) {
      showToast(getFirebaseErrorMessage(err), 'error');
    }
  };

  const handleFolderDeletePermanent = async (folder: FolderRecord) => {
    if (!user) return;
    const descFolders = getDescendantFolderIds(folder.id, folders);
    const itemsToDelete = items.filter((it) => it.folderId && descFolders.has(it.folderId));
    try {
      await permanentlyDeleteFolderTree(user.uid, Array.from(descFolders), itemsToDelete);
      if (selectedItemId && itemsToDelete.some((i) => i.id === selectedItemId)) {
        setSelectedItemId(null);
      }
      showToast(`Deleted "${folder.name}" permanently.`, 'info');
    } catch (err) {
      showToast(getFirebaseErrorMessage(err), 'error');
    }
  };

  const handleLoadSample = async () => {
    if (!user || seeding) return;
    setSeeding(true);
    try {
      await loadSampleWorkspace(user.uid);
      setProfileSeeded(true);
      showToast('Sample workspace loaded.', 'success');
    } catch (err) {
      showToast(getFirebaseErrorMessage(err), 'error');
    } finally {
      setSeeding(false);
    }
  };

  const isEmptyVault = folders.length === 0 && items.length === 0 && tags.length === 0;

  // Loading auth screen
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FB] text-sm text-[#6B7585] dark:bg-[#0D1117] dark:text-[#8A94A6]">
        Loading Folio…
      </div>
    );
  }

  // Unauthenticated landing & sign-in
  if (!user) {
    return <SignInScreen />;
  }

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className="relative flex h-screen w-full overflow-hidden bg-[#F8F9FB] text-[#111827] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
    >
      {/* Hidden native inputs for files and entire folder trees */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={async (e) => {
          if (e.target.files && e.target.files.length > 0) {
            const collected = collectFilesFromFileList(e.target.files);
            await runUpload(collected);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) el.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        {...({ webkitdirectory: '' } as Record<string, string>)}
        className="hidden"
        onChange={async (e) => {
          if (e.target.files && e.target.files.length > 0) {
            const collected = collectFilesFromFileList(e.target.files);
            await runUpload(collected);
          }
          e.target.value = '';
        }}
      />

      {/* Full-viewport drag-and-drop overlay */}
      {draggingOver && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#1D4ED8]/10 backdrop-blur-[1px]">
          <div className="rounded-xl border-2 border-dashed border-[#1D4ED8] bg-white px-10 py-8 text-center shadow-xl dark:border-[#60A5FA] dark:bg-[#151B24]">
            <Upload className="mx-auto h-8 w-8 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <p className="mt-3 font-display text-base font-semibold">
              Drop files or folders to store
            </p>
            <p className="mt-1 text-xs text-[#6B7585] dark:text-[#8A94A6]">
              Nested folder structure is preserved automatically
              {activeFolderId && folderById.get(activeFolderId)
                ? ` inside “${folderById.get(activeFolderId)!.name}”`
                : ''}
            </p>
          </div>
        </div>
      )}

      {/* Left Sidebar */}
      <VaultSidebar
        user={{
          displayName: user.displayName || user.email?.split('@')[0] || 'User',
          email: user.email || '',
          photoURL: user.photoURL || '',
        }}
        folders={folders}
        tags={tags}
        items={items}
        scope={scope}
        onSelectScope={(next) => {
          setWorkspaceMode('vault');
          setScope(next);
          setSearchText('');
        }}
        onCreateFolder={(parentId) => setFolderModal({ parentId, editing: null })}
        onManageTags={() => setManageTagsOpen(true)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onSignOut={() => void signOutUser()}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onOpenCleanup={() => setCleanupOpen(true)}
        workspaceMode={workspaceMode}
        onSelectMode={setWorkspaceMode}
        onDropMoveToFolder={(payload, destFolderId) => {
          void handleDropMoveToFolder(payload, destFolderId);
        }}
      />

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#E2E6EC] bg-white px-4 dark:border-[#263040] dark:bg-[#151B24] lg:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open menu"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#525C6B] hover:bg-[#F1F3F6] lg:hidden dark:text-[#9AA5B4] dark:hover:bg-[#1C2430]"
            >
              <Menu className="h-5 w-5" />
            </button>

            <SmartSearchBar
              value={searchText}
              onChange={setSearchText}
              tags={tags}
              folders={folders}
              recentSearches={recentSearches}
              onCommitSearch={commitRecentSearch}
              resultCount={isSearching ? visibleItemMatches.length + visibleFolders.length : undefined}
            />
          </div>

          {/* Primary Action Dropdown */}
          <div ref={newMenuRef} className="relative shrink-0">
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex h-9 items-center gap-1.5 rounded-l-md bg-[#1D4ED8] px-3.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                <span className="hidden sm:inline">Upload</span>
              </button>
              <button
                type="button"
                onClick={() => setNewMenuOpen((o) => !o)}
                aria-label="More create and upload options"
                className="flex h-9 w-8 items-center justify-center rounded-r-md border-l border-white/20 bg-[#1D4ED8] text-white transition-colors hover:bg-[#1E40AF]"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>

            {newMenuOpen && (
              <div className="absolute right-0 top-11 z-40 w-52 overflow-hidden rounded-lg border border-[#E2E6EC] bg-white py-1 shadow-lg dark:border-[#263040] dark:bg-[#151B24]">
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#111827] hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                >
                  <Upload className="h-4 w-4 text-[#6B7585]" />
                  <span>Upload files</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    folderInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#111827] hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                >
                  <FolderUp className="h-4 w-4 text-[#6B7585]" />
                  <span>Upload folder</span>
                </button>
                <div className="my-1 border-t border-[#E2E6EC] dark:border-[#263040]" />
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setFolderModal({ parentId: activeFolderId, editing: null });
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#111827] hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                >
                  <FolderPlus className="h-4 w-4 text-[#6B7585]" />
                  <span>New folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setNewNoteOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#111827] hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                >
                  <StickyNote className="h-4 w-4 text-[#6B7585]" />
                  <span>New note</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setNewLinkOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#111827] hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                >
                  <Globe className="h-4 w-4 text-[#6B7585]" />
                  <span>Save link</span>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Body Split: Content + Optional Inspector */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {workspaceMode === 'pyq' ? (
            <PyqAnalyzerView
              uid={user.uid}
              folders={folders}
              items={items}
              theme={theme}
              onSelectItem={(itemId) => setSelectedItemId(itemId)}
              onSaveAsNote={async (data) => {
                const noteId = await createNoteItem(user.uid, data);
                setSelectedItemId(noteId);
              }}
              onBackToVault={() => setWorkspaceMode('vault')}
              onNotify={(msg, tone) => showToast(msg, tone)}
            />
          ) : (
            /* Main Document Area */
            <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-4 py-5 lg:px-8">
            {/* Upload Progress Bar */}
            {uploadStatus && (
              <div className="mb-4 rounded-lg border border-[#1D4ED8]/25 bg-white px-4 py-3 dark:border-[#60A5FA]/30 dark:bg-[#151B24]">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate font-medium">
                    Uploading {uploadStatus.currentName}
                  </span>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="font-mono tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                      {uploadStatus.totalBytes > 0
                        ? `${formatBytes(uploadStatus.uploadedBytes)} / ${formatBytes(uploadStatus.totalBytes)} · `
                        : ''}
                      {uploadStatus.done}/{uploadStatus.total}
                    </span>
                    <button
                      type="button"
                      onClick={() => uploadAbortRef.current?.abort()}
                      className="font-medium text-rose-600 hover:underline dark:text-rose-400"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E6EC] dark:bg-[#263040]">
                  <div
                    className="h-full bg-[#1D4ED8] transition-all duration-150 dark:bg-[#60A5FA]"
                    style={{
                      width: `${
                        uploadStatus.totalBytes > 0
                          ? Math.min(100, Math.round((uploadStatus.uploadedBytes / uploadStatus.totalBytes) * 100))
                          : uploadStatus.total > 0
                          ? Math.round((uploadStatus.done / uploadStatus.total) * 100)
                          : 35
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Breadcrumbs & Title Row */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                {breadcrumbs.length > 1 && (
                  <nav aria-label="Breadcrumb" className="mb-1 flex flex-wrap items-center gap-1 text-xs text-[#6B7585] dark:text-[#8A94A6]">
                    {breadcrumbs.map((b, idx) => (
                      <span key={`${b.label}-${idx}`} className="inline-flex items-center gap-1">
                        {idx > 0 && <ChevronRight className="h-3 w-3" />}
                        <button
                          type="button"
                          onClick={() => {
                            setSearchText('');
                            setScope(b.scope);
                          }}
                          className={`truncate hover:text-[#111827] dark:hover:text-white ${
                            idx === breadcrumbs.length - 1
                              ? 'font-medium text-[#111827] dark:text-[#F3F5F8]'
                              : ''
                          }`}
                        >
                          {b.label}
                        </button>
                      </span>
                    ))}
                  </nav>
                )}
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-[#F3F5F8]">
                  {scopeTitle}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                  {visibleFolders.length > 0 && (
                    <>
                      <span>
                        {visibleFolders.length} folder{visibleFolders.length === 1 ? '' : 's'}
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span>
                    {visibleItemMatches.length} item{visibleItemMatches.length === 1 ? '' : 's'}
                  </span>
                  {totalVisibleBytes > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(totalVisibleBytes)}</span>
                    </>
                  )}
                </div>
              </div>

              {/* Filter, Sort & View Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {scope.type !== 'trash' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setAiCommandOpen(true)}
                      title="Open Folio AI (Cmd+J)"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D4ED8]/10 px-3 text-xs font-medium text-[#1D4ED8] transition-colors hover:bg-[#1D4ED8]/15 whitespace-nowrap shrink-0 dark:bg-[#60A5FA]/15 dark:text-[#93C5FD] dark:hover:bg-[#60A5FA]/25"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      <span>Folio AI</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShortlistFolderId(activeFolderId)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 text-xs font-medium text-[#111827] transition-colors hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8] whitespace-nowrap shrink-0 dark:border-[#263040] dark:bg-[#151B24] dark:text-[#F3F5F8] dark:hover:border-[#60A5FA]/50 dark:hover:text-[#60A5FA]"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      <span>Shortlist</span>
                    </button>
                  </>
                )}

                {scope.type === 'folder' && !isSearching && (
                  <button
                    type="button"
                    onClick={() => setIncludeSubfoldersInView((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      includeSubfoldersInView
                        ? 'border-[#1D4ED8]/40 bg-[#1D4ED8]/10 text-[#1D4ED8] dark:border-[#60A5FA]/40 dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]'
                        : 'border-[#E2E6EC] bg-white text-[#525C6B] hover:text-[#111827] dark:border-[#263040] dark:bg-[#151B24] dark:text-[#9AA5B4] dark:hover:text-white'
                    }`}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>All subfolders</span>
                  </button>
                )}

                <div className="flex items-center rounded-md bg-[#E9EDF2] p-0.5 dark:bg-[#151B24]">
                  {(['all', 'file', 'note', 'link'] as KindFilter[]).map((k) => {
                    const active = kindFilter === k;
                    const label =
                      k === 'all' ? 'All' : k === 'file' ? 'Files' : k === 'note' ? 'Notes' : 'Links';
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setKindFilter(k)}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white text-[#111827] shadow-sm dark:bg-[#263040] dark:text-white'
                            : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <select
                  aria-label="Sort items"
                  value={`${sortField}:${sortDir}`}
                  onChange={(e) => {
                    const [f, d] = e.target.value.split(':') as [SortField, SortDirection];
                    setSortField(f);
                    setSortDir(d);
                  }}
                  className="h-8 rounded-md border border-[#E2E6EC] bg-white px-2.5 text-xs text-[#374151] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#151B24] dark:text-[#C9D1DC]"
                >
                  <option value="updatedAt:desc">Recently updated</option>
                  <option value="name:asc">Name A–Z</option>
                  <option value="name:desc">Name Z–A</option>
                  <option value="sizeBytes:desc">Largest first</option>
                  <option value="sizeBytes:asc">Smallest first</option>
                  <option value="category:asc">Type</option>
                </select>

                <div className="flex items-center rounded-md border border-[#E2E6EC] bg-white p-0.5 dark:border-[#263040] dark:bg-[#151B24]">
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    title="List view"
                    aria-label="List view"
                    className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                      viewMode === 'list'
                        ? 'bg-[#F1F3F6] text-[#111827] dark:bg-[#263040] dark:text-white'
                        : 'text-[#6B7585] hover:text-[#111827] dark:hover:text-white'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    title="Grid view"
                    aria-label="Grid view"
                    className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                      viewMode === 'grid'
                        ? 'bg-[#F1F3F6] text-[#111827] dark:bg-[#263040] dark:text-white'
                        : 'text-[#6B7585] hover:text-[#111827] dark:hover:text-white'
                    }`}
                  >
                    <Grid3X3 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Active Search Summary Bar */}
            {isSearching && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E6EC] pb-3 text-xs dark:border-[#263040]">
                <div className="flex flex-wrap items-center gap-2 text-[#525C6B] dark:text-[#9AA5B4]">
                  <span>Query:</span>
                  <span className="font-mono text-[#111827] dark:text-[#F3F5F8]">
                    {searchText}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className="font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                >
                  Clear search
                </button>
              </div>
            )}

            {/* Bulk Selection Action Bar */}
            {checkedIds.size > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1D4ED8]/25 bg-white px-4 py-2.5 dark:border-[#60A5FA]/30 dark:bg-[#151B24]">
                <div className="flex items-center gap-3 text-sm font-medium">
                  <button
                    type="button"
                    onClick={() => setCheckedIds(new Set())}
                    aria-label="Clear selection"
                    className="text-[#6B7585] hover:text-[#111827] dark:hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                  <span className="tabular-nums">{checkedIds.size} selected</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {scope.type !== 'trash' ? (
                    <>
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setBulkTagMenuOpen((o) => !o)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] px-3 text-xs font-medium hover:bg-[#F1F3F6] dark:border-[#263040] dark:hover:bg-[#1C2430]"
                        >
                          <Tag className="h-3.5 w-3.5" />
                          Add tag
                        </button>
                        {bulkTagMenuOpen && (
                          <div className="absolute right-0 top-9 z-30 w-48 rounded-lg border border-[#E2E6EC] bg-white py-1 shadow-lg dark:border-[#263040] dark:bg-[#151B24]">
                            {tags.length === 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setBulkTagMenuOpen(false);
                                  setManageTagsOpen(true);
                                }}
                                className="w-full px-3 py-2 text-left text-xs text-[#1D4ED8] hover:bg-[#F1F3F6] dark:text-[#60A5FA]"
                              >
                                Create your first tag…
                              </button>
                            ) : (
                              tags.map((t) => {
                                const c = COLOR_MAP[t.color] || COLOR_MAP.slate;
                                return (
                                  <button
                                    key={t.id}
                                    type="button"
                                    onClick={async () => {
                                      setBulkTagMenuOpen(false);
                                      await bulkAddTagToItems(user.uid, checkedItems, t.slug);
                                      showToast(`Tagged ${checkedItems.length} item${checkedItems.length === 1 ? '' : 's'} with "${t.name}".`, 'success');
                                    }}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-[#F1F3F6] dark:hover:bg-[#1C2430]"
                                  >
                                    <span className={`h-2 w-2 rounded-sm ${c.dot}`} />
                                    <span className="truncate">{t.name}</span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setMoveModal({ type: 'items', itemIds: Array.from(checkedIds) })
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] px-3 text-xs font-medium hover:bg-[#F1F3F6] dark:border-[#263040] dark:hover:bg-[#1C2430]"
                      >
                        <FolderInput className="h-3.5 w-3.5" />
                        Move
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ids = Array.from(checkedIds);
                          await setItemsTrashed(user.uid, ids, true);
                          if (selectedItemId && checkedIds.has(selectedItemId)) {
                            setSelectedItemId(null);
                          }
                          setCheckedIds(new Set());
                          showToast(`Moved ${ids.length} item${ids.length === 1 ? '' : 's'} to trash.`);
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 px-3 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-900/60 dark:text-rose-400 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Trash
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const ids = Array.from(checkedIds);
                          await setItemsTrashed(user.uid, ids, false);
                          setCheckedIds(new Set());
                          showToast(`Restored ${ids.length} item${ids.length === 1 ? '' : 's'}.`, 'success');
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] px-3 text-xs font-medium hover:bg-[#F1F3F6] dark:border-[#263040] dark:hover:bg-[#1C2430]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await permanentlyDeleteItems(user.uid, checkedItems);
                          if (selectedItemId && checkedIds.has(selectedItemId)) {
                            setSelectedItemId(null);
                          }
                          setCheckedIds(new Set());
                          showToast('Deleted selected items permanently.');
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete permanently
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Loading Skeleton */}
            {dataLoading ? (
              <div className="mt-6 space-y-2">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-11 animate-pulse rounded-md border border-[#E2E6EC] bg-white dark:border-[#263040] dark:bg-[#151B24]"
                  />
                ))}
              </div>
            ) : visibleFolders.length === 0 && visibleItemMatches.length === 0 ? (
              /* Empty State */
              <div className="mt-10 flex flex-col items-center justify-center rounded-lg border border-dashed border-[#CBD5E1] bg-white px-6 py-16 text-center dark:border-[#263040] dark:bg-[#151B24]">
                <Folder className="h-10 w-10 text-[#94A3B8]" />
                <h2 className="mt-4 font-display text-lg font-semibold tracking-tight">
                  {isSearching
                    ? 'No matching documents'
                    : scope.type === 'trash'
                    ? 'Trash is empty'
                    : isEmptyVault
                    ? 'Your vault is ready'
                    : 'Nothing here yet'}
                </h2>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
                  {isSearching
                    ? 'Try loosening a filter operator or searching by a different keyword, tag, or folder name.'
                    : scope.type === 'trash'
                    ? 'Items moved to Trash can be restored or permanently deleted here.'
                    : 'Upload any file or entire folder tree, drag items straight onto this window, or create a note or link.'}
                </p>

                {!isSearching && scope.type !== 'trash' && (
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-10 items-center gap-2 rounded-md bg-[#1D4ED8] px-4 text-sm font-medium text-white hover:bg-[#1E40AF]"
                    >
                      <Upload className="h-4 w-4" />
                      Upload files
                    </button>
                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="inline-flex h-10 items-center gap-2 rounded-md border border-[#E2E6EC] bg-white px-4 text-sm font-medium text-[#111827] hover:bg-[#F1F3F6] dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                    >
                      <FolderUp className="h-4 w-4" />
                      Upload folder
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewNoteOpen(true)}
                      className="inline-flex h-10 items-center gap-2 rounded-md border border-[#E2E6EC] bg-white px-4 text-sm font-medium text-[#111827] hover:bg-[#F1F3F6] dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                    >
                      <Plus className="h-4 w-4" />
                      New note
                    </button>
                    {isEmptyVault && !profileSeeded && (
                      <button
                        type="button"
                        onClick={handleLoadSample}
                        disabled={seeding}
                        className="inline-flex h-10 items-center gap-2 rounded-md px-4 text-sm font-medium text-[#1D4ED8] hover:bg-[#1D4ED8]/10 disabled:opacity-60 dark:text-[#60A5FA]"
                      >
                        <FolderOpen className="h-4 w-4" />
                        {seeding ? 'Loading sample…' : 'Load sample workspace'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Populated Folders + Items */
              <div className="mt-5 space-y-6 pb-8">
                {/* Folders Section */}
                {visibleFolders.length > 0 && (
                  <section>
                    <h2 className="mb-2 text-xs font-medium text-[#6B7585] dark:text-[#8A94A6]">
                      Folders
                    </h2>
                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {visibleFolders.map((folder) => {
                        const c = COLOR_MAP[folder.color] || COLOR_MAP.slate;
                        const activeFoldersForCount = folders.filter((f) => !f.trashed);
                        const subCount = activeFoldersForCount.filter(
                          (f) => f.parentId === folder.id,
                        ).length;
                        const descSet = folder.trashed
                          ? new Set([folder.id])
                          : getDescendantFolderIds(folder.id, activeFoldersForCount);
                        const itemCount = items.filter(
                          (i) => (folder.trashed ? i.trashed : !i.trashed) && i.folderId && descSet.has(i.folderId),
                        ).length;
                        const menuOpen = folderMenuId === folder.id;
                        const isDropTarget = dropFolderHighlightId === folder.id;

                        return (
                          <div
                            key={folder.id}
                            draggable={!folder.trashed}
                            onDragStart={(e) => {
                              if (folder.trashed) return;
                              e.dataTransfer.setData(
                                'application/x-folio-move',
                                JSON.stringify({ type: 'folder', ids: [folder.id] }),
                              );
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragOver={(e) => {
                              if (
                                !folder.trashed &&
                                e.dataTransfer.types.includes('application/x-folio-move')
                              ) {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                if (dropFolderHighlightId !== folder.id) {
                                  setDropFolderHighlightId(folder.id);
                                }
                              }
                            }}
                            onDragLeave={() => {
                              if (dropFolderHighlightId === folder.id) {
                                setDropFolderHighlightId(null);
                              }
                            }}
                            onDrop={(e) => {
                              const raw = e.dataTransfer.getData('application/x-folio-move');
                              if (!raw || folder.trashed) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setDropFolderHighlightId(null);
                              try {
                                const parsed = JSON.parse(raw) as {
                                  type?: 'items' | 'folder';
                                  ids?: string[];
                                };
                                if (
                                  (parsed.type === 'items' || parsed.type === 'folder') &&
                                  Array.isArray(parsed.ids)
                                ) {
                                  void handleDropMoveToFolder(
                                    { type: parsed.type, ids: parsed.ids },
                                    folder.id,
                                  );
                                }
                              } catch {
                                // ignore invalid drag payload
                              }
                            }}
                            className={`group relative flex items-center justify-between gap-2 rounded-lg border bg-white px-3.5 py-2.5 transition-colors dark:bg-[#151B24] ${
                              isDropTarget
                                ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 ring-2 ring-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#60A5FA]/15 dark:ring-[#60A5FA]'
                                : 'border-[#E2E6EC] hover:border-[#CBD5E1] hover:bg-[#FAFBFC] dark:border-[#263040] dark:hover:border-[#36445A] dark:hover:bg-[#1C2430]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (!folder.trashed) {
                                  setSearchText('');
                                  setScope({ type: 'folder', folderId: folder.id });
                                }
                              }}
                              className="flex min-w-0 flex-1 items-center gap-3 text-left"
                            >
                              <Folder className={`h-5 w-5 shrink-0 ${c.text}`} />
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                                  {folder.name}
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                                  {subCount > 0 ? `${subCount} sub · ` : ''}
                                  {itemCount} item{itemCount === 1 ? '' : 's'}
                                </div>
                              </div>
                            </button>

                            <div className="flex shrink-0 items-center">
                              {folder.starred && !folder.trashed && (
                                <Star className="mr-1 h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFolderMenuId(menuOpen ? null : folder.id);
                                }}
                                aria-label={`Folder options for ${folder.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded text-[#6B7585] hover:bg-[#E2E6EC] hover:text-[#111827] dark:hover:bg-[#263040] dark:hover:text-white"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </button>
                            </div>

                            {menuOpen && (
                              <div
                                onMouseDown={(e) => e.stopPropagation()}
                                className="absolute right-2 top-11 z-30 w-44 rounded-lg border border-[#E2E6EC] bg-white py-1 shadow-lg dark:border-[#263040] dark:bg-[#151B24]"
                              >
                                {!folder.trashed ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFolderMenuId(null);
                                        setShortlistFolderId(folder.id);
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-[#1D4ED8] hover:bg-[#F1F3F6] dark:text-[#60A5FA] dark:hover:bg-[#1C2430]"
                                    >
                                      <Wand2 className="h-3.5 w-3.5" />
                                      <span>Shortlist with AI</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFolderMenuId(null);
                                        setFolderModal({ parentId: folder.parentId, editing: folder });
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#F1F3F6] dark:hover:bg-[#1C2430]"
                                    >
                                      Rename / edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setFolderMenuId(null);
                                        await toggleFolderStar(user.uid, folder.id, !folder.starred);
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#F1F3F6] dark:hover:bg-[#1C2430]"
                                    >
                                      {folder.starred ? 'Remove star' : 'Star folder'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFolderMenuId(null);
                                        setMoveModal({ type: 'folder', folderId: folder.id });
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#F1F3F6] dark:hover:bg-[#1C2430]"
                                    >
                                      Move folder
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setFolderMenuId(null);
                                        await handleFolderTrash(folder, true);
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                                    >
                                      Move to trash
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setFolderMenuId(null);
                                        await handleFolderTrash(folder, false);
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-xs hover:bg-[#F1F3F6] dark:hover:bg-[#1C2430]"
                                    >
                                      Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setFolderMenuId(null);
                                        await handleFolderDeletePermanent(folder);
                                      }}
                                      className="w-full px-3 py-1.5 text-left text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                                    >
                                      Delete permanently
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Items Section */}
                {visibleItemMatches.length > 0 && (
                  <section>
                    <h2 className="mb-2 text-xs font-medium text-[#6B7585] dark:text-[#8A94A6]">
                      Items
                    </h2>

                    {viewMode === 'list' ? (
                      <div className="overflow-x-auto rounded-lg border border-[#E2E6EC] bg-white dark:border-[#263040] dark:bg-[#151B24]">
                        <table className="w-full min-w-[600px] border-collapse text-left text-sm">
                          <thead>
                            <tr className="border-b border-[#E2E6EC] text-xs font-medium text-[#6B7585] dark:border-[#263040] dark:text-[#8A94A6]">
                              <th className="w-10 px-3 py-2.5">
                                <button
                                  type="button"
                                  onClick={toggleCheckAll}
                                  aria-label={allVisibleChecked ? 'Unselect all' : 'Select all'}
                                  className="flex items-center justify-center text-[#6B7585] hover:text-[#111827] dark:hover:text-white"
                                >
                                  {allVisibleChecked ? (
                                    <CheckSquare className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                                  ) : (
                                    <Square className="h-4 w-4" />
                                  )}
                                </button>
                              </th>
                              <th className="px-2 py-2.5">Name</th>
                              <th className="hidden px-3 py-2.5 md:table-cell">Tags</th>
                              {(isSearching || scope.type !== 'folder' || includeSubfoldersInView) && (
                                <th className="hidden px-3 py-2.5 lg:table-cell">Location</th>
                              )}
                              <th className="w-24 px-3 py-2.5 text-right">Size</th>
                              <th className="w-28 px-3 py-2.5 text-right">Updated</th>
                              <th className="w-10 px-2 py-2.5" />
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E2E6EC] dark:divide-[#263040]">
                            {visibleItemMatches.map((match) => {
                              const { item, reasons, snippet } = match;
                              const isSelected = selectedItemId === item.id;
                              const isChecked = checkedIds.has(item.id);
                              const locationLabel = item.folderId
                                ? folderPathMap.get(item.folderId) || 'Folder'
                                : 'Root';

                              return (
                                <tr
                                  key={item.id}
                                  draggable={!item.trashed}
                                  onDragStart={(e) => {
                                    if (item.trashed) return;
                                    const ids = checkedIds.has(item.id)
                                      ? Array.from(checkedIds)
                                      : [item.id];
                                    e.dataTransfer.setData(
                                      'application/x-folio-move',
                                      JSON.stringify({ type: 'items', ids }),
                                    );
                                    e.dataTransfer.effectAllowed = 'move';
                                  }}
                                  onClick={() => setSelectedItemId(item.id)}
                                  className={`group cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-[#1D4ED8]/[0.06] dark:bg-[#60A5FA]/10'
                                      : 'hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]'
                                  }`}
                                >
                                  <td
                                    className="px-3 py-2.5"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleCheck(item.id);
                                    }}
                                  >
                                    <button
                                      type="button"
                                      aria-label={`Select ${item.name}`}
                                      className="flex items-center justify-center text-[#94A3B8] hover:text-[#111827] dark:hover:text-white"
                                    >
                                      {isChecked ? (
                                        <CheckSquare className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                                      ) : (
                                        <Square className="h-4 w-4" />
                                      )}
                                    </button>
                                  </td>
                                  <td className="max-w-[320px] px-2 py-2.5">
                                    <div className="flex items-center gap-2.5">
                                      <CategoryIcon
                                        category={item.category}
                                        className="h-4 w-4 shrink-0"
                                      />
                                      <div className="min-w-0">
                                        <div className="truncate font-medium text-[#111827] dark:text-[#F3F5F8]">
                                          {item.name}
                                        </div>
                                        {isSearching && (reasons.length > 0 || snippet) && (
                                          <div className="mt-0.5 truncate text-[11px] text-[#6B7585] dark:text-[#8A94A6]">
                                            {reasons.join(' · ')}
                                            {snippet ? ` — ${snippet}` : ''}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="hidden max-w-[220px] px-3 py-2.5 md:table-cell">
                                    {item.tags.length === 0 ? (
                                      <span className="text-xs text-[#94A3B8]">—</span>
                                    ) : (
                                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                        {item.tags.slice(0, 3).map((slug) => {
                                          const tagDef = tagBySlug.get(slug);
                                          const c = tagDef ? COLOR_MAP[tagDef.color] : COLOR_MAP.slate;
                                          return (
                                            <button
                                              key={slug}
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setSearchText('');
                                                setScope({ type: 'tag', slug });
                                              }}
                                              className="inline-flex items-center gap-1.5 text-xs text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:text-white"
                                            >
                                              <span className={`h-1.5 w-1.5 rounded-sm ${c.dot}`} />
                                              <span className="truncate max-w-[90px]">
                                                {tagDef ? tagDef.name : slug}
                                              </span>
                                            </button>
                                          );
                                        })}
                                        {item.tags.length > 3 && (
                                          <span className="font-mono text-[11px] text-[#6B7585]">
                                            +{item.tags.length - 3}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                  {(isSearching || scope.type !== 'folder' || includeSubfoldersInView) && (
                                    <td className="hidden max-w-[180px] truncate px-3 py-2.5 text-xs text-[#6B7585] dark:text-[#8A94A6] lg:table-cell">
                                      {locationLabel}
                                    </td>
                                  )}
                                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                                    {item.kind === 'link' ? 'Link' : formatBytes(item.sizeBytes)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                                    {formatRelativeDate(item.updatedAt ? item.updatedAt.toDate() : null)}
                                  </td>
                                  <td
                                    className="px-2 py-2.5 text-right"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void toggleItemStar(user.uid, item.id, !item.starred);
                                    }}
                                  >
                                    <button
                                      type="button"
                                      aria-label={item.starred ? `Unstar ${item.name}` : `Star ${item.name}`}
                                      className={`flex h-7 w-7 items-center justify-center rounded transition-opacity ${
                                        item.starred
                                          ? 'text-amber-500 opacity-100'
                                          : 'text-[#94A3B8] opacity-0 hover:text-amber-500 group-hover:opacity-100'
                                      }`}
                                    >
                                      <Star className={`h-3.5 w-3.5 ${item.starred ? 'fill-current' : ''}`} />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      /* Grid View */
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {visibleItemMatches.map((match) => {
                          const { item } = match;
                          const isSelected = selectedItemId === item.id;
                          return (
                            <div
                              key={item.id}
                              draggable={!item.trashed}
                              onDragStart={(e) => {
                                if (item.trashed) return;
                                const ids = checkedIds.has(item.id)
                                  ? Array.from(checkedIds)
                                  : [item.id];
                                e.dataTransfer.setData(
                                  'application/x-folio-move',
                                  JSON.stringify({ type: 'items', ids }),
                                );
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onClick={() => setSelectedItemId(item.id)}
                              className={`group flex cursor-pointer flex-col rounded-lg border bg-white p-4 transition-colors dark:bg-[#151B24] ${
                                isSelected
                                  ? 'border-[#1D4ED8] bg-[#1D4ED8]/[0.03] dark:border-[#60A5FA]'
                                  : 'border-[#E2E6EC] hover:border-[#CBD5E1] dark:border-[#263040] dark:hover:border-[#36445A]'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <CategoryIcon category={item.category} className="h-5 w-5" />
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void toggleItemStar(user.uid, item.id, !item.starred);
                                  }}
                                  aria-label={item.starred ? `Unstar ${item.name}` : `Star ${item.name}`}
                                  className={`transition-opacity ${
                                    item.starred
                                      ? 'text-amber-500 opacity-100'
                                      : 'text-[#94A3B8] opacity-0 hover:text-amber-500 group-hover:opacity-100'
                                  }`}
                                >
                                  <Star className={`h-4 w-4 ${item.starred ? 'fill-current' : ''}`} />
                                </button>
                              </div>
                              <div className="mt-3 truncate text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                                {item.name}
                              </div>
                              <div className="mt-1 flex items-center gap-2 font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                                <span>
                                  {item.kind === 'link' ? 'Link' : formatBytes(item.sizeBytes)}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {formatRelativeDate(item.updatedAt ? item.updatedAt.toDate() : null)}
                                </span>
                              </div>
                              {item.tags.length > 0 && (
                                <div className="mt-3 flex flex-wrap gap-x-2 gap-y-1 border-t border-[#E2E6EC] pt-2.5 dark:border-[#263040]">
                                  {item.tags.slice(0, 3).map((slug) => {
                                    const tagDef = tagBySlug.get(slug);
                                    const c = tagDef ? COLOR_MAP[tagDef.color] : COLOR_MAP.slate;
                                    return (
                                      <span
                                        key={slug}
                                        className="inline-flex items-center gap-1.5 text-[11px] text-[#525C6B] dark:text-[#9AA5B4]"
                                      >
                                        <span className={`h-1.5 w-1.5 rounded-sm ${c.dot}`} />
                                        <span className="truncate max-w-[80px]">
                                          {tagDef ? tagDef.name : slug}
                                        </span>
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </main>
          )}

          {/* Right Item Inspector & Preview Panel */}
          {selectedMatch && (
            <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[430px] shadow-2xl md:static md:w-auto md:shadow-none">
              <ItemInspector
                item={selectedMatch.item}
                folders={folders}
                tags={tags}
                matchReasons={isSearching ? selectedMatch.reasons : undefined}
                matchSnippet={isSearching ? selectedMatch.snippet : undefined}
                onClose={() => setSelectedItemId(null)}
                onSaveDetails={async (updates) => {
                  await updateItemDetails(user.uid, selectedMatch.item, updates);
                  showToast('Saved changes.', 'success');
                }}
                onUpdateTags={async (nextTags) => {
                  await updateItemTagsOnly(user.uid, selectedMatch.item.id, nextTags);
                }}
                onCreateAndAttachTag={async (rawName) => {
                  const created = await createTag(user.uid, { name: rawName, color: 'cobalt' }, tags);
                  if (created) {
                    const next = Array.from(new Set([...selectedMatch.item.tags, created.slug]));
                    await updateItemTagsOnly(user.uid, selectedMatch.item.id, next);
                    showToast(`Added tag "${created.name}".`, 'success');
                  }
                }}
                onMoveFolder={async (folderId) => {
                  await moveItemToFolder(user.uid, selectedMatch.item.id, folderId);
                  showToast('Moved item.', 'success');
                }}
                onToggleStar={async () => {
                  await toggleItemStar(
                    user.uid,
                    selectedMatch.item.id,
                    !selectedMatch.item.starred,
                  );
                }}
                onTrashToggle={async () => {
                  const targetTrashed = !selectedMatch.item.trashed;
                  await setItemsTrashed(user.uid, [selectedMatch.item.id], targetTrashed);
                  if (targetTrashed) setSelectedItemId(null);
                  showToast(targetTrashed ? 'Moved to trash.' : 'Restored from trash.');
                }}
                onDeletePermanent={async () => {
                  await permanentlyDeleteItems(user.uid, [selectedMatch.item]);
                  setSelectedItemId(null);
                  showToast('Deleted permanently.');
                }}
                onReattachFile={async (file) => {
                  await reattachLocalFile(user.uid, selectedMatch.item, file);
                  showToast('Local file attached.', 'success');
                }}
                onReindexText={async (blob) => {
                  const text = await reindexItemText(user.uid, selectedMatch.item, blob);
                  if (text) {
                    showToast(
                      `Indexed ${text.length.toLocaleString()} characters for search & AI.`,
                      'success',
                    );
                    return true;
                  }
                  showToast('No selectable text found in this file.', 'info');
                  return false;
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      {folderModal && (
        <FolderModal
          initialParentId={folderModal.parentId}
          editingFolder={folderModal.editing}
          folders={folders}
          onClose={() => setFolderModal(null)}
          onSubmit={async (data) => {
            if (folderModal.editing) {
              await updateFolderDetails(user.uid, folderModal.editing.id, {
                name: data.name,
                color: data.color,
                description: data.description,
              });
              showToast('Folder updated.', 'success');
            } else {
              await createFolder(user.uid, data);
              showToast(`Created folder "${data.name}".`, 'success');
            }
          }}
        />
      )}

      {newNoteOpen && (
        <NewNoteModal
          initialFolderId={activeFolderId}
          folders={folders}
          tags={tags}
          onClose={() => setNewNoteOpen(false)}
          onSubmit={async (data) => {
            const id = await createNoteItem(user.uid, data);
            setSelectedItemId(id);
            showToast('Note created.', 'success');
          }}
        />
      )}

      {newLinkOpen && (
        <NewLinkModal
          initialFolderId={activeFolderId}
          folders={folders}
          tags={tags}
          onClose={() => setNewLinkOpen(false)}
          onSubmit={async (data) => {
            const id = await createLinkItem(user.uid, data);
            setSelectedItemId(id);
            showToast('Link saved.', 'success');
          }}
        />
      )}

      {manageTagsOpen && (
        <ManageTagsModal
          tags={tags}
          items={items}
          onClose={() => setManageTagsOpen(false)}
          onCreateTag={async (data) => {
            await createTag(user.uid, data, tags);
            showToast(`Tag "${data.name}" ready.`, 'success');
          }}
          onUpdateTag={async (tagId, data: { name: string; color: AccentColor; description: string }) => {
            await updateTag(user.uid, tagId, data);
          }}
          onDeleteTag={async (tag) => {
            await deleteTagAndDetach(user.uid, tag, items);
            if (scope.type === 'tag' && scope.slug === tag.slug) {
              setScope({ type: 'all' });
            }
            showToast(`Deleted tag "${tag.name}".`);
          }}
        />
      )}

      {shortlistFolderId !== null && (
        <ShortlistModal
          initialFolderId={shortlistFolderId}
          folders={folders}
          items={items}
          tags={tags}
          onClose={() => setShortlistFolderId(null)}
          onSelectItem={(itemId) => setSelectedItemId(itemId)}
          onStarShortlisted={async (itemIds) => {
            await Promise.all(itemIds.map((id) => toggleItemStar(user.uid, id, true)));
            showToast(`Starred ${itemIds.length} shortlisted item${itemIds.length === 1 ? '' : 's'}.`, 'success');
          }}
          onTagShortlisted={async (itemIds, rawTagName) => {
            const tag = await createTag(user.uid, { name: rawTagName, color: 'cobalt' }, tags);
            if (!tag) return;
            const targets = items.filter((it) => itemIds.includes(it.id));
            await bulkAddTagToItems(user.uid, targets, tag.slug);
            showToast(`Tagged ${targets.length} item${targets.length === 1 ? '' : 's'} with "${tag.name}".`, 'success');
          }}
          onCreateTags={async (tagNames) => {
            for (const tn of tagNames) {
              await createTag(user.uid, { name: tn, color: 'teal' }, tags);
            }
            showToast(`Added ${tagNames.length} suggested tag${tagNames.length === 1 ? '' : 's'}.`, 'success');
          }}
          onSaveAsNote={async (data) => {
            const noteId = await createNoteItem(user.uid, data);
            setSelectedItemId(noteId);
            showToast('Saved shortlist as note.', 'success');
          }}
        />
      )}

      {aiCommandOpen && (
        <AiCommandModal
          scopeName={scopeTitle}
          activeFolderId={activeFolderId}
          folders={folders}
          items={items}
          tags={tags}
          onClose={() => setAiCommandOpen(false)}
          onOpenShortlist={() => setShortlistFolderId(activeFolderId)}
          onSelectItem={(itemId) => setSelectedItemId(itemId)}
          onExecuteActions={async (actions: AiActionStep[]) => {
            const createdFolderMap = new Map<string, string>();
            for (const f of folders) {
              if (!f.trashed) createdFolderMap.set(f.name.toLowerCase(), f.id);
            }
            const knownTags = [...tags];
            let completed = 0;

            for (const act of actions) {
              if (act.type === 'create_folder') {
                const key = act.targetName.toLowerCase();
                if (!createdFolderMap.has(key)) {
                  const newId = await createFolder(user.uid, {
                    name: act.targetName,
                    parentId: act.parentFolderId || activeFolderId || '',
                    color: act.color || 'cobalt',
                    description: act.reason,
                  });
                  createdFolderMap.set(key, newId);
                }
                completed += 1;
              } else if (act.type === 'create_tag') {
                const created = await createTag(
                  user.uid,
                  { name: act.targetName, color: act.color || 'cobalt', description: act.reason },
                  knownTags,
                );
                if (created && !knownTags.some((t) => t.slug === created.slug)) {
                  knownTags.push(created);
                }
                completed += 1;
              } else if (act.type === 'tag_items') {
                const tag = await createTag(
                  user.uid,
                  { name: act.targetName, color: act.color || 'cobalt' },
                  knownTags,
                );
                if (tag) {
                  if (!knownTags.some((t) => t.slug === tag.slug)) knownTags.push(tag);
                  const targets = items.filter((it) => act.itemIds.includes(it.id));
                  if (targets.length > 0) {
                    await bulkAddTagToItems(user.uid, targets, tag.slug);
                  }
                }
                completed += 1;
              } else if (act.type === 'move_items') {
                let destFolderId = act.parentFolderId || '';
                if (!destFolderId) {
                  const matchedId = createdFolderMap.get(act.targetName.toLowerCase());
                  if (matchedId) {
                    destFolderId = matchedId;
                  } else if (act.targetName.toLowerCase() !== 'vault root') {
                    destFolderId = await createFolder(user.uid, {
                      name: act.targetName,
                      parentId: activeFolderId || '',
                      color: act.color || 'cobalt',
                    });
                    createdFolderMap.set(act.targetName.toLowerCase(), destFolderId);
                  }
                }
                if (act.itemIds.length > 0) {
                  await bulkMoveItems(user.uid, act.itemIds, destFolderId);
                }
                completed += 1;
              } else if (act.type === 'star_items') {
                await Promise.all(act.itemIds.map((id) => toggleItemStar(user.uid, id, true)));
                completed += 1;
              } else if (act.type === 'create_note') {
                const dest =
                  act.parentFolderId ||
                  createdFolderMap.get(act.targetName.toLowerCase()) ||
                  activeFolderId ||
                  '';
                const noteId = await createNoteItem(user.uid, {
                  name: act.targetName,
                  contentText: act.noteContent || act.reason,
                  description: act.reason,
                  folderId: dest,
                  tags: [],
                });
                setSelectedItemId(noteId);
                completed += 1;
              } else if (act.type === 'run_search') {
                setSearchText(act.targetName);
                commitRecentSearch(act.targetName);
                setAiCommandOpen(false);
                completed += 1;
              }
            }

            const summary = `Applied ${completed} action${completed === 1 ? '' : 's'} to your vault.`;
            showToast(summary, 'success');
            return summary;
          }}
        />
      )}

      {cleanupOpen && (
        <StorageCleanupModal
          folders={folders}
          items={items}
          onClose={() => setCleanupOpen(false)}
          onSelectItem={(itemId) => setSelectedItemId(itemId)}
          onTrashItems={async (itemIds) => {
            await setItemsTrashed(user.uid, itemIds, true);
            if (selectedItemId && itemIds.includes(selectedItemId)) {
              setSelectedItemId(null);
            }
            showToast(
              `Moved ${itemIds.length} item${itemIds.length === 1 ? '' : 's'} to trash.`,
              'info',
            );
          }}
        />
      )}

      {moveModal && (
        <MoveModal
          count={moveModal.type === 'folder' ? 1 : moveModal.itemIds?.length || 0}
          folders={folders}
          excludedFolderIds={
            moveModal.type === 'folder' && moveModal.folderId
              ? getDescendantFolderIds(moveModal.folderId, folders)
              : undefined
          }
          onClose={() => setMoveModal(null)}
          onConfirm={async (destId) => {
            if (moveModal.type === 'folder' && moveModal.folderId) {
              await moveFolder(user.uid, moveModal.folderId, destId);
              showToast('Folder moved.', 'success');
            } else if (moveModal.itemIds?.length) {
              await bulkMoveItems(user.uid, moveModal.itemIds, destId);
              setCheckedIds(new Set());
              showToast(`Moved ${moveModal.itemIds.length} item${moveModal.itemIds.length === 1 ? '' : 's'}.`, 'success');
            }
          }}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-md border px-4 py-2 text-xs font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200'
              : toast.tone === 'success'
              ? 'border-emerald-300 bg-white text-[#111827] dark:border-emerald-800 dark:bg-[#151B24] dark:text-[#F3F5F8]'
              : 'border-[#E2E6EC] bg-white text-[#111827] dark:border-[#263040] dark:bg-[#151B24] dark:text-[#F3F5F8]'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VaultWorkspace />
    </ErrorBoundary>
  );
}

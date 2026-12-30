import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  ACCENT_COLORS,
  COLOR_MAP,
  LIMITS,
  type AccentColor,
  type FolderRecord,
  type TagRecord,
  type VaultItemRecord,
} from '../types';
import { buildFolderPathMap } from '../lib/smartSearch';

function ModalShell({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/45" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative z-10 w-full ${
          wide ? 'max-w-xl' : 'max-w-md'
        } overflow-hidden rounded-lg border border-[#E2E6EC] bg-white shadow-xl dark:border-[#263040] dark:bg-[#151B24]`}
      >
        <div className="flex items-center justify-between border-b border-[#E2E6EC] px-5 py-3.5 dark:border-[#263040]">
          <h2 className="font-display text-base font-semibold tracking-tight text-[#111827] dark:text-[#F3F5F8]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1 text-[#6B7585] hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[80vh] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

function ColorPicker({
  value,
  onChange,
}: {
  value: AccentColor;
  onChange: (c: AccentColor) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {ACCENT_COLORS.map((c) => {
        const active = value === c.key;
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onChange(c.key)}
            title={c.label}
            aria-label={`Color ${c.label}`}
            className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
              active
                ? 'border-[#111827] bg-[#F1F3F6] dark:border-white dark:bg-[#1C2430]'
                : 'border-[#E2E6EC] hover:border-[#94A3B8] dark:border-[#263040]'
            }`}
          >
            <span className={`h-3.5 w-3.5 rounded-sm ${c.dot}`} />
          </button>
        );
      })}
    </div>
  );
}

export function FolderModal({
  initialParentId,
  editingFolder,
  folders,
  onClose,
  onSubmit,
}: {
  initialParentId: string;
  editingFolder?: FolderRecord | null;
  folders: FolderRecord[];
  onClose: () => void;
  onSubmit: (data: {
    name: string;
    parentId: string;
    color: AccentColor;
    description: string;
  }) => Promise<void>;
}) {
  const [name, setName] = useState(editingFolder?.name || '');
  const [parentId, setParentId] = useState(editingFolder ? editingFolder.parentId : initialParentId);
  const [color, setColor] = useState<AccentColor>(editingFolder?.color || 'cobalt');
  const [description, setDescription] = useState(editingFolder?.description || '');
  const [busy, setBusy] = useState(false);

  const pathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const parentOptions = useMemo(
    () =>
      folders
        .filter((f) => !f.trashed && f.id !== editingFolder?.id)
        .sort((a, b) => (pathMap.get(a.id) || a.name).localeCompare(pathMap.get(b.id) || b.name)),
    [folders, editingFolder, pathMap],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onSubmit({
        name: name.trim(),
        parentId,
        color,
        description: description.trim(),
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={editingFolder ? 'Edit folder' : 'New folder'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="fld-name" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Name
          </label>
          <input
            id="fld-name"
            autoFocus
            required
            type="text"
            maxLength={LIMITS.FOLDER_NAME_MAX}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Contracts 2026"
            className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        {!editingFolder && (
          <div>
            <label htmlFor="fld-parent" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
              Location
            </label>
            <select
              id="fld-parent"
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
            >
              <option value="">Vault root</option>
              {parentOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {pathMap.get(f.id) || f.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <span className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Color
          </span>
          <ColorPicker value={color} onChange={setColor} />
        </div>

        <div>
          <label htmlFor="fld-desc" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Description (optional)
          </label>
          <textarea
            id="fld-desc"
            rows={2}
            maxLength={LIMITS.FOLDER_DESC_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What belongs in this folder?"
            className="w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#E2E6EC] px-4 py-2 text-sm font-medium text-[#525C6B] hover:bg-[#F1F3F6] dark:border-[#263040] dark:text-[#9AA5B4] dark:hover:bg-[#1C2430]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {busy ? 'Saving…' : editingFolder ? 'Save changes' : 'Create folder'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function NewNoteModal({
  initialFolderId,
  folders,
  tags,
  onClose,
  onSubmit,
}: {
  initialFolderId: string;
  folders: FolderRecord[];
  tags: TagRecord[];
  onClose: () => void;
  onSubmit: (data: {
    name: string;
    contentText: string;
    description: string;
    folderId: string;
    tags: string[];
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [contentText, setContentText] = useState('');
  const [folderId, setFolderId] = useState(initialFolderId);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const pathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const activeFolders = useMemo(
    () =>
      folders
        .filter((f) => !f.trashed)
        .sort((a, b) => (pathMap.get(a.id) || a.name).localeCompare(pathMap.get(b.id) || b.name)),
    [folders, pathMap],
  );

  const toggleTag = (slug: string) => {
    setSelectedTags((prev) =>
      prev.includes(slug)
        ? prev.filter((s) => s !== slug)
        : prev.length < LIMITS.TAGS_PER_ITEM_MAX
        ? [...prev, slug]
        : prev,
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onSubmit({
        name: name.trim(),
        contentText,
        description: contentText.slice(0, 140).replace(/\s+/g, ' ').trim(),
        folderId,
        tags: selectedTags,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title="New note" onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="note-title" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Title
          </label>
          <input
            id="note-title"
            autoFocus
            required
            type="text"
            maxLength={LIMITS.ITEM_NAME_MAX}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Meeting summary.md"
            className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        <div>
          <label htmlFor="note-body" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Content
          </label>
          <textarea
            id="note-body"
            rows={8}
            maxLength={LIMITS.CONTENT_TEXT_MAX}
            value={contentText}
            onChange={(e) => setContentText(e.target.value)}
            placeholder="Write plain text or Markdown. Fully indexed for smart search."
            className="w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] p-3 font-mono text-xs leading-relaxed text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="note-folder" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
              Folder
            </label>
            <select
              id="note-folder"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="h-9 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-2.5 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
            >
              <option value="">Vault root</option>
              {activeFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {pathMap.get(f.id) || f.name}
                </option>
              ))}
            </select>
          </div>

          {tags.length > 0 && (
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
                Tags
              </span>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => {
                  const active = selectedTags.includes(t.slug);
                  const c = COLOR_MAP[t.color] || COLOR_MAP.slate;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleTag(t.slug)}
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs font-medium transition-colors ${
                        active
                          ? `border-transparent ${c.subtleBg} ${c.text}`
                          : 'border-[#E2E6EC] text-[#525C6B] hover:bg-[#F1F3F6] dark:border-[#263040] dark:text-[#9AA5B4]'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-sm ${c.dot}`} />
                      <span>{t.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#E2E6EC] px-4 py-2 text-sm font-medium text-[#525C6B] hover:bg-[#F1F3F6] dark:border-[#263040] dark:text-[#9AA5B4]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {busy ? 'Creating…' : 'Create note'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function NewLinkModal({
  initialFolderId,
  folders,
  tags,
  onClose,
  onSubmit,
}: {
  initialFolderId: string;
  folders: FolderRecord[];
  tags: TagRecord[];
  onClose: () => void;
  onSubmit: (data: {
    name: string;
    url: string;
    description: string;
    folderId: string;
    tags: string[];
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [folderId, setFolderId] = useState(initialFolderId);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const pathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const activeFolders = useMemo(
    () =>
      folders
        .filter((f) => !f.trashed)
        .sort((a, b) => (pathMap.get(a.id) || a.name).localeCompare(pathMap.get(b.id) || b.name)),
    [folders, pathMap],
  );

  const toggleTag = (slug: string) => {
    setSelectedTags((prev) =>
      prev.includes(slug)
        ? prev.filter((s) => s !== slug)
        : prev.length < LIMITS.TAGS_PER_ITEM_MAX
        ? [...prev, slug]
        : prev,
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      await onSubmit({
        name: name.trim() || url.trim(),
        url: url.trim(),
        description: description.trim(),
        folderId,
        tags: selectedTags,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title="Save link" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="link-url" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            URL
          </label>
          <input
            id="link-url"
            autoFocus
            required
            type="text"
            maxLength={LIMITS.URL_MAX}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/resource"
            className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 font-mono text-xs text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        <div>
          <label htmlFor="link-name" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Title
          </label>
          <input
            id="link-name"
            type="text"
            maxLength={LIMITS.ITEM_NAME_MAX}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Friendly title (optional)"
            className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        <div>
          <label htmlFor="link-desc" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Description (optional)
          </label>
          <textarea
            id="link-desc"
            rows={2}
            maxLength={LIMITS.ITEM_DESC_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Why are you saving this link?"
            className="w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 py-2 text-sm text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        <div>
          <label htmlFor="link-folder" className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            Folder
          </label>
          <select
            id="link-folder"
            value={folderId}
            onChange={(e) => setFolderId(e.target.value)}
            className="h-9 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-2.5 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          >
            <option value="">Vault root</option>
            {activeFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {pathMap.get(f.id) || f.name}
              </option>
            ))}
          </select>
        </div>

        {tags.length > 0 && (
          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
              Tags
            </span>
            <div className="flex flex-wrap gap-1.5">
              {tags.map((t) => {
                const active = selectedTags.includes(t.slug);
                const c = COLOR_MAP[t.color] || COLOR_MAP.slate;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTag(t.slug)}
                    className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs font-medium ${
                      active
                        ? `border-transparent ${c.subtleBg} ${c.text}`
                        : 'border-[#E2E6EC] text-[#525C6B] dark:border-[#263040] dark:text-[#9AA5B4]'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-sm ${c.dot}`} />
                    <span>{t.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#E2E6EC] px-4 py-2 text-sm font-medium text-[#525C6B] hover:bg-[#F1F3F6] dark:border-[#263040] dark:text-[#9AA5B4]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !url.trim()}
            className="rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Save link'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function ManageTagsModal({
  tags,
  items,
  onClose,
  onCreateTag,
  onUpdateTag,
  onDeleteTag,
}: {
  tags: TagRecord[];
  items: VaultItemRecord[];
  onClose: () => void;
  onCreateTag: (data: { name: string; color: AccentColor; description: string }) => Promise<void>;
  onUpdateTag: (tagId: string, data: { name: string; color: AccentColor; description: string }) => Promise<void>;
  onDeleteTag: (tag: TagRecord) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<AccentColor>('cobalt');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const countBySlug = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      if (it.trashed) continue;
      for (const s of it.tags) map.set(s, (map.get(s) || 0) + 1);
    }
    return map;
  }, [items]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onCreateTag({ name: name.trim(), color, description: description.trim() });
      setName('');
      setDescription('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title="Manage tags" onClose={onClose} wide>
      <form onSubmit={handleCreate} className="space-y-3 border-b border-[#E2E6EC] pb-5 dark:border-[#263040]">
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            required
            maxLength={LIMITS.TAG_NAME_MAX}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New tag name (e.g., Tax 2026)"
            className="h-9 rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
          <input
            type="text"
            maxLength={LIMITS.TAG_DESC_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description (optional)"
            className="h-9 rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ColorPicker value={color} onChange={setColor} />
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-md bg-[#1D4ED8] px-4 py-1.5 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {busy ? 'Adding…' : 'Create tag'}
          </button>
        </div>
      </form>

      <div className="mt-4 divide-y divide-[#E2E6EC] dark:divide-[#263040]">
        {tags.length === 0 ? (
          <p className="py-6 text-center text-sm text-[#6B7585]">
            No tags created yet.
          </p>
        ) : (
          tags
            .slice()
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((tag) => {
              const count = countBySlug.get(tag.slug) || 0;
              const c = COLOR_MAP[tag.color] || COLOR_MAP.slate;
              return (
                <div key={tag.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${c.dot}`} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                          {tag.name}
                        </span>
                        <span className="font-mono text-[11px] text-[#6B7585]">
                          tag:{tag.slug}
                        </span>
                      </div>
                      {tag.description && (
                        <p className="truncate text-xs text-[#6B7585] dark:text-[#8A94A6]">
                          {tag.description}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <select
                      aria-label={`Color for ${tag.name}`}
                      value={tag.color}
                      onChange={(e) =>
                        onUpdateTag(tag.id, {
                          name: tag.name,
                          color: e.target.value as AccentColor,
                          description: tag.description,
                        })
                      }
                      className="h-7 rounded border border-[#E2E6EC] bg-transparent px-1.5 text-xs text-[#525C6B] dark:border-[#263040] dark:text-[#9AA5B4]"
                    >
                      {ACCENT_COLORS.map((col) => (
                        <option key={col.key} value={col.key}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                    <span className="w-8 text-right font-mono text-xs tabular-nums text-[#6B7585]">
                      {count}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteTag(tag)}
                      title={`Delete ${tag.name}`}
                      aria-label={`Delete ${tag.name}`}
                      className="rounded p-1.5 text-[#6B7585] hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
        )}
      </div>
    </ModalShell>
  );
}

export function MoveModal({
  count,
  folders,
  excludedFolderIds,
  onClose,
  onConfirm,
}: {
  count: number;
  folders: FolderRecord[];
  excludedFolderIds?: Set<string>;
  onClose: () => void;
  onConfirm: (targetFolderId: string) => Promise<void>;
}) {
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);

  const pathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const options = useMemo(
    () =>
      folders
        .filter((f) => !f.trashed && !excludedFolderIds?.has(f.id))
        .sort((a, b) => (pathMap.get(a.id) || a.name).localeCompare(pathMap.get(b.id) || b.name)),
    [folders, excludedFolderIds, pathMap],
  );

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm(target);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={`Move ${count} item${count === 1 ? '' : 's'}`} onClose={onClose}>
      <div className="space-y-4">
        <label htmlFor="move-dest" className="block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
          Destination folder
        </label>
        <select
          id="move-dest"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          className="h-10 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
        >
          <option value="">Vault root</option>
          {options.map((f) => (
            <option key={f.id} value={f.id}>
              {pathMap.get(f.id) || f.name}
            </option>
          ))}
        </select>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#E2E6EC] px-4 py-2 text-sm font-medium text-[#525C6B] hover:bg-[#F1F3F6] dark:border-[#263040] dark:text-[#9AA5B4]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {busy ? 'Moving…' : 'Move here'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

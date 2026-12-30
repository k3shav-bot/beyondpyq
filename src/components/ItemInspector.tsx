import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  FileSearch,
  Folder,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Star,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  COLOR_MAP,
  LIMITS,
  type FolderRecord,
  type TagRecord,
  type VaultItemRecord,
} from '../types';
import { getLocalBlob } from '../lib/blobStore';
import {
  downloadBlob,
  downloadTextFile,
  formatBytes,
  formatFullDate,
  isIndexableFile,
  slugifyTag,
} from '../lib/fileUtils';
import { buildFolderPathMap } from '../lib/smartSearch';
import { requestItemAnalysis, type AiItemAnalysis } from '../lib/aiActions';
import { CategoryIcon } from './FileIcons';

interface ItemInspectorProps {
  item: VaultItemRecord;
  folders: FolderRecord[];
  tags: TagRecord[];
  matchReasons?: string[];
  matchSnippet?: string;
  onClose: () => void;
  onSaveDetails: (updates: {
    name?: string;
    description?: string;
    tags?: string[];
    contentText?: string;
    url?: string;
  }) => Promise<void>;
  onUpdateTags: (tags: string[]) => Promise<void>;
  onCreateAndAttachTag: (name: string) => Promise<void>;
  onMoveFolder: (folderId: string) => Promise<void>;
  onToggleStar: () => Promise<void>;
  onTrashToggle: () => Promise<void>;
  onDeletePermanent: () => Promise<void>;
  onReattachFile: (file: File) => Promise<void>;
  onReindexText?: (blob: Blob) => Promise<boolean>;
}

export function ItemInspector({
  item,
  folders,
  tags,
  matchReasons,
  matchSnippet,
  onClose,
  onSaveDetails,
  onUpdateTags,
  onCreateAndAttachTag,
  onMoveFolder,
  onToggleStar,
  onTrashToggle,
  onDeletePermanent,
  onReattachFile,
  onReindexText,
}: ItemInspectorProps) {
  const [name, setName] = useState(item.name);
  const [description, setDescription] = useState(item.description);
  const [contentText, setContentText] = useState(item.contentText);
  const [url, setUrl] = useState(item.url);
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobObj, setBlobObj] = useState<Blob | null>(null);
  const [blobLoading, setBlobLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiAnalysis, setAiAnalysis] = useState<AiItemAnalysis | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [showIndexedText, setShowIndexedText] = useState(false);
  const reattachInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setName(item.name);
    setDescription(item.description);
    setContentText(item.contentText);
    setUrl(item.url);
    setTagInput('');
    setSavedFlash(false);
    setAiAnalysis(null);
    setAiError('');
    setShowIndexedText(false);
  }, [item.id, item.name, item.description, item.contentText, item.url]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setBlobUrl(null);
    setBlobObj(null);

    if (item.kind === 'file' && item.localBlobId) {
      setBlobLoading(true);
      getLocalBlob(item.localBlobId)
        .then((blob) => {
          if (!active) return;
          if (blob) {
            createdUrl = URL.createObjectURL(blob);
            setBlobObj(blob);
            setBlobUrl(createdUrl);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) setBlobLoading(false);
        });
    } else {
      setBlobLoading(false);
    }

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [item.id, item.kind, item.localBlobId, item.updatedAt]);

  const folderPathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const activeFolders = useMemo(
    () =>
      folders
        .filter((f) => !f.trashed)
        .sort((a, b) =>
          (folderPathMap.get(a.id) || a.name).localeCompare(
            folderPathMap.get(b.id) || b.name,
          ),
        ),
    [folders, folderPathMap],
  );

  const isDirty =
    name.trim() !== item.name ||
    description.trim() !== item.description ||
    (item.kind === 'note' && contentText !== item.contentText) ||
    (item.kind === 'link' && url.trim() !== item.url);

  const handleSave = async () => {
    if (!isDirty) return;
    setSaving(true);
    try {
      const updates: {
        name?: string;
        description?: string;
        contentText?: string;
        url?: string;
      } = {
        name: name.trim() || item.name,
        description: description.trim(),
      };
      if (item.kind === 'note') updates.contentText = contentText;
      if (item.kind === 'link') updates.url = url.trim();
      await onSaveDetails(updates);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  const handleAddTag = async (rawName: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) return;
    const slug = slugifyTag(trimmed);
    if (!slug) return;
    setTagInput('');
    if (item.tags.includes(slug) || item.tags.length >= LIMITS.TAGS_PER_ITEM_MAX) return;
    const exists = tags.find((t) => t.slug === slug);
    if (exists) {
      await onUpdateTags([...item.tags, slug]);
    } else {
      await onCreateAndAttachTag(trimmed);
    }
  };

  const handleRemoveTag = async (slug: string) => {
    await onUpdateTags(item.tags.filter((s) => s !== slug));
  };

  const handleAnalyzeWithAi = async () => {
    setAiError('');
    setAiLoading(true);
    try {
      const folderPath = item.folderId ? folderPathMap.get(item.folderId) || 'Folder' : 'Vault root';
      const res = await requestItemAnalysis({
        item,
        folderPath,
        existingTags: tags,
      });
      setAiAnalysis(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to analyze item.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAiDescription = async () => {
    if (!aiAnalysis?.description) return;
    setDescription(aiAnalysis.description);
    await onSaveDetails({ description: aiAnalysis.description });
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1800);
  };

  const handleDownload = () => {
    if (blobObj) {
      downloadBlob(blobObj, item.name);
      return;
    }
    if (item.contentText) {
      const fname = item.extension && !item.name.endsWith(`.${item.extension}`)
        ? `${item.name}.${item.extension}`
        : item.name;
      downloadTextFile(item.contentText, fname, item.mimeType || 'text/plain');
    }
  };

  const tagBySlug = useMemo(() => new Map(tags.map((t) => [t.slug, t])), [tags]);
  const suggestedTags = useMemo(() => {
    const q = tagInput.trim().toLowerCase();
    return tags
      .filter((t) => !item.tags.includes(t.slug))
      .filter((t) => !q || t.name.toLowerCase().includes(q) || t.slug.includes(q))
      .slice(0, 6);
  }, [tags, item.tags, tagInput]);

  return (
    <aside className="flex h-full w-full flex-col border-l border-[#E2E6EC] bg-white dark:border-[#263040] dark:bg-[#151B24] md:w-[400px] xl:w-[430px]">
      {/* Header */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#E2E6EC] px-4 dark:border-[#263040]">
        <div className="flex min-w-0 items-center gap-2 text-xs text-[#6B7585] dark:text-[#8A94A6]">
          <CategoryIcon category={item.category} className="h-4 w-4 shrink-0" />
          <span className="truncate font-medium text-[#111827] dark:text-[#F3F5F8]">
            {CATEGORY_LABELS[item.category]}
          </span>
          {item.extension && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono uppercase">{item.extension}</span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleStar}
            title={item.starred ? 'Remove star' : 'Star item'}
            aria-label={item.starred ? 'Remove star' : 'Star item'}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-[#F1F3F6] dark:hover:bg-[#1C2430] ${
              item.starred ? 'text-amber-500' : 'text-[#6B7585]'
            }`}
          >
            <Star className={`h-4 w-4 ${item.starred ? 'fill-current' : ''}`} />
          </button>
          {(blobObj || item.contentText) && (
            <button
              type="button"
              onClick={handleDownload}
              title="Download"
              aria-label="Download"
              className="flex h-8 w-8 items-center justify-center rounded-md text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
            >
              <Download className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="flex h-8 w-8 items-center justify-center rounded-md text-[#6B7585] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:hover:bg-[#1C2430] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {/* Search match hint */}
        {matchReasons && matchReasons.length > 0 && (
          <div className="rounded-md bg-[#F8F9FB] px-3 py-2 text-xs text-[#525C6B] dark:bg-[#0D1117] dark:text-[#9AA5B4]">
            <div className="font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
              Matched: {matchReasons.join(' · ')}
            </div>
            {matchSnippet && (
              <p className="mt-1 font-mono text-[11px] leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
                {matchSnippet}
              </p>
            )}
          </div>
        )}

        {/* Name */}
        <div>
          <label htmlFor="inspector-name" className="sr-only">
            Item name
          </label>
          <input
            id="inspector-name"
            type="text"
            value={name}
            maxLength={LIMITS.ITEM_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            className="w-full bg-transparent font-display text-lg font-semibold tracking-tight text-[#111827] focus:outline-none dark:text-[#F3F5F8]"
          />
          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
            <span>{formatBytes(item.sizeBytes)}</span>
            <span aria-hidden="true">·</span>
            <span>{formatFullDate(item.updatedAt ? item.updatedAt.toDate() : null)}</span>
          </div>
        </div>

        {/* Live Preview Area */}
        {item.kind === 'file' && (
          <div className="overflow-hidden rounded-lg border border-[#E2E6EC] bg-[#F8F9FB] dark:border-[#263040] dark:bg-[#0D1117]">
            {blobLoading ? (
              <div className="flex h-44 items-center justify-center text-xs text-[#6B7585]">
                Loading preview…
              </div>
            ) : blobUrl && item.category === 'image' ? (
              <div className="flex max-h-72 items-center justify-center p-2">
                <img
                  src={blobUrl}
                  alt={item.name}
                  className="max-h-68 w-auto rounded object-contain"
                />
              </div>
            ) : blobUrl && item.category === 'pdf' ? (
              <div className="flex flex-col">
                <iframe
                  src={blobUrl}
                  title={`Preview of ${item.name}`}
                  className="h-72 w-full bg-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E6EC] px-3 py-2 text-xs dark:border-[#263040]">
                  <span className="text-[#6B7585]">
                    {item.contentText ? 'PDF preview · Text indexed' : 'PDF preview'}
                  </span>
                  <div className="flex items-center gap-3">
                    {blobObj && onReindexText && isIndexableFile(item.name, item.mimeType) && (
                      <button
                        type="button"
                        disabled={reindexing}
                        onClick={async () => {
                          setReindexing(true);
                          try {
                            await onReindexText(blobObj);
                          } finally {
                            setReindexing(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 font-medium text-[#525C6B] hover:text-[#111827] disabled:opacity-50 dark:text-[#9AA5B4] dark:hover:text-white"
                      >
                        <FileSearch className="h-3 w-3" />
                        {reindexing ? 'Indexing…' : item.contentText ? 'Re-index' : 'Index text'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                    >
                      Download PDF
                    </button>
                  </div>
                </div>
              </div>
            ) : blobUrl && item.category === 'video' ? (
              <video src={blobUrl} controls className="max-h-64 w-full bg-black" />
            ) : blobUrl && item.category === 'audio' ? (
              <div className="p-4">
                <audio src={blobUrl} controls className="w-full" />
              </div>
            ) : item.contentText ? (
              <div className="max-h-64 overflow-auto p-3">
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[#374151] dark:text-[#C9D1DC]">
                  {item.contentText.slice(0, 6000)}
                  {item.contentText.length > 6000 ? '\n… (truncated preview — download for full file)' : ''}
                </pre>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
                <CategoryIcon category={item.category} className="h-8 w-8" />
                <p className="mt-2.5 text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                  {blobObj ? 'Ready to download' : 'Stored on originating device'}
                </p>
                <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-[#6B7585] dark:text-[#8A94A6]">
                  {blobObj
                    ? `${item.mimeType} · ${formatBytes(item.sizeBytes)}`
                    : 'Metadata, folder, and tags sync across devices. Attach the local file here to preview or download.'}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  {blobObj ? (
                    <>
                      <button
                        type="button"
                        onClick={handleDownload}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download file
                      </button>
                      {onReindexText && isIndexableFile(item.name, item.mimeType) && (
                        <button
                          type="button"
                          disabled={reindexing}
                          onClick={async () => {
                            setReindexing(true);
                            try {
                              await onReindexText(blobObj);
                            } finally {
                              setReindexing(false);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F1F3F6] disabled:opacity-50 dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                        >
                          <FileSearch className="h-3.5 w-3.5" />
                          {reindexing ? 'Indexing…' : 'Index text'}
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <input
                        ref={reattachInputRef}
                        type="file"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onReattachFile(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => reattachInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F1F3F6] dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Attach local copy
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Expandable Indexed Text for PDFs & Word Docs */}
        {item.kind === 'file' && item.contentText && (item.category === 'pdf' || item.extension === 'docx') && (
          <div className="rounded-md border border-[#E2E6EC] bg-[#F8F9FB] dark:border-[#263040] dark:bg-[#0D1117]">
            <button
              type="button"
              onClick={() => setShowIndexedText((v) => !v)}
              className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:text-white"
            >
              <span className="flex items-center gap-1.5">
                <FileSearch className="h-3.5 w-3.5" />
                Indexed text ({item.contentText.length.toLocaleString()} chars)
              </span>
              <span className="text-[11px] text-[#1D4ED8] dark:text-[#60A5FA]">
                {showIndexedText ? 'Hide' : 'View'}
              </span>
            </button>
            {showIndexedText && (
              <div className="max-h-52 overflow-auto border-t border-[#E2E6EC] p-3 dark:border-[#263040]">
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[#374151] dark:text-[#C9D1DC]">
                  {item.contentText.slice(0, 6000)}
                  {item.contentText.length > 6000 ? '\n… (truncated preview)' : ''}
                </pre>
              </div>
            )}
          </div>
        )}

        {/* Note Editor */}
        {item.kind === 'note' && (
          <div>
            <label
              htmlFor="inspector-note-body"
              className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
            >
              Note content
            </label>
            <textarea
              id="inspector-note-body"
              value={contentText}
              maxLength={LIMITS.CONTENT_TEXT_MAX}
              onChange={(e) => setContentText(e.target.value)}
              rows={11}
              placeholder="Write your note in plain text or Markdown…"
              className="w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] p-3 font-mono text-xs leading-relaxed text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8] dark:focus:border-[#60A5FA]"
            />
          </div>
        )}

        {/* Link Editor */}
        {item.kind === 'link' && (
          <div>
            <label
              htmlFor="inspector-url"
              className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
            >
              URL
            </label>
            <div className="flex gap-2">
              <input
                id="inspector-url"
                type="url"
                value={url}
                maxLength={LIMITS.URL_MAX}
                onChange={(e) => setUrl(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 py-2 font-mono text-xs text-[#111827] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
              />
              {item.url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3 py-2 text-xs font-medium text-white hover:bg-[#1E40AF]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open
                </a>
              )}
            </div>
          </div>
        )}

        {/* Fast AI Summarize & Tag */}
        <div className="rounded-md border border-[#E2E6EC] bg-[#F8F9FB] p-3 dark:border-[#263040] dark:bg-[#0D1117]">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-[#111827] dark:text-[#F3F5F8]">
              <Zap className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <span>AI Quick Insights</span>
            </span>
            <button
              type="button"
              onClick={() => void handleAnalyzeWithAi()}
              disabled={aiLoading}
              className="inline-flex h-7 items-center gap-1.5 rounded border border-[#E2E6EC] bg-white px-2.5 text-[11px] font-medium text-[#111827] transition-colors hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8] disabled:opacity-55 dark:border-[#263040] dark:bg-[#151B24] dark:text-[#F3F5F8] dark:hover:text-[#60A5FA]"
            >
              {aiLoading ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Analyzing…</span>
                </>
              ) : (
                <span>{aiAnalysis ? 'Refresh' : 'Summarize & tag'}</span>
              )}
            </button>
          </div>

          {aiError && (
            <p className="mt-2 text-xs text-rose-600 dark:text-rose-400" role="alert">
              {aiError}
            </p>
          )}

          {aiAnalysis && (
            <div className="mt-2.5 space-y-2.5 border-t border-[#E2E6EC] pt-2.5 text-xs dark:border-[#263040]">
              {aiAnalysis.description && (
                <div>
                  <p className="leading-relaxed text-[#374151] dark:text-[#C9D1DC]">
                    {aiAnalysis.description}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleApplyAiDescription()}
                    className="mt-1 font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA]"
                  >
                    Use as description
                  </button>
                </div>
              )}

              {aiAnalysis.keyTakeaways.length > 0 && (
                <ul className="space-y-1 text-[11px] leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
                  {aiAnalysis.keyTakeaways.map((point, idx) => (
                    <li key={idx}>· {point}</li>
                  ))}
                </ul>
              )}

              {aiAnalysis.suggestedTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-[#6B7585]">Add tag:</span>
                  {aiAnalysis.suggestedTags.map((slug) => (
                    <button
                      key={slug}
                      type="button"
                      onClick={() => void handleAddTag(slug)}
                      className="rounded border border-[#E2E6EC] bg-white px-2 py-0.5 font-mono text-[11px] text-[#111827] hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8] dark:border-[#263040] dark:bg-[#151B24] dark:text-[#F3F5F8] dark:hover:text-[#60A5FA]"
                    >
                      +{slug}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Description */}
        <div>
          <label
            htmlFor="inspector-desc"
            className="mb-1.5 block text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
          >
            Description
          </label>
          <textarea
            id="inspector-desc"
            value={description}
            maxLength={LIMITS.ITEM_DESC_MAX}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="Add context so smart search can find this later…"
            className="w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-3 py-2 text-sm text-[#111827] placeholder-[#6B7585] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          />
        </div>

        {/* Save Changes button when dirty */}
        {(isDirty || savedFlash) && (
          <div className="flex items-center justify-end gap-2">
            {savedFlash && !isDirty ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                Saved
              </span>
            ) : (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            )}
          </div>
        )}

        {/* Folder Location */}
        <div className="border-t border-[#E2E6EC] pt-4 dark:border-[#263040]">
          <label
            htmlFor="inspector-folder"
            className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]"
          >
            <Folder className="h-3.5 w-3.5" />
            <span>Folder</span>
          </label>
          <select
            id="inspector-folder"
            value={item.folderId}
            onChange={(e) => onMoveFolder(e.target.value)}
            className="h-9 w-full rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-2.5 text-sm text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
          >
            <option value="">Vault root</option>
            {activeFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {folderPathMap.get(f.id) || f.name}
              </option>
            ))}
          </select>
        </div>

        {/* Tags */}
        <div className="border-t border-[#E2E6EC] pt-4 dark:border-[#263040]">
          <div className="mb-2 flex items-center justify-between text-xs font-medium text-[#525C6B] dark:text-[#9AA5B4]">
            <span>Tags</span>
            <span className="font-mono tabular-nums text-[#6B7585]">
              {item.tags.length}/{LIMITS.TAGS_PER_ITEM_MAX}
            </span>
          </div>

          {item.tags.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {item.tags.map((slug) => {
                const tagDef = tagBySlug.get(slug);
                const c = tagDef ? COLOR_MAP[tagDef.color] : COLOR_MAP.slate;
                return (
                  <span
                    key={slug}
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium ${c.subtleBg} ${c.text}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-sm ${c.dot}`} />
                    <span>{tagDef ? tagDef.name : slug}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(slug)}
                      aria-label={`Remove tag ${slug}`}
                      className="ml-0.5 opacity-70 hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          {item.tags.length < LIMITS.TAGS_PER_ITEM_MAX && (
            <div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAddTag(tagInput);
                }}
                className="flex gap-1.5"
              >
                <input
                  type="text"
                  value={tagInput}
                  maxLength={LIMITS.TAG_NAME_MAX}
                  onChange={(e) => setTagInput(e.target.value)}
                  placeholder="Add or create tag…"
                  className="h-8 min-w-0 flex-1 rounded-md border border-[#E2E6EC] bg-[#F8F9FB] px-2.5 text-xs text-[#111827] placeholder-[#6B7585] focus:border-[#1D4ED8] focus:bg-white focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
                />
                <button
                  type="submit"
                  disabled={!tagInput.trim()}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-[#E2E6EC] bg-white px-2.5 text-xs font-medium text-[#111827] hover:bg-[#F1F3F6] disabled:opacity-40 dark:border-[#263040] dark:bg-[#1C2430] dark:text-[#F3F5F8]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </form>

              {suggestedTags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {suggestedTags.map((t) => {
                    const c = COLOR_MAP[t.color] || COLOR_MAP.slate;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleAddTag(t.name)}
                        className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] text-[#525C6B] transition-colors hover:bg-[#F1F3F6] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:bg-[#1C2430] dark:hover:text-white"
                      >
                        <span className={`h-1.5 w-1.5 rounded-sm ${c.dot}`} />
                        <span>{t.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer Danger/Restore Actions */}
      <div className="flex shrink-0 items-center justify-between border-t border-[#E2E6EC] px-4 py-3 dark:border-[#263040]">
        {item.trashed ? (
          <>
            <button
              type="button"
              onClick={onTrashToggle}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[#111827] hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore
            </button>
            <button
              type="button"
              onClick={onDeletePermanent}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete permanently
            </button>
          </>
        ) : (
          <>
            <span className="text-[11px] text-[#6B7585]">
              {item.kind === 'file'
                ? item.hasLocalBlob && blobObj
                  ? 'Indexed locally & synced'
                  : 'Metadata synced'
                : 'Synced in cloud'}
            </span>
            <button
              type="button"
              onClick={onTrashToggle}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Move to trash
            </button>
          </>
        )}
      </div>
    </aside>
  );
}

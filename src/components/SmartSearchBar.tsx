import { useEffect, useRef, useState } from 'react';
import { Clock, Folder, Search, X } from 'lucide-react';
import { COLOR_MAP, type FolderRecord, type TagRecord } from '../types';
import { SEARCH_OPERATORS } from '../lib/smartSearch';

interface SmartSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  tags: TagRecord[];
  folders: FolderRecord[];
  recentSearches: string[];
  onCommitSearch: (query: string) => void;
  resultCount?: number;
}

export function SmartSearchBar({
  value,
  onChange,
  tags,
  folders,
  recentSearches,
  onCommitSearch,
  resultCount,
}: SmartSearchBarProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      } else if (e.key === '/' && !inEditable) {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      } else if (e.key === 'Escape' && document.activeElement === inputRef.current) {
        setOpen(false);
        inputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const appendToken = (token: string) => {
    const trimmed = value.trim();
    const next = trimmed ? `${trimmed} ${token}` : token;
    const finalVal = token.endsWith(':') ? next : `${next} `;
    onChange(finalVal);
    if (!token.endsWith(':')) {
      onCommitSearch(finalVal.trim());
    }
    inputRef.current?.focus();
  };

  const applyRecent = (q: string) => {
    onChange(q);
    onCommitSearch(q);
    setOpen(false);
  };

  const activeTags = tags.slice(0, 6);
  const activeFolders = folders.filter((f) => !f.trashed).slice(0, 4);

  return (
    <div ref={containerRef} className="relative w-full max-w-xl">
      <div
        className={`flex h-9 items-center gap-2 rounded-md border px-3 transition-colors ${
          open
            ? 'border-[#1D4ED8] bg-white dark:border-[#60A5FA] dark:bg-[#1C2430]'
            : 'border-[#E2E6EC] bg-[#F8F9FB] hover:border-[#CBD5E1] dark:border-[#263040] dark:bg-[#0D1117] dark:hover:border-[#36445A]'
        }`}
      >
        <Search className="h-4 w-4 shrink-0 text-[#6B7585]" />
        <input
          ref={inputRef}
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && value.trim()) {
              onCommitSearch(value.trim());
              setOpen(false);
            }
          }}
          placeholder="Search files, folders, notes, or use tag: type: in:…"
          aria-label="Smart search vault"
          className="w-full min-w-0 bg-transparent text-sm text-[#111827] placeholder-[#6B7585] focus:outline-none dark:text-[#F3F5F8] dark:placeholder-[#8A94A6]"
        />
        {value ? (
          <div className="flex shrink-0 items-center gap-2">
            {typeof resultCount === 'number' && (
              <span className="hidden font-mono text-[11px] tabular-nums text-[#6B7585] sm:inline">
                {resultCount}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                onChange('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="rounded p-0.5 text-[#6B7585] transition-colors hover:text-[#111827] dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <kbd className="hidden shrink-0 font-mono text-[11px] text-[#6B7585] sm:inline">
            ⌘K
          </kbd>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 top-11 z-40 overflow-hidden rounded-lg border border-[#E2E6EC] bg-white shadow-lg dark:border-[#263040] dark:bg-[#151B24]">
          {recentSearches.length > 0 && !value.trim() && (
            <div className="border-b border-[#E2E6EC] p-2 dark:border-[#263040]">
              <div className="px-2 py-1 text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
                Recent searches
              </div>
              <div className="mt-0.5 flex flex-col">
                {recentSearches.slice(0, 4).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => applyRecent(q)}
                    className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-[#111827] transition-colors hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                  >
                    <Clock className="h-3.5 w-3.5 shrink-0 text-[#6B7585]" />
                    <span className="truncate font-mono text-xs">{q}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-1 p-2 sm:grid-cols-2">
            <div>
              <div className="px-2 py-1 text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
                Search operators
              </div>
              <div className="mt-0.5 flex flex-col">
                {SEARCH_OPERATORS.map((op) => (
                  <button
                    key={op.token}
                    type="button"
                    onClick={() => appendToken(op.token)}
                    className="flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-[#F1F3F6] dark:hover:bg-[#1C2430]"
                  >
                    <span className="font-mono font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                      {op.token}
                    </span>
                    <span className="truncate text-[#6B7585] dark:text-[#8A94A6]">
                      {op.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-[#E2E6EC] pt-2 sm:border-l sm:border-t-0 sm:pl-2 sm:pt-0 dark:border-[#263040]">
              {activeTags.length > 0 && (
                <div className="mb-2">
                  <div className="px-2 py-1 text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
                    Filter by tag
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-1 px-1">
                    {activeTags.map((t) => {
                      const c = COLOR_MAP[t.color] || COLOR_MAP.slate;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => appendToken(`tag:${t.slug}`)}
                          className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-[#111827] transition-colors hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                        >
                          <span className={`h-2 w-2 rounded-sm ${c.dot}`} />
                          <span>{t.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeFolders.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
                    Scope to folder
                  </div>
                  <div className="mt-0.5 flex flex-col">
                    {activeFolders.map((f) => {
                      const quoted = f.name.includes(' ') ? `"${f.name}"` : f.name;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => appendToken(`in:${quoted}`)}
                          className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[#111827] transition-colors hover:bg-[#F1F3F6] dark:text-[#F3F5F8] dark:hover:bg-[#1C2430]"
                        >
                          <Folder className="h-3.5 w-3.5 shrink-0 text-[#6B7585]" />
                          <span className="truncate">{f.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeTags.length === 0 && activeFolders.length === 0 && (
                <div className="px-2 py-4 text-xs leading-relaxed text-[#6B7585] dark:text-[#8A94A6]">
                  Create folders and tags to unlock instant one-click filter shortcuts here.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

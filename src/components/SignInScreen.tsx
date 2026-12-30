import { useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Folder,
  Globe,
  Search,
  StickyNote,
  Tag,
} from 'lucide-react';
import { getFirebaseErrorMessage, signInWithGoogle } from '../lib/firebase';
import { BrandMark } from './FileIcons';

const SAMPLE_PREVIEW_ROWS = [
  {
    name: 'Q4 Launch Brief.md',
    folder: 'Product Specs',
    tag: 'Active',
    dot: 'bg-blue-600',
    size: '4.2 KB',
    date: '2h ago',
    icon: StickyNote,
    iconColor: 'text-amber-600 dark:text-amber-400',
  },
  {
    name: 'Signed Master Agreement.pdf',
    folder: 'Finance & Legal',
    tag: 'Legal',
    dot: 'bg-emerald-600',
    size: '1.8 MB',
    date: 'Oct 18',
    icon: FileText,
    iconColor: 'text-rose-600 dark:text-rose-400',
  },
  {
    name: 'Quarterly Expense Tracker.csv',
    folder: 'Finance & Legal',
    tag: 'Finance',
    dot: 'bg-emerald-600',
    size: '62 KB',
    date: 'Oct 14',
    icon: FileSpreadsheet,
    iconColor: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    name: 'Architecture Reference',
    folder: 'Product Specs',
    tag: 'Reference',
    dot: 'bg-amber-600',
    size: 'Link',
    date: 'Oct 09',
    icon: Globe,
    iconColor: 'text-blue-600 dark:text-blue-400',
  },
];

export function SignInScreen() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [previewQuery, setPreviewQuery] = useState('');

  const filteredPreview = previewQuery.trim()
    ? SAMPLE_PREVIEW_ROWS.filter(
        (r) =>
          r.name.toLowerCase().includes(previewQuery.toLowerCase()) ||
          r.folder.toLowerCase().includes(previewQuery.toLowerCase()) ||
          r.tag.toLowerCase().includes(previewQuery.toLowerCase()),
      )
    : SAMPLE_PREVIEW_ROWS;

  const handleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(getFirebaseErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F8F9FB] text-[#111827] dark:bg-[#0D1117] dark:text-[#F3F5F8]">
      {/* Top Bar Contract */}
      <header className="flex items-center justify-between gap-8 border-b border-[#E2E6EC] bg-white px-6 py-4 dark:border-[#263040] dark:bg-[#151B24] lg:px-10">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <BrandMark className="h-6 w-6" />
          <span className="font-display text-lg font-semibold tracking-tight">Folio</span>
        </div>

        <nav className="hidden items-center gap-6 text-sm font-medium text-[#525C6B] dark:text-[#9AA5B4] md:flex">
          <a href="#features" className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111827] dark:hover:text-white">
            Organization
          </a>
          <a href="#preview" className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111827] dark:hover:text-white">
            Smart Search
          </a>
          <a href="#storage" className="whitespace-nowrap shrink-0 transition-colors hover:text-[#111827] dark:hover:text-white">
            Storage Model
          </a>
        </nav>

        <button
          type="button"
          onClick={handleSignIn}
          disabled={loading}
          className="whitespace-nowrap shrink-0 rounded-md bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
        >
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </header>

      {/* Split Hero */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-6 py-12 lg:px-10 lg:py-16">
        <div className="grid items-stretch gap-10 lg:grid-cols-12 lg:gap-12">
          {/* Left Copy & Sign-in CTA */}
          <div className="flex flex-col justify-center lg:col-span-5">
            <h1 className="font-display text-4xl font-semibold leading-[1.12] tracking-tight text-balance lg:text-[44px]">
              Every folder, file, and note in one calm vault.
            </h1>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
              Drop entire folder trees, PDFs, images, spreadsheets, notes, or links.
              Organize them with structured tags and retrieve anything instantly using
              operator-powered smart search.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:max-w-xs">
              <button
                type="button"
                onClick={handleSignIn}
                disabled={loading}
                className="flex min-h-[44px] w-full items-center justify-center gap-3 rounded-md bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.18v2.73h5.51c-.24 1.27-.96 2.34-2.05 3.06v2.54h3.31c1.94-1.78 3.06-4.41 3.06-7.53 0-.27-.02-.54-.05-.8z"
                  />
                  <path
                    fill="currentColor"
                    fillOpacity="0.85"
                    d="M12.17 21c2.77 0 5.1-.92 6.8-2.48l-3.31-2.54c-.92.62-2.1.99-3.49.99-2.68 0-4.96-1.81-5.77-4.25H3v2.62A9.99 9.99 0 0012.17 21z"
                  />
                  <path
                    fill="currentColor"
                    fillOpacity="0.7"
                    d="M6.4 12.72a5.98 5.98 0 010-3.82V6.28H3a10 10 0 000 9.06l3.4-2.62z"
                  />
                  <path
                    fill="currentColor"
                    fillOpacity="0.9"
                    d="M12.17 5.03c1.51 0 2.86.52 3.93 1.54l2.94-2.94C17.26 1.98 14.94 1 12.17 1A9.99 9.99 0 003 6.28l3.4 2.62c.81-2.44 3.09-3.87 5.77-3.87z"
                  />
                </svg>
                <span>{loading ? 'Connecting…' : 'Continue with Google'}</span>
              </button>
              {error && (
                <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">
                  {error}
                </p>
              )}
              <p className="text-xs leading-relaxed text-[#6B7585] dark:text-[#8A94A6]">
                Private workspace scoped strictly to your Google account.
              </p>
            </div>
          </div>

          {/* Right Interactive Workspace Preview */}
          <div
            id="preview"
            className="flex flex-col overflow-hidden rounded-lg border border-[#E2E6EC] bg-white dark:border-[#263040] dark:bg-[#151B24] lg:col-span-7"
          >
            <div className="flex items-center gap-3 border-b border-[#E2E6EC] px-4 py-3 dark:border-[#263040]">
              <Search className="h-4 w-4 shrink-0 text-[#6B7585]" />
              <input
                type="text"
                value={previewQuery}
                onChange={(e) => setPreviewQuery(e.target.value)}
                placeholder="Try filtering: finance, specs, pdf…"
                aria-label="Interactive search preview"
                className="w-full bg-transparent text-sm text-[#111827] placeholder-[#6B7585] focus:outline-none dark:text-[#F3F5F8]"
              />
              {previewQuery && (
                <button
                  type="button"
                  onClick={() => setPreviewQuery('')}
                  className="text-xs text-[#6B7585] hover:text-[#111827] dark:hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex items-center gap-4 border-b border-[#E2E6EC] bg-[#F8F9FB] px-4 py-2 text-xs text-[#525C6B] dark:border-[#263040] dark:bg-[#0D1117]/60 dark:text-[#9AA5B4]">
              <span className="font-mono">tag:finance</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">type:pdf</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">in:specs</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">is:starred</span>
            </div>

            <div className="divide-y divide-[#E2E6EC] dark:divide-[#263040]">
              {filteredPreview.length === 0 ? (
                <div className="px-4 py-10 text-center text-sm text-[#6B7585]">
                  No preview items match “{previewQuery}”.
                </div>
              ) : (
                filteredPreview.map((row) => {
                  const Icon = row.icon;
                  return (
                    <div
                      key={row.name}
                      className="flex items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Icon className={`h-4 w-4 shrink-0 ${row.iconColor}`} />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-[#111827] dark:text-[#F3F5F8]">
                            {row.name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-xs text-[#6B7585] dark:text-[#8A94A6]">
                            <span className="truncate">{row.folder}</span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className={`h-1.5 w-1.5 rounded-sm ${row.dot}`} />
                              {row.tag}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-4 font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                        <span>{row.size}</span>
                        <span className="hidden w-14 text-right sm:inline">{row.date}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* 3-Column Feature Row */}
        <section
          id="features"
          className="mt-16 grid gap-8 border-t border-[#E2E6EC] pt-10 dark:border-[#263040] md:grid-cols-3"
        >
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827] dark:text-[#F3F5F8]">
              <Folder className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <span>Folders and any file</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
              Drag and drop nested folder trees, PDFs, media, archives, or write rich
              notes and save links directly inside the same hierarchy.
            </p>
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827] dark:text-[#F3F5F8]">
              <Tag className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <span>Structured tagging</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
              Cross-cut folders with color-coded tags, batch-tag selected items in one
              step, and surface untagged files waiting to be sorted.
            </p>
          </div>
          <div id="storage">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827] dark:text-[#F3F5F8]">
              <Search className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
              <span>Smart operator search</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[#525C6B] dark:text-[#9AA5B4]">
              Combine fuzzy keyword search inside document text with operators like{' '}
              <span className="font-mono text-xs">tag:</span>,{' '}
              <span className="font-mono text-xs">type:</span>,{' '}
              <span className="font-mono text-xs">in:</span>, and{' '}
              <span className="font-mono text-xs">size:&gt;1mb</span>.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileSearch,
  FileText,
  GraduationCap,
  Layers,
  Printer,
  RefreshCw,
  Save,
  ScanText,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { FolderRecord, VaultItemRecord } from '../types';
import { getLocalBlob } from '../lib/blobStore';
import { buildFolderPathMap, getDescendantFolderIds } from '../lib/smartSearch';
import {
  buildDetectedPapers,
  buildPyqCacheKey,
  formatPyqReportAsMarkdown,
  getYearWindowRange,
  groupPapersBySubject,
  loadCachedPyqReport,
  renderPaperForOcr,
  saveCachedPyqReport,
  type DetectedPyqPaper,
  type PyqAnalysisReport,
  type PyqYearWindow,
} from '../lib/pyqParser';
import { requestPyqAnalysis, runPyqVisionOcr } from '../lib/pyqService';
import { saveOcrTextToItem } from '../lib/vaultService';

interface PyqAnalyzerViewProps {
  uid: string;
  folders: FolderRecord[];
  items: VaultItemRecord[];
  theme: 'light' | 'dark';
  onSelectItem: (itemId: string) => void;
  onSaveAsNote: (data: {
    name: string;
    contentText: string;
    description: string;
    folderId: string;
    tags: string[];
  }) => Promise<void>;
  onBackToVault: () => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

type AnalyzerTab = 'repeated' | 'trends' | 'predicted';

interface OcrProgressState {
  done: number;
  total: number;
  currentName: string;
  pageNote: string;
}

const YEAR_WINDOW_OPTIONS: Array<{ id: PyqYearWindow; label: string }> = [
  { id: '2', label: 'Last 2 years' },
  { id: '3', label: 'Last 3 years' },
  { id: '5', label: 'Last 5 years' },
  { id: 'all', label: 'All years' },
];

export function PyqAnalyzerView({
  uid,
  folders,
  items,
  theme,
  onSelectItem,
  onSaveAsNote,
  onBackToVault,
  onNotify,
}: PyqAnalyzerViewProps) {
  const itemById = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);

  // Folder selector options (all active folders with recursive paper count)
  const folderOptions = useMemo(() => {
    const activeFolders = folders.filter((f) => !f.trashed);
    const pathMap = buildFolderPathMap(activeFolders);
    const activeItems = items.filter(
      (it) => !it.trashed && (it.kind === 'file' || it.kind === 'note'),
    );

    return activeFolders
      .map((f) => {
        const desc = getDescendantFolderIds(f.id, activeFolders);
        const count = activeItems.filter((it) => it.folderId && desc.has(it.folderId)).length;
        return {
          id: f.id,
          label: pathMap.get(f.id) || f.name,
          count,
          depth: (pathMap.get(f.id) || '').split('/').length - 1,
        };
      })
      .filter((opt) => opt.count > 0)
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [folders, items]);

  const [rootFolderId, setRootFolderId] = useState<string>('');
  const [semesterFilter, setSemesterFilter] = useState<string>('all');
  const [subjectKey, setSubjectKey] = useState<string>('');
  const [activeCodeFilter, setActiveCodeFilter] = useState<string>('all');
  const [yearWindow, setYearWindow] = useState<PyqYearWindow>('all');
  const [paperSearch, setPaperSearch] = useState<string>('');
  const [papersOpen, setPapersOpen] = useState<boolean>(false);

  // Default to Deep analysis per user request
  const [speed, setSpeed] = useState<'fast' | 'deep'>('deep');
  const [activeTab, setActiveTab] = useState<AnalyzerTab>('repeated');

  // Repeated questions filters
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const [questionSearch, setQuestionSearch] = useState<string>('');

  // OCR batch state
  const [excludedOcrIds, setExcludedOcrIds] = useState<Set<string>>(() => new Set());
  const [ocrProgress, setOcrProgress] = useState<OcrProgressState | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);

  // Analysis state
  const [report, setReport] = useState<PyqAnalysisReport | null>(null);
  const [reportIsCached, setReportIsCached] = useState<boolean>(false);
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analysisError, setAnalysisError] = useState<string>('');
  const [savingNote, setSavingNote] = useState<boolean>(false);

  // Keep rootFolderId valid if deleted
  useEffect(() => {
    if (rootFolderId && !folderOptions.some((f) => f.id === rootFolderId)) {
      setRootFolderId('');
    }
  }, [rootFolderId, folderOptions]);

  // All papers across selected folder (recursively fetching every subfolder)
  const allPapers = useMemo(
    () => buildDetectedPapers(folders, items, rootFolderId),
    [folders, items, rootFolderId],
  );

  const semesterOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of allPapers) set.add(p.semester);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allPapers]);

  // Reset semester if no longer present in selected folder
  useEffect(() => {
    if (semesterFilter !== 'all' && !semesterOptions.includes(semesterFilter)) {
      setSemesterFilter('all');
    }
  }, [semesterFilter, semesterOptions]);

  const semesterPapers = useMemo(
    () =>
      semesterFilter === 'all'
        ? allPapers
        : allPapers.filter((p) => p.semester === semesterFilter),
    [allPapers, semesterFilter],
  );

  // Grouped subjects by canonical Subject Name (2+ different codes merged automatically!)
  const subjectGroups = useMemo(
    () => groupPapersBySubject(semesterPapers),
    [semesterPapers],
  );

  // Keep selected subject valid when folder or semester changes
  useEffect(() => {
    if (subjectGroups.length === 0) {
      if (subjectKey !== '') setSubjectKey('');
      return;
    }
    if (!subjectGroups.some((s) => s.subjectKey === subjectKey)) {
      setSubjectKey(subjectGroups[0].subjectKey);
    }
  }, [subjectGroups, subjectKey]);

  const selectedSubject = useMemo(
    () => subjectGroups.find((s) => s.subjectKey === subjectKey) || null,
    [subjectGroups, subjectKey],
  );

  // Reset code filter and errors when switching subject
  useEffect(() => {
    setActiveCodeFilter('all');
    setExcludedOcrIds(new Set());
    setAnalysisError('');
  }, [subjectKey]);

  const subjectPapers = useMemo(
    () => selectedSubject?.papers || [],
    [selectedSubject],
  );

  // Papers filtered by specific code (if user clicked one code chip instead of "All codes")
  const codeFilteredPapers = useMemo(() => {
    if (activeCodeFilter === 'all') return subjectPapers;
    return subjectPapers.filter((p) => (p.subjectCode || 'NO-CODE') === activeCodeFilter);
  }, [subjectPapers, activeCodeFilter]);

  // Compute exact active year window based on the selected subject's papers
  const yearRange = useMemo(
    () => getYearWindowRange(codeFilteredPapers, yearWindow),
    [codeFilteredPapers, yearWindow],
  );

  const filteredPapers = useMemo(() => {
    const q = paperSearch.trim().toLowerCase();
    return codeFilteredPapers.filter((p) => {
      if (yearWindow !== 'all' && yearRange.minYear !== null) {
        if (p.year === null) return false;
        if (p.year < yearRange.minYear) return false;
        if (yearRange.maxYear !== null && p.year > yearRange.maxYear) return false;
      }
      if (q) {
        const hay = `${p.item.name} ${p.folderPath} ${p.subjectCode} ${p.subjectName} ${p.examSession}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [codeFilteredPapers, yearWindow, yearRange, paperSearch]);

  const activeSubjectCodes = useMemo(() => {
    const set = new Set<string>();
    for (const p of filteredPapers) {
      if (p.subjectCode && p.subjectCode !== 'NO-CODE') {
        set.add(p.subjectCode);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [filteredPapers]);

  const readyPapers = useMemo(
    () => filteredPapers.filter((p) => p.status === 'ready'),
    [filteredPapers],
  );
  const ocrCandidates = useMemo(
    () => filteredPapers.filter((p) => p.status === 'needs_ocr'),
    [filteredPapers],
  );
  const missingLocalCount = useMemo(
    () => filteredPapers.filter((p) => p.status === 'missing_local').length,
    [filteredPapers],
  );

  const selectedOcrPapers = useMemo(
    () => ocrCandidates.filter((p) => !excludedOcrIds.has(p.item.id)),
    [ocrCandidates, excludedOcrIds],
  );

  const cacheKey = useMemo(() => {
    if (!subjectKey || readyPapers.length === 0) return '';
    return buildPyqCacheKey(
      `${subjectKey}:${activeCodeFilter}`,
      readyPapers.map((p) => p.item.id),
      yearWindow,
      speed,
    );
  }, [subjectKey, activeCodeFilter, readyPapers, yearWindow, speed]);

  // Restore cached report when switching subject, code filter, year window, or speed
  useEffect(() => {
    if (!cacheKey) {
      setReport(null);
      setReportIsCached(false);
      return;
    }
    const cached = loadCachedPyqReport(cacheKey);
    if (cached) {
      setReport(cached);
      setReportIsCached(true);
    } else {
      setReport(null);
      setReportIsCached(false);
    }
  }, [cacheKey]);

  const toggleOcrSelection = (itemId: string) => {
    setExcludedOcrIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const handleBatchOcr = async () => {
    if (ocrProgress || selectedOcrPapers.length === 0) return;
    const controller = new AbortController();
    ocrAbortRef.current = controller;

    let succeeded = 0;
    let failed = 0;

    setOcrProgress({
      done: 0,
      total: selectedOcrPapers.length,
      currentName: selectedOcrPapers[0].item.name,
      pageNote: 'Preparing…',
    });

    try {
      for (let i = 0; i < selectedOcrPapers.length; i += 1) {
        if (controller.signal.aborted) break;
        const paper = selectedOcrPapers[i];
        setOcrProgress({
          done: i,
          total: selectedOcrPapers.length,
          currentName: paper.item.name,
          pageNote: 'Rendering pages…',
        });

        try {
          if (!paper.item.localBlobId) {
            failed += 1;
            continue;
          }
          const blob = await getLocalBlob(paper.item.localBlobId);
          if (!blob) {
            failed += 1;
            continue;
          }

          const images = await renderPaperForOcr(
            blob,
            paper.item.mimeType || '',
            paper.item.name,
            6,
            (donePages, totalPages) => {
              setOcrProgress({
                done: i,
                total: selectedOcrPapers.length,
                currentName: paper.item.name,
                pageNote: `Page ${donePages}/${totalPages}`,
              });
            },
          );

          if (controller.signal.aborted) break;
          if (images.length === 0) {
            failed += 1;
            continue;
          }

          setOcrProgress({
            done: i,
            total: selectedOcrPapers.length,
            currentName: paper.item.name,
            pageNote: `Reading ${images.length} page${images.length === 1 ? '' : 's'}…`,
          });

          const res = await runPyqVisionOcr({
            fileName: paper.item.name,
            images,
            signal: controller.signal,
          });

          if (res.extractedText.trim().length > 0) {
            await saveOcrTextToItem(uid, paper.item.id, res.extractedText);
            succeeded += 1;
          } else {
            failed += 1;
          }
        } catch (err) {
          if (controller.signal.aborted) break;
          console.warn('OCR failed for paper:', paper.item.name, err);
          failed += 1;
        }
      }

      if (controller.signal.aborted) {
        onNotify(
          `Scan cancelled. Extracted text from ${succeeded} paper${succeeded === 1 ? '' : 's'}.`,
          'info',
        );
      } else if (succeeded > 0) {
        onNotify(
          `Extracted text from ${succeeded} scanned paper${succeeded === 1 ? '' : 's'}${failed > 0 ? ` (${failed} skipped)` : ''}.`,
          'success',
        );
      } else {
        onNotify('Could not extract readable text from the selected scanned papers.', 'error');
      }
    } finally {
      ocrAbortRef.current = null;
      setOcrProgress(null);
    }
  };

  const handleAnalyze = async () => {
    if (analyzing || !selectedSubject) return;
    if (readyPapers.length === 0) {
      setAnalysisError(
        ocrCandidates.length > 0
          ? 'No readable text in this year window yet. Run "Scan unreadable" first so the analyzer can read your scanned papers.'
          : yearWindow !== 'all'
          ? `No readable papers found for ${yearRange.label}. Try selecting "All years" or scanning missing papers.`
          : 'No readable papers found for this subject yet. Upload PDFs/DOCX/images or re-attach missing local files.',
      );
      return;
    }

    setAnalyzing(true);
    setAnalysisError('');
    try {
      const result = await requestPyqAnalysis({
        subjectCode: activeSubjectCodes[0] || 'NO-CODE',
        subjectCodes: activeSubjectCodes,
        subjectName: selectedSubject.subjectName,
        semester: semesterFilter === 'all' ? selectedSubject.semesters.join(', ') : semesterFilter,
        yearWindowLabel: yearRange.label,
        speed,
        papers: readyPapers,
      });
      setReport(result);
      setReportIsCached(false);
      if (cacheKey) saveCachedPyqReport(cacheKey, result);
      onNotify(
        `${speed === 'deep' ? 'Deep' : 'Fast'} analysis complete for ${selectedSubject.subjectName} (${readyPapers.length} paper${readyPapers.length === 1 ? '' : 's'}).`,
        'success',
      );
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'PYQ analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveNote = async () => {
    if (!report || savingNote) return;
    setSavingNote(true);
    try {
      const folderId = readyPapers[0]?.item.folderId || filteredPapers[0]?.item.folderId || '';
      const label = report.subjectName || selectedSubject?.subjectName || 'Subject';
      const codesStr =
        report.subjectCodes && report.subjectCodes.length > 0
          ? ` (${report.subjectCodes.join(', ')})`
          : '';
      await onSaveAsNote({
        name: `${label} — PYQ Analysis & Predicted Paper`,
        contentText: formatPyqReportAsMarkdown(report),
        description: `AKTU PYQ analysis for ${label}${codesStr} covering ${report.paperCount} paper${report.paperCount === 1 ? '' : 's'} · ${report.yearWindowLabel || 'All years'}.`,
        folderId,
        tags: ['pyq-analysis'],
      });
      onNotify(`Saved analysis note for ${label}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save note.', 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const renderSourceLinks = (sourceIds: string[]) => {
    const valid = sourceIds
      .map((id) => itemById.get(id))
      .filter((it): it is VaultItemRecord => Boolean(it));
    if (valid.length === 0) return null;
    return (
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[11px] text-[#6B7585] dark:text-[#8A94A6]">Sources:</span>
        {valid.slice(0, 5).map((src) => (
          <button
            key={src.id}
            type="button"
            onClick={() => onSelectItem(src.id)}
            className="inline-flex max-w-[220px] items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline print:hidden dark:text-[#60A5FA]"
            title={`Preview ${src.name}`}
          >
            <FileText className="h-3 w-3 shrink-0" />
            <span className="truncate">{src.name}</span>
          </button>
        ))}
      </div>
    );
  };

  // Filtered repeated questions
  const unitOptions = useMemo(() => {
    if (!report) return [];
    const set = new Set<string>();
    for (const q of report.repeatedQuestions) {
      if (q.unit) set.add(q.unit);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [report]);

  const filteredRepeated = useMemo(() => {
    if (!report) return [];
    const qLower = questionSearch.trim().toLowerCase();
    return [...report.repeatedQuestions]
      .filter((q) => {
        if (unitFilter !== 'all' && q.unit !== unitFilter) return false;
        if (sectionFilter !== 'all' && q.section !== sectionFilter) return false;
        if (qLower) {
          const hay = `${q.question} ${q.topic} ${q.unit} ${q.years.join(' ')}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      })
      .sort((a, b) => b.frequency - a.frequency || b.marks - a.marks);
  }, [report, unitFilter, sectionFilter, questionSearch]);

  const chartColors = useMemo(
    () =>
      theme === 'dark'
        ? {
            grid: '#263040',
            axis: '#8A94A6',
            tooltipBg: '#151B24',
            tooltipBorder: '#263040',
            tooltipText: '#F3F5F8',
            primary: '#60A5FA',
            secA: '#60A5FA',
            secB: '#34D399',
            secC: '#FBBF24',
          }
        : {
            grid: '#E2E6EC',
            axis: '#6B7585',
            tooltipBg: '#FFFFFF',
            tooltipBorder: '#E2E6EC',
            tooltipText: '#111827',
            primary: '#1D4ED8',
            secA: '#1D4ED8',
            secB: '#0F766E',
            secC: '#B45309',
          },
    [theme],
  );

  const sortedYearTrends = useMemo(() => {
    if (!report) return [];
    return [...report.yearTrends].sort((a, b) => a.year.localeCompare(b.year));
  }, [report]);

  const statusMeta = (paper: DetectedPyqPaper) => {
    if (paper.status === 'ready') {
      return { label: 'Text ready', cls: 'text-emerald-700 dark:text-emerald-400' };
    }
    if (paper.status === 'needs_ocr') {
      return { label: 'Needs OCR', cls: 'text-amber-700 dark:text-amber-400' };
    }
    return { label: 'Local missing', cls: 'text-[#6B7585] dark:text-[#8A94A6]' };
  };

  const reportCodesDisplay = useMemo(() => {
    if (!report) return '';
    if (report.subjectCodes && report.subjectCodes.length > 0) {
      return report.subjectCodes.join(' / ');
    }
    return report.subjectCode && report.subjectCode !== 'NO-CODE' ? report.subjectCode : '';
  }, [report]);

  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-4 py-5 lg:px-8 print:overflow-visible print:bg-white print:p-0 print:text-black">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBackToVault}
            className="mb-1 inline-flex items-center gap-1.5 text-xs font-medium text-[#6B7585] transition-colors hover:text-[#111827] dark:text-[#8A94A6] dark:hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Vault</span>
          </button>
          <div className="flex items-center gap-2.5">
            <GraduationCap className="h-6 w-6 shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]" />
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111827] dark:text-[#F3F5F8]">
              AKTU PYQ Analyzer
            </h1>
          </div>
          <p className="mt-1 font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
            {subjectGroups.length} subject{subjectGroups.length === 1 ? '' : 's'} detected ·{' '}
            {filteredPapers.length} in window · {readyPapers.length} ready · {ocrCandidates.length}{' '}
            need OCR
            {missingLocalCount > 0 ? ` · ${missingLocalCount} local missing` : ''}
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md bg-[#E9EDF2] p-0.5 dark:bg-[#151B24]">
            {(['fast', 'deep'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSpeed(mode)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  speed === mode
                    ? 'bg-white text-[#111827] shadow-sm dark:bg-[#263040] dark:text-white'
                    : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:text-white'
                }`}
              >
                {mode === 'fast' ? 'Fast' : 'Deep'}
              </button>
            ))}
          </div>

          {ocrCandidates.length > 0 && !ocrProgress && (
            <button
              type="button"
              onClick={() => void handleBatchOcr()}
              disabled={selectedOcrPapers.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 text-xs font-medium text-[#111827] transition-colors hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-[#263040] dark:bg-[#151B24] dark:text-[#F3F5F8] dark:hover:border-[#60A5FA]/50 dark:hover:text-[#60A5FA]"
            >
              <ScanText className="h-3.5 w-3.5" />
              <span>Scan unreadable ({selectedOcrPapers.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleAnalyze()}
            disabled={analyzing || !selectedSubject || Boolean(ocrProgress)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-[#1D4ED8] dark:hover:bg-[#2563EB]"
          >
            {analyzing ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {report
                ? speed === 'deep'
                  ? 'Re-run Deep Analysis'
                  : 'Re-analyze PYQs'
                : speed === 'deep'
                ? 'Run Deep Analysis'
                : 'Analyze Subject'}
            </span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="mt-5 space-y-3 rounded-lg border border-[#E2E6EC] bg-white p-3.5 print:hidden dark:border-[#263040] dark:bg-[#151B24]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
          {/* Source Folder (pulls all nested subfolders) */}
          <label className="flex flex-col gap-1 lg:col-span-3">
            <span className="flex items-center gap-1 text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
              <Layers className="h-3 w-3" />
              <span>Folder Scope</span>
            </span>
            <select
              value={rootFolderId}
              onChange={(e) => setRootFolderId(e.target.value)}
              className="h-8 rounded-md border border-[#E2E6EC] bg-white px-2 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
            >
              <option value="">All vault folders ({items.filter((i) => !i.trashed && (i.kind === 'file' || i.kind === 'note')).length})</option>
              {folderOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} ({opt.count})
                </option>
              ))}
            </select>
          </label>

          {/* Semester */}
          <label className="flex flex-col gap-1 lg:col-span-2">
            <span className="text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
              Semester
            </span>
            <select
              value={semesterFilter}
              onChange={(e) => setSemesterFilter(e.target.value)}
              className="h-8 rounded-md border border-[#E2E6EC] bg-white px-2 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
            >
              <option value="all">All semesters</option>
              {semesterOptions.map((sem) => (
                <option key={sem} value={sem}>
                  {sem}
                </option>
              ))}
            </select>
          </label>

          {/* Subject Name (Human-readable names only, NEVER raw codes) */}
          <label className="flex flex-col gap-1 lg:col-span-4">
            <span className="text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
              Subject Name
            </span>
            <select
              value={subjectKey}
              onChange={(e) => setSubjectKey(e.target.value)}
              disabled={subjectGroups.length === 0}
              className="h-8 rounded-md border border-[#E2E6EC] bg-white px-2 text-xs text-[#111827] focus:border-[#1D4ED8] focus:outline-none disabled:opacity-50 dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
            >
              {subjectGroups.length === 0 ? (
                <option value="">No subjects detected</option>
              ) : (
                subjectGroups.map((sub) => {
                  const realCodesCount = sub.codes.filter((c) => c.code !== 'NO-CODE').length;
                  const meta =
                    realCodesCount >= 2
                      ? `${sub.count} papers · ${realCodesCount} codes`
                      : `${sub.count} paper${sub.count === 1 ? '' : 's'}`;
                  return (
                    <option key={sub.subjectKey} value={sub.subjectKey}>
                      {sub.subjectName} ({meta})
                    </option>
                  );
                })
              )}
            </select>
          </label>

          {/* Filter files */}
          <label className="flex flex-col gap-1 lg:col-span-3">
            <span className="text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
              Filter files
            </span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-[#6B7585]" />
              <input
                type="text"
                value={paperSearch}
                onChange={(e) => setPaperSearch(e.target.value)}
                placeholder="e.g. odd, carry over"
                className="h-8 w-full rounded-md border border-[#E2E6EC] bg-white pl-7 pr-2 text-xs text-[#111827] placeholder:text-[#9AA5B4] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8]"
              />
            </div>
          </label>
        </div>

        {/* Second Row: Year Window Presets + Categorized Subject Codes */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E6EC] pt-3 dark:border-[#263040]">
          {/* Year Window Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
              Years:
            </span>
            <div className="flex flex-wrap items-center rounded-md bg-[#E9EDF2] p-0.5 dark:bg-[#0D1117]">
              {YEAR_WINDOW_OPTIONS.map((opt) => {
                const active = yearWindow === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setYearWindow(opt.id)}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white text-[#111827] shadow-sm dark:bg-[#263040] dark:text-white'
                        : 'text-[#525C6B] hover:text-[#111827] dark:text-[#9AA5B4] dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
              {yearRange.label}
            </span>
          </div>

          {/* Categorized Subject Codes under the selected Subject Name */}
          {selectedSubject && selectedSubject.codes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-[#6B7585] dark:text-[#8A94A6]">
                Codes in {selectedSubject.subjectName}:
              </span>
              {selectedSubject.codes.length > 1 && (
                <button
                  type="button"
                  onClick={() => setActiveCodeFilter('all')}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
                    activeCodeFilter === 'all'
                      ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 font-medium text-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]'
                      : 'border-[#E2E6EC] bg-white text-[#525C6B] hover:text-[#111827] dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#9AA5B4] dark:hover:text-white'
                  }`}
                >
                  All codes ({selectedSubject.count})
                </button>
              )}
              {selectedSubject.codes.map((bucket) => {
                const active = activeCodeFilter === bucket.code;
                return (
                  <button
                    key={bucket.code}
                    type="button"
                    onClick={() =>
                      setActiveCodeFilter((prev) =>
                        selectedSubject.codes.length === 1
                          ? 'all'
                          : prev === bucket.code
                          ? 'all'
                          : bucket.code,
                      )
                    }
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
                      active || selectedSubject.codes.length === 1
                        ? 'border-[#1D4ED8] bg-[#1D4ED8]/10 font-medium text-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#60A5FA]/15 dark:text-[#93C5FD]'
                        : 'border-[#E2E6EC] bg-white text-[#525C6B] hover:text-[#111827] dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#9AA5B4] dark:hover:text-white'
                    }`}
                  >
                    {bucket.code === 'NO-CODE' ? 'Untagged code' : bucket.code} ({bucket.count})
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* OCR Progress Bar */}
      {ocrProgress && (
        <div className="mt-4 rounded-lg border border-[#1D4ED8]/30 bg-white px-4 py-3 print:hidden dark:border-[#60A5FA]/30 dark:bg-[#151B24]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="min-w-0 truncate font-medium text-[#111827] dark:text-[#F3F5F8]">
              Scanning {ocrProgress.currentName}
            </span>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-mono tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                {ocrProgress.pageNote} · {ocrProgress.done}/{ocrProgress.total}
              </span>
              <button
                type="button"
                onClick={() => ocrAbortRef.current?.abort()}
                className="font-medium text-rose-600 hover:underline dark:text-rose-400"
              >
                Cancel
              </button>
            </div>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E6EC] dark:bg-[#263040]">
            <div
              className="h-full bg-[#1D4ED8] transition-all duration-200 dark:bg-[#60A5FA]"
              style={{
                width: `${
                  ocrProgress.total > 0
                    ? Math.min(100, Math.round((ocrProgress.done / ocrProgress.total) * 100))
                    : 15
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Collapsible Source Papers Readiness Strip */}
      {filteredPapers.length > 0 && (
        <div className="mt-4 rounded-lg border border-[#E2E6EC] bg-white print:hidden dark:border-[#263040] dark:bg-[#151B24]">
          <button
            type="button"
            onClick={() => setPapersOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]"
          >
            <span className="flex items-center gap-2 font-medium text-[#111827] dark:text-[#F3F5F8]">
              {papersOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#6B7585]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#6B7585]" />
              )}
              <span>Source papers ({filteredPapers.length})</span>
            </span>
            <span className="font-mono tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
              Click any paper to preview
            </span>
          </button>

          {papersOpen && (
            <div className="max-h-64 divide-y divide-[#E2E6EC] overflow-y-auto border-t border-[#E2E6EC] dark:divide-[#263040] dark:border-[#263040]">
              {filteredPapers.map((paper) => {
                const meta = statusMeta(paper);
                const checked = !excludedOcrIds.has(paper.item.id);
                return (
                  <div
                    key={paper.item.id}
                    className="flex items-center justify-between gap-3 px-4 py-2 text-xs hover:bg-[#F8F9FB] dark:hover:bg-[#1C2430]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {paper.status === 'needs_ocr' ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOcrSelection(paper.item.id)}
                          aria-label={`Include ${paper.item.name} in OCR scan`}
                          className="h-3.5 w-3.5 rounded border-[#CBD2DC] accent-[#1D4ED8]"
                        />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#6B7585]" />
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectItem(paper.item.id)}
                        className="min-w-0 truncate text-left font-medium text-[#111827] hover:text-[#1D4ED8] hover:underline dark:text-[#F3F5F8] dark:hover:text-[#60A5FA]"
                      >
                        {paper.item.name}
                      </button>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                      {paper.subjectCode !== 'NO-CODE' && (
                        <>
                          <span className="text-[#1D4ED8] dark:text-[#60A5FA]">
                            {paper.subjectCode}
                          </span>
                          <span aria-hidden="true" className="text-[#CBD2DC] dark:text-[#334155]">
                            ·
                          </span>
                        </>
                      )}
                      <span className="text-[#6B7585] dark:text-[#8A94A6]">
                        {paper.year ?? '—'}
                        {paper.examSession ? ` ${paper.examSession}` : ''}
                      </span>
                      <span aria-hidden="true" className="text-[#CBD2DC] dark:text-[#334155]">
                        ·
                      </span>
                      <span className={meta.cls}>{meta.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Error Banner */}
      {analysisError && (
        <div className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 print:hidden dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200">
          <span>{analysisError}</span>
          <button
            type="button"
            onClick={() => setAnalysisError('')}
            aria-label="Dismiss error"
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Empty Vault State */}
      {allPapers.length === 0 ? (
        <div className="mt-8 rounded-lg border border-[#E2E6EC] bg-white px-6 py-12 text-center dark:border-[#263040] dark:bg-[#151B24]">
          <FileSearch className="mx-auto h-9 w-9 text-[#6B7585]" />
          <h2 className="mt-3 font-display text-base font-semibold text-[#111827] dark:text-[#F3F5F8]">
            No question papers found in this folder
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-[#6B7585] dark:text-[#8A94A6]">
            Upload your semester PYQ folders in Folio or change the Folder Scope above. The analyzer
            automatically scans every nested subfolder and merges multiple subject codes under one
            subject name.
          </p>
          <button
            type="button"
            onClick={onBackToVault}
            className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-4 text-xs font-medium text-white hover:bg-[#1E40AF]"
          >
            <span>Go to Vault</span>
          </button>
        </div>
      ) : analyzing ? (
        /* Loading Skeleton matching report layout */
        <div className="mt-6 space-y-4">
          <div className="h-16 animate-pulse rounded-lg border border-[#E2E6EC] bg-white dark:border-[#263040] dark:bg-[#151B24]" />
          <div className="h-10 w-80 animate-pulse rounded-md bg-[#E9EDF2] dark:bg-[#1C2430]" />
          <div className="divide-y divide-[#E2E6EC] rounded-lg border border-[#E2E6EC] bg-white dark:divide-[#263040] dark:border-[#263040] dark:bg-[#151B24]">
            {[1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="space-y-2 p-4">
                <div className="h-4 w-3/4 animate-pulse rounded bg-[#E9EDF2] dark:bg-[#263040]" />
                <div className="h-3 w-1/3 animate-pulse rounded bg-[#F1F3F6] dark:bg-[#1C2430]" />
              </div>
            ))}
          </div>
        </div>
      ) : !report ? (
        /* Ready-to-analyze empty state */
        <div className="mt-6 rounded-lg border border-[#E2E6EC] bg-white px-6 py-12 text-center dark:border-[#263040] dark:bg-[#151B24]">
          <BookOpen className="mx-auto h-9 w-9 text-[#1D4ED8] dark:text-[#60A5FA]" />
          <h2 className="mt-3 font-display text-base font-semibold text-[#111827] dark:text-[#F3F5F8]">
            {selectedSubject
              ? `Ready to analyze ${selectedSubject.subjectName}`
              : 'Select a subject to begin'}
          </h2>
          {selectedSubject && activeSubjectCodes.length > 0 && (
            <p className="mt-1 font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
              Combined codes: {activeSubjectCodes.join(' · ')} · {yearRange.label}
            </p>
          )}
          <p className="mx-auto mt-1.5 max-w-lg text-xs text-[#6B7585] dark:text-[#8A94A6]">
            {readyPapers.length > 0
              ? `${readyPapers.length} readable paper${readyPapers.length === 1 ? '' : 's'} ready. Run ${speed === 'deep' ? 'deep cross-year analysis' : 'analysis'} to merge equivalent questions across codes, chart unit weightage, and build a 70-mark predicted paper.`
              : ocrCandidates.length > 0
              ? `Detected ${ocrCandidates.length} scanned paper${ocrCandidates.length === 1 ? '' : 's'} without searchable text. Run "Scan unreadable" to extract questions with AI vision first.`
              : yearWindow !== 'all'
              ? `No readable papers found for ${yearRange.label}. Switch to "All years" or scan unreadable papers.`
              : 'No readable text found for the selected filters yet.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            {ocrCandidates.length > 0 && !ocrProgress && (
              <button
                type="button"
                onClick={() => void handleBatchOcr()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3.5 text-xs font-medium text-[#111827] hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8] dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8] dark:hover:border-[#60A5FA]/50"
              >
                <ScanText className="h-3.5 w-3.5" />
                <span>Scan unreadable ({selectedOcrPapers.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleAnalyze()}
              disabled={readyPapers.length === 0 || Boolean(ocrProgress)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1D4ED8] px-4 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{speed === 'deep' ? 'Run Deep Analysis' : 'Analyze Subject'}</span>
            </button>
          </div>
        </div>
      ) : (
        /* Report View */
        <div className="mt-6 space-y-5">
          {/* Summary Strip */}
          <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-[#E2E6EC] bg-white p-4 print:hidden dark:border-[#263040] dark:bg-[#151B24]">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                <span className="font-sans text-xs font-semibold text-[#111827] dark:text-[#F3F5F8]">
                  {report.subjectName || selectedSubject?.subjectName}
                </span>
                {reportCodesDisplay && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                      {reportCodesDisplay}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{report.paperCount} papers</span>
                {report.yearWindowLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{report.yearWindowLabel}</span>
                  </>
                )}
                {reportIsCached && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Cached report</span>
                  </>
                )}
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-[#374151] dark:text-[#C9D1DC]">
                {report.summary}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSaveNote()}
                disabled={savingNote}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 text-xs font-medium text-[#111827] hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8] disabled:opacity-50 dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8] dark:hover:border-[#60A5FA]/50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingNote ? 'Saving…' : 'Save as Note'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('predicted');
                  window.setTimeout(() => window.print(), 120);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-3 text-xs font-medium text-[#111827] hover:border-[#1D4ED8]/40 hover:text-[#1D4ED8] dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#F3F5F8] dark:hover:border-[#60A5FA]/50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print / PDF</span>
              </button>
            </div>
          </div>

          {/* Report Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E6EC] print:hidden dark:border-[#263040]">
            <div className="flex items-center gap-5">
              {(
                [
                  {
                    id: 'repeated',
                    label: `Repeated Questions (${report.repeatedQuestions.length})`,
                    icon: FileSearch,
                  },
                  { id: 'trends', label: 'Unit Weightage & Trends', icon: BarChart3 },
                  { id: 'predicted', label: 'Predicted Paper (70M)', icon: GraduationCap },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-[#1D4ED8] text-[#1D4ED8] dark:border-[#60A5FA] dark:text-[#60A5FA]'
                        : 'border-transparent text-[#6B7585] hover:text-[#111827] dark:text-[#8A94A6] dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tab 1: Repeated Questions */}
          {activeTab === 'repeated' && (
            <section className="space-y-4 print:hidden">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1 max-w-sm">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#6B7585]" />
                  <input
                    type="text"
                    value={questionSearch}
                    onChange={(e) => setQuestionSearch(e.target.value)}
                    placeholder="Search questions or topics…"
                    className="h-8 w-full rounded-md border border-[#E2E6EC] bg-white pl-8 pr-2.5 text-xs text-[#111827] placeholder:text-[#9AA5B4] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#151B24] dark:text-[#F3F5F8]"
                  />
                </div>
                <select
                  aria-label="Filter by unit"
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                  className="h-8 rounded-md border border-[#E2E6EC] bg-white px-2.5 text-xs text-[#374151] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#151B24] dark:text-[#C9D1DC]"
                >
                  <option value="all">All units</option>
                  {unitOptions.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by section"
                  value={sectionFilter}
                  onChange={(e) => setSectionFilter(e.target.value)}
                  className="h-8 rounded-md border border-[#E2E6EC] bg-white px-2.5 text-xs text-[#374151] focus:border-[#1D4ED8] focus:outline-none dark:border-[#263040] dark:bg-[#151B24] dark:text-[#C9D1DC]"
                >
                  <option value="all">All sections</option>
                  <option value="A">Section A (2M)</option>
                  <option value="B">Section B (7M)</option>
                  <option value="C">Section C (7M)</option>
                </select>
              </div>

              <div className="divide-y divide-[#E2E6EC] rounded-lg border border-[#E2E6EC] bg-white dark:divide-[#263040] dark:border-[#263040] dark:bg-[#151B24]">
                {filteredRepeated.length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#6B7585] dark:text-[#8A94A6]">
                    No repeated questions match those filters.
                  </p>
                ) : (
                  filteredRepeated.map((q, idx) => {
                    const priorityCls =
                      q.priority === 'high'
                        ? 'text-rose-700 dark:text-rose-400'
                        : q.priority === 'medium'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-[#6B7585] dark:text-[#8A94A6]';
                    return (
                      <div key={`${q.topic}-${idx}`} className="p-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium leading-snug text-[#111827] dark:text-[#F3F5F8]">
                              {q.question}
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6]">
                              <span>{q.unit}</span>
                              <span aria-hidden="true">·</span>
                              <span>Section {q.section}</span>
                              <span aria-hidden="true">·</span>
                              <span>{q.marks}M</span>
                              {q.years.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{q.years.join(', ')}</span>
                                </>
                              )}
                              {q.topic && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-sans">{q.topic}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className={`font-medium capitalize ${priorityCls}`}>
                                {q.priority} priority
                              </span>
                            </div>
                            {renderSourceLinks(q.sourceItemIds)}
                          </div>
                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <div className="text-base font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
                              {q.frequency}×
                            </div>
                            <div className="text-[10px] text-[#6B7585] dark:text-[#8A94A6]">
                              asked
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* Tab 2: Unit Weightage & Trends */}
          {activeTab === 'trends' && (
            <section className="space-y-5 print:hidden">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Unit-wise Marks Weightage */}
                <div className="rounded-lg border border-[#E2E6EC] bg-white p-4 dark:border-[#263040] dark:bg-[#151B24]">
                  <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F5F8]">
                    Unit-Wise Marks Weightage
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B7585] dark:text-[#8A94A6]">
                    Estimated total marks observed across analyzed papers
                  </p>
                  <div className="mt-4 h-[260px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={report.unitWeightage}
                        margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                        <XAxis
                          dataKey="unit"
                          tick={{ fill: chartColors.axis, fontSize: 11 }}
                          axisLine={{ stroke: chartColors.grid }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: chartColors.axis, fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: chartColors.tooltipBg,
                            borderColor: chartColors.tooltipBorder,
                            color: chartColors.tooltipText,
                            fontSize: '12px',
                            borderRadius: '6px',
                          }}
                        />
                        <Bar
                          dataKey="estimatedMarks"
                          name="Estimated Marks"
                          fill={chartColors.primary}
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Year-by-Year Section A/B/C Stacked Trend */}
                <div className="rounded-lg border border-[#E2E6EC] bg-white p-4 dark:border-[#263040] dark:bg-[#151B24]">
                  <h2 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F5F8]">
                    Marks Trend by Year (Sections A / B / C)
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6B7585] dark:text-[#8A94A6]">
                    Chronological breakdown across analyzed exam sessions
                  </p>
                  <div className="mt-4 h-[260px] w-full">
                    {sortedYearTrends.length === 0 ? (
                      <div className="flex h-full items-center justify-center text-xs text-[#6B7585] dark:text-[#8A94A6]">
                        Upload papers from multiple years to view trend bars.
                      </div>
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={sortedYearTrends}
                          margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} vertical={false} />
                          <XAxis
                            dataKey="year"
                            tick={{ fill: chartColors.axis, fontSize: 11 }}
                            axisLine={{ stroke: chartColors.grid }}
                            tickLine={false}
                          />
                          <YAxis
                            tick={{ fill: chartColors.axis, fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: chartColors.tooltipBg,
                              borderColor: chartColors.tooltipBorder,
                              color: chartColors.tooltipText,
                              fontSize: '12px',
                              borderRadius: '6px',
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: '11px' }} />
                          <Bar dataKey="sectionAMarks" name="Section A" stackId="a" fill={chartColors.secA} />
                          <Bar dataKey="sectionBMarks" name="Section B" stackId="a" fill={chartColors.secB} />
                          <Bar
                            dataKey="sectionCMarks"
                            name="Section C"
                            stackId="a"
                            fill={chartColors.secC}
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>
                </div>
              </div>

              {/* Clean 5-row Unit Breakdown Table */}
              <div className="overflow-x-auto rounded-lg border border-[#E2E6EC] bg-white dark:border-[#263040] dark:bg-[#151B24]">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead className="border-b border-[#E2E6EC] bg-[#F8F9FB] text-[#6B7585] dark:border-[#263040] dark:bg-[#0D1117] dark:text-[#8A94A6]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Unit</th>
                      <th className="px-4 py-2.5 font-medium text-right">Questions</th>
                      <th className="px-4 py-2.5 font-medium text-right">Est. Marks</th>
                      <th className="px-4 py-2.5 font-medium text-right">Weight</th>
                      <th className="px-4 py-2.5 font-medium">Recurring Topics</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E6EC] dark:divide-[#263040]">
                    {report.unitWeightage.map((u) => (
                      <tr key={u.unit}>
                        <td className="px-4 py-3 font-medium text-[#111827] dark:text-[#F3F5F8]">
                          <span>{u.unit}</span>
                          {u.label && (
                            <span className="ml-2 font-normal text-[#6B7585] dark:text-[#8A94A6]">
                              {u.label}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#374151] dark:text-[#C9D1DC]">
                          {u.questionCount}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#374151] dark:text-[#C9D1DC]">
                          {u.estimatedMarks}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                          {u.weightPercent}%
                        </td>
                        <td className="px-4 py-3 text-[#525C6B] dark:text-[#9AA5B4]">
                          {u.topTopics.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Tab 3: Predicted Paper (70M) — Print Friendly */}
          {activeTab === 'predicted' && (
            <section className="rounded-lg border border-[#E2E6EC] bg-white p-6 print:border-none print:p-0 dark:border-[#263040] dark:bg-[#151B24]">
              {/* Exam Header */}
              <div className="border-b border-[#E2E6EC] pb-4 text-center dark:border-[#263040] print:border-black">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#6B7585] dark:text-[#8A94A6] print:text-black">
                  Dr. A.P.J. Abdul Kalam Technical University · Predicted Model Paper
                </div>
                <h2 className="mt-1 font-display text-lg font-semibold text-[#111827] dark:text-[#F3F5F8] print:text-black">
                  {report.predictedPaper.subjectName || report.subjectName}
                  {reportCodesDisplay ? ` (${reportCodesDisplay})` : ''}
                </h2>
                <div className="mt-1 flex items-center justify-center gap-3 font-mono text-xs tabular-nums text-[#525C6B] dark:text-[#9AA5B4] print:text-black">
                  <span>Time: {report.predictedPaper.duration || '3 Hours'}</span>
                  <span aria-hidden="true">·</span>
                  <span>Total Marks: {report.predictedPaper.totalMarks || 70}</span>
                </div>
              </div>

              {/* Section A */}
              <div className="mt-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E2E6EC] pb-2 dark:border-[#263040] print:border-black">
                  <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F5F8] print:text-black">
                    Section A — Attempt all questions in brief
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6] print:text-black">
                    7 × 2 = 14 Marks
                  </span>
                </div>
                <div className="mt-3 divide-y divide-[#F1F3F6] dark:divide-[#1C2430] print:divide-neutral-300">
                  {report.predictedPaper.sectionA.map((q) => (
                    <div key={q.label} className="py-3">
                      <div className="flex items-start justify-between gap-4">
                        <p className="text-sm text-[#111827] dark:text-[#F3F5F8] print:text-black">
                          <span className="mr-2 font-mono font-semibold">{q.label}.</span>
                          {q.question}
                        </p>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6] print:text-black">
                          {q.unit} · {q.marks}M
                        </span>
                      </div>
                      {q.rationale && (
                        <p className="mt-1 text-xs text-[#6B7585] print:hidden dark:text-[#8A94A6]">
                          {q.rationale}
                        </p>
                      )}
                      {renderSourceLinks(q.sourceItemIds)}
                    </div>
                  ))}
                </div>
              </div>

              {/* Section B */}
              <div className="mt-7">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E2E6EC] pb-2 dark:border-[#263040] print:border-black">
                  <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F5F8] print:text-black">
                    Section B — Attempt any three of the following
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6] print:text-black">
                    3 × 7 = 21 Marks
                  </span>
                </div>
                <div className="mt-3 divide-y divide-[#F1F3F6] dark:divide-[#1C2430] print:divide-neutral-300">
                  {report.predictedPaper.sectionB.map((q) => (
                    <div key={q.label} className="py-3">
                      <div className="flex items-start justify-between gap-4">
                        <p className="text-sm text-[#111827] dark:text-[#F3F5F8] print:text-black">
                          <span className="mr-2 font-mono font-semibold">{q.label}.</span>
                          {q.question}
                        </p>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6B7585] dark:text-[#8A94A6] print:text-black">
                          {q.unit} · {q.marks}M
                        </span>
                      </div>
                      {q.rationale && (
                        <p className="mt-1 text-xs text-[#6B7585] print:hidden dark:text-[#8A94A6]">
                          {q.rationale}
                        </p>
                      )}
                      {renderSourceLinks(q.sourceItemIds)}
                    </div>
                  ))}
                </div>
              </div>

              {/* Section C */}
              <div className="mt-7">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E2E6EC] pb-2 dark:border-[#263040] print:border-black">
                  <h3 className="font-display text-sm font-semibold text-[#111827] dark:text-[#F3F5F8] print:text-black">
                    Section C — Attempt one part from each question
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-[#6B7585] dark:text-[#8A94A6] print:text-black">
                    5 × 7 = 35 Marks
                  </span>
                </div>
                <div className="mt-3 divide-y divide-[#E2E6EC] dark:divide-[#263040] print:divide-neutral-400">
                  {report.predictedPaper.sectionC.map((q) => (
                    <div key={q.number} className="py-4">
                      <div className="flex items-center justify-between gap-2 text-xs font-mono font-semibold text-[#111827] dark:text-[#F3F5F8] print:text-black">
                        <span>
                          {q.number} · {q.unit}
                        </span>
                        <span className="tabular-nums">{q.marks}M</span>
                      </div>
                      <p className="mt-2 text-sm text-[#111827] dark:text-[#F3F5F8] print:text-black">
                        <span className="mr-2 font-mono text-xs font-medium text-[#6B7585] print:text-black">
                          (a)
                        </span>
                        {q.optionA}
                      </p>
                      <div className="my-1.5 font-mono text-[10px] font-semibold tracking-widest text-[#6B7585] print:text-black">
                        OR
                      </div>
                      <p className="text-sm text-[#111827] dark:text-[#F3F5F8] print:text-black">
                        <span className="mr-2 font-mono text-xs font-medium text-[#6B7585] print:text-black">
                          (b)
                        </span>
                        {q.optionB}
                      </p>
                      {q.rationale && (
                        <p className="mt-2 text-xs text-[#6B7585] print:hidden dark:text-[#8A94A6]">
                          {q.rationale}
                        </p>
                      )}
                      {renderSourceLinks(q.sourceItemIds)}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </main>
  );
}

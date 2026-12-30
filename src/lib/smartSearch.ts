import type { FolderRecord, ItemCategory, TagRecord, VaultItemRecord } from '../types';

export interface ParsedSmartQuery {
  raw: string;
  terms: string[];
  tags: string[];
  types: string[];
  folders: string[];
  starredOnly: boolean;
  trashedOnly: boolean;
  untaggedOnly: boolean;
  hasContentOnly: boolean;
  hasLocalOnly: boolean;
  minBytes: number | null;
  maxBytes: number | null;
  afterDate: Date | null;
  beforeDate: Date | null;
  hasFilters: boolean;
}

export interface SearchMatch<T> {
  item: T;
  score: number;
  reasons: string[];
  snippet: string;
}

const TYPE_ALIAS_MAP: Record<string, ItemCategory | 'folder'> = {
  pdf: 'pdf',
  image: 'image',
  img: 'image',
  photo: 'image',
  doc: 'document',
  docx: 'document',
  document: 'document',
  text: 'document',
  sheet: 'spreadsheet',
  spreadsheet: 'spreadsheet',
  csv: 'spreadsheet',
  excel: 'spreadsheet',
  slide: 'presentation',
  slides: 'presentation',
  presentation: 'presentation',
  ppt: 'presentation',
  code: 'code',
  script: 'code',
  audio: 'audio',
  sound: 'audio',
  video: 'video',
  movie: 'video',
  zip: 'archive',
  archive: 'archive',
  note: 'note',
  notes: 'note',
  link: 'link',
  url: 'link',
  bookmark: 'link',
  folder: 'folder',
  dir: 'folder',
};

function parseSizeExpr(expr: string): { op: '>' | '<'; bytes: number } | null {
  const m = expr.trim().match(/^([<>]=?)?\s*(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i);
  if (!m) return null;
  const op = (m[1]?.startsWith('<') ? '<' : '>') as '>' | '<';
  const num = parseFloat(m[2]);
  const unit = (m[3] || 'b').toLowerCase();
  const mult =
    unit === 'gb'
      ? 1024 ** 3
      : unit === 'mb'
      ? 1024 ** 2
      : unit === 'kb'
      ? 1024
      : 1;
  return { op, bytes: Math.round(num * mult) };
}

function parseDateExpr(expr: string): Date | null {
  const trimmed = expr.trim();
  if (!trimmed) return null;
  if (trimmed === 'today') {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }
  if (trimmed === 'week') {
    return new Date(Date.now() - 7 * 86400000);
  }
  if (trimmed === 'month') {
    return new Date(Date.now() - 30 * 86400000);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function parseSmartQuery(raw: string): ParsedSmartQuery {
  const result: ParsedSmartQuery = {
    raw: raw.trim(),
    terms: [],
    tags: [],
    types: [],
    folders: [],
    starredOnly: false,
    trashedOnly: false,
    untaggedOnly: false,
    hasContentOnly: false,
    hasLocalOnly: false,
    minBytes: null,
    maxBytes: null,
    afterDate: null,
    beforeDate: null,
    hasFilters: false,
  };

  if (!result.raw) return result;

  // Tokenize supporting quoted strings like folder:"Client Work" or tag:q4
  const tokenRegex = /([a-zA-Z]+:(?:"[^"]*"|'[^']*'|[^\s]+)|"[^"]*"|'[^']*'|[^\s]+)/g;
  const tokens = result.raw.match(tokenRegex) || [];

  for (const token of tokens) {
    const colonIdx = token.indexOf(':');
    if (colonIdx > 0 && !token.startsWith('"') && !token.startsWith("'")) {
      const key = token.slice(0, colonIdx).toLowerCase();
      let val = token.slice(colonIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      const lowerVal = val.toLowerCase();
      if (!lowerVal) continue;

      if (key === 'tag' || key === 't') {
        result.tags.push(lowerVal.replace(/^#/, ''));
        result.hasFilters = true;
        continue;
      }
      if (key === 'type' || key === 'kind' || key === 'ext') {
        result.types.push(lowerVal);
        result.hasFilters = true;
        continue;
      }
      if (key === 'in' || key === 'folder' || key === 'dir') {
        result.folders.push(lowerVal);
        result.hasFilters = true;
        continue;
      }
      if (key === 'is') {
        if (lowerVal === 'starred' || lowerVal === 'star' || lowerVal === 'favorite') {
          result.starredOnly = true;
          result.hasFilters = true;
          continue;
        }
        if (lowerVal === 'trashed' || lowerVal === 'trash') {
          result.trashedOnly = true;
          result.hasFilters = true;
          continue;
        }
        if (lowerVal === 'untagged') {
          result.untaggedOnly = true;
          result.hasFilters = true;
          continue;
        }
      }
      if (key === 'has') {
        if (lowerVal === 'content' || lowerVal === 'text') {
          result.hasContentOnly = true;
          result.hasFilters = true;
          continue;
        }
        if (lowerVal === 'file' || lowerVal === 'local') {
          result.hasLocalOnly = true;
          result.hasFilters = true;
          continue;
        }
      }
      if (key === 'size') {
        const parsed = parseSizeExpr(val);
        if (parsed) {
          if (parsed.op === '>') result.minBytes = parsed.bytes;
          else result.maxBytes = parsed.bytes;
          result.hasFilters = true;
          continue;
        }
      }
      if (key === 'after' || key === 'since') {
        const d = parseDateExpr(val);
        if (d) {
          result.afterDate = d;
          result.hasFilters = true;
          continue;
        }
      }
      if (key === 'before' || key === 'until') {
        const d = parseDateExpr(val);
        if (d) {
          d.setHours(23, 59, 59, 999);
          result.beforeDate = d;
          result.hasFilters = true;
          continue;
        }
      }
    }

    // Tag shorthand with #tag
    if (token.startsWith('#') && token.length > 1) {
      result.tags.push(token.slice(1).toLowerCase());
      result.hasFilters = true;
      continue;
    }

    let cleaned = token;
    if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
      cleaned = cleaned.slice(1, -1);
    }
    if (cleaned.trim()) {
      result.terms.push(cleaned.toLowerCase());
    }
  }

  return result;
}

function fuzzySubsequenceScore(needle: string, haystack: string): number {
  if (!needle || !haystack) return 0;
  let ni = 0;
  let hi = 0;
  let consecutive = 0;
  let maxConsecutive = 0;
  while (ni < needle.length && hi < haystack.length) {
    if (needle[ni] === haystack[hi]) {
      ni += 1;
      consecutive += 1;
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
    } else {
      consecutive = 0;
    }
    hi += 1;
  }
  if (ni < needle.length) return 0;
  const density = needle.length / Math.max(haystack.length, 1);
  return Math.round(10 + maxConsecutive * 4 + density * 15);
}

function extractSnippet(text: string, term: string): string {
  if (!text || !term) return '';
  const idx = text.toLowerCase().indexOf(term.toLowerCase());
  if (idx === -1) return '';
  const start = Math.max(0, idx - 36);
  const end = Math.min(text.length, idx + term.length + 64);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

export function buildFolderPathMap(folders: FolderRecord[]): Map<string, string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const pathMap = new Map<string, string>();

  const resolve = (id: string, depth = 0): string => {
    if (!id || depth > 20) return '';
    if (pathMap.has(id)) return pathMap.get(id)!;
    const folder = byId.get(id);
    if (!folder) return '';
    const parent = folder.parentId ? resolve(folder.parentId, depth + 1) : '';
    const full = parent ? `${parent} / ${folder.name}` : folder.name;
    pathMap.set(id, full);
    return full;
  };

  for (const f of folders) {
    resolve(f.id);
  }
  return pathMap;
}

export function getDescendantFolderIds(rootId: string, folders: FolderRecord[]): Set<string> {
  const set = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of folders) {
      if (f.parentId && set.has(f.parentId) && !set.has(f.id)) {
        set.add(f.id);
        changed = true;
      }
    }
  }
  return set;
}

export function searchVaultItems(
  items: VaultItemRecord[],
  folders: FolderRecord[],
  tags: TagRecord[],
  parsed: ParsedSmartQuery,
  includeTrashed = false,
): SearchMatch<VaultItemRecord>[] {
  const pathMap = buildFolderPathMap(folders);
  const tagNameMap = new Map(tags.map((t) => [t.slug, t.name.toLowerCase()]));

  // Pre-compute matching folder ID sets for `in:` / `folder:` filters
  const allowedFolderSets = parsed.folders.map((needle) => {
    const matchedIds = new Set<string>();
    for (const f of folders) {
      const pathLower = (pathMap.get(f.id) || f.name).toLowerCase();
      if (f.name.toLowerCase().includes(needle) || pathLower.includes(needle)) {
        for (const id of getDescendantFolderIds(f.id, folders)) {
          matchedIds.add(id);
        }
      }
    }
    return matchedIds;
  });

  const results: SearchMatch<VaultItemRecord>[] = [];

  for (const item of items) {
    if (parsed.trashedOnly) {
      if (!item.trashed) continue;
    } else if (!includeTrashed && item.trashed) {
      continue;
    }

    if (parsed.starredOnly && !item.starred) continue;
    if (parsed.untaggedOnly && item.tags.length > 0) continue;
    if (parsed.hasContentOnly && !item.contentText.trim()) continue;
    if (parsed.hasLocalOnly && !item.hasLocalBlob) continue;
    if (parsed.minBytes !== null && item.sizeBytes < parsed.minBytes) continue;
    if (parsed.maxBytes !== null && item.sizeBytes > parsed.maxBytes) continue;

    const updatedMs = item.updatedAt ? item.updatedAt.toMillis() : 0;
    if (parsed.afterDate && updatedMs < parsed.afterDate.getTime()) continue;
    if (parsed.beforeDate && updatedMs > parsed.beforeDate.getTime()) continue;

    if (parsed.tags.length > 0) {
      const ok = parsed.tags.every((needle) =>
        item.tags.some((slug) => {
          const tName = tagNameMap.get(slug) || slug;
          return slug.includes(needle) || tName.includes(needle);
        }),
      );
      if (!ok) continue;
    }

    if (parsed.types.length > 0) {
      const ok = parsed.types.some((t) => {
        const mapped = TYPE_ALIAS_MAP[t];
        if (mapped === 'folder') return false;
        if (mapped && item.category === mapped) return true;
        if (item.kind === t) return true;
        if (item.extension && item.extension.toLowerCase() === t.replace(/^\./, '')) return true;
        return item.category.toLowerCase().includes(t);
      });
      if (!ok) continue;
    }

    if (allowedFolderSets.length > 0) {
      const ok = allowedFolderSets.every((idSet) => item.folderId && idSet.has(item.folderId));
      if (!ok) continue;
    }

    let score = 0;
    const reasons: string[] = [];
    let snippet = '';

    if (parsed.terms.length > 0) {
      const nameLower = item.name.toLowerCase();
      const descLower = item.description.toLowerCase();
      const contentLower = item.contentText.toLowerCase();
      const pathLower = (pathMap.get(item.folderId) || '').toLowerCase();
      const urlLower = item.url.toLowerCase();
      const extLower = item.extension.toLowerCase();
      const tagStrings = item.tags.map((slug) => `${slug} ${tagNameMap.get(slug) || ''}`).join(' ').toLowerCase();

      let allTermsMatched = true;
      for (const term of parsed.terms) {
        let termScore = 0;
        if (nameLower === term) {
          termScore = 120;
          reasons.push('Exact name');
        } else if (nameLower.startsWith(term)) {
          termScore = 80;
          reasons.push('Name');
        } else if (nameLower.includes(term)) {
          termScore = 60;
          reasons.push('Name');
        } else if (extLower && extLower === term.replace(/^\./, '')) {
          termScore = 40;
          reasons.push(`Type .${extLower}`);
        }

        if (tagStrings.includes(term)) {
          termScore = Math.max(termScore, 48);
          reasons.push('Tag');
        }

        if (pathLower.includes(term)) {
          termScore = Math.max(termScore, 34);
          reasons.push('Folder path');
        }

        if (descLower.includes(term)) {
          termScore = Math.max(termScore, 30);
          reasons.push('Description');
          if (!snippet) snippet = extractSnippet(item.description, term);
        }

        if (urlLower.includes(term)) {
          termScore = Math.max(termScore, 28);
          reasons.push('URL');
        }

        if (contentLower.includes(term)) {
          termScore = Math.max(termScore, 26);
          reasons.push('Inside content');
          if (!snippet) snippet = extractSnippet(item.contentText, term);
        }

        if (termScore === 0 && term.length >= 3) {
          const fuzzy = fuzzySubsequenceScore(term, nameLower);
          if (fuzzy >= 22) {
            termScore = fuzzy;
            reasons.push('Similar name');
          }
        }

        if (termScore === 0) {
          allTermsMatched = false;
          break;
        }
        score += termScore;
      }

      if (!allTermsMatched) continue;
    } else {
      score = item.starred ? 10 : 1;
    }

    if (parsed.tags.length > 0) {
      reasons.push(`Tagged: ${parsed.tags.join(', ')}`);
    }

    results.push({
      item,
      score,
      reasons: Array.from(new Set(reasons)).slice(0, 3),
      snippet,
    });
  }

  return results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const at = a.item.updatedAt ? a.item.updatedAt.toMillis() : 0;
    const bt = b.item.updatedAt ? b.item.updatedAt.toMillis() : 0;
    return bt - at;
  });
}

export function searchFolders(
  folders: FolderRecord[],
  parsed: ParsedSmartQuery,
  includeTrashed = false,
): FolderRecord[] {
  if (!parsed.raw) return [];
  if (parsed.tags.length > 0 || parsed.untaggedOnly || parsed.hasContentOnly || parsed.hasLocalOnly) {
    return [];
  }
  if (parsed.minBytes !== null || parsed.maxBytes !== null) return [];
  if (parsed.types.length > 0 && !parsed.types.some((t) => TYPE_ALIAS_MAP[t] === 'folder')) {
    return [];
  }

  return folders.filter((f) => {
    if (parsed.trashedOnly) {
      if (!f.trashed) return false;
    } else if (!includeTrashed && f.trashed) {
      return false;
    }
    if (parsed.starredOnly && !f.starred) return false;
    if (parsed.terms.length === 0) return parsed.types.some((t) => TYPE_ALIAS_MAP[t] === 'folder');
    const hay = `${f.name} ${f.description}`.toLowerCase();
    return parsed.terms.every((t) => hay.includes(t) || fuzzySubsequenceScore(t, f.name.toLowerCase()) >= 24);
  });
}

export const SEARCH_OPERATORS = [
  { token: 'tag:', label: 'Filter by tag', example: 'tag:finance' },
  { token: 'type:', label: 'File or item type', example: 'type:pdf' },
  { token: 'in:', label: 'Inside a folder', example: 'in:projects' },
  { token: 'is:starred', label: 'Starred items only', example: 'is:starred' },
  { token: 'is:untagged', label: 'Items without tags', example: 'is:untagged' },
  { token: 'size:>1mb', label: 'Larger than 1 MB', example: 'size:>1mb' },
  { token: 'after:month', label: 'Updated this month', example: 'after:month' },
  { token: 'has:content', label: 'Searchable text indexed', example: 'has:content' },
];

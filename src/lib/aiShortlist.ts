import type { FolderRecord, VaultItemRecord } from '../types';
import { auth } from './firebase';
import { buildFolderPathMap, getDescendantFolderIds } from './smartSearch';

export interface ShortlistSubject {
  title: string;
  summary: string;
  priority: 'high' | 'medium' | 'low';
  itemIds: string[];
}

export interface ShortlistedItem {
  id: string;
  name: string;
  reason: string;
  priority: 'high' | 'medium' | 'low';
  relevanceScore: number;
  subject: string;
}

export interface ShortlistResult {
  summary: string;
  subjects: ShortlistSubject[];
  shortlistedItems: ShortlistedItem[];
  suggestedTags: string[];
}

export interface ShortlistRequestInput {
  folderId: string; // '' means vault root
  folderName: string;
  includeSubfolders: boolean;
  criteria: string;
  maxItems: number;
  speed?: 'fast' | 'deep';
  bypassCache?: boolean;
  folders: FolderRecord[];
  items: VaultItemRecord[];
}

const shortlistCache = new Map<string, { ts: number; result: ShortlistResult }>();
const CACHE_TTL_MS = 3 * 60 * 1000;

export const MAX_AI_ITEMS = 1000;
export const MAX_AI_SUBFOLDERS = 250;

function getAdaptiveSnippetLen(count: number): number {
  if (count <= 30) return 1000;
  if (count <= 100) return 400;
  if (count <= 300) return 140;
  return 0;
}

export function gatherFolderScope(
  folderId: string,
  includeSubfolders: boolean,
  folders: FolderRecord[],
  items: VaultItemRecord[],
): { scopedItems: VaultItemRecord[]; subfolderNames: string[] } {
  const activeFolders = folders.filter((f) => !f.trashed);
  const activeItems = items.filter((i) => !i.trashed);

  if (!folderId) {
    if (includeSubfolders) {
      return {
        scopedItems: activeItems,
        subfolderNames: activeFolders.map((f) => f.name).slice(0, MAX_AI_SUBFOLDERS),
      };
    }
    return {
      scopedItems: activeItems.filter((i) => i.folderId === ''),
      subfolderNames: activeFolders
        .filter((f) => f.parentId === '')
        .map((f) => f.name)
        .slice(0, MAX_AI_SUBFOLDERS),
    };
  }

  if (includeSubfolders) {
    const ids = getDescendantFolderIds(folderId, activeFolders);
    const subfolderNames = activeFolders
      .filter((f) => f.id !== folderId && ids.has(f.id))
      .map((f) => f.name)
      .slice(0, MAX_AI_SUBFOLDERS);
    return {
      scopedItems: activeItems.filter((i) => i.folderId && ids.has(i.folderId)),
      subfolderNames,
    };
  }

  return {
    scopedItems: activeItems.filter((i) => i.folderId === folderId),
    subfolderNames: activeFolders
      .filter((f) => f.parentId === folderId)
      .map((f) => f.name)
      .slice(0, MAX_AI_SUBFOLDERS),
  };
}

export async function requestFolderShortlist(
  input: ShortlistRequestInput,
): Promise<ShortlistResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in to shortlist items.');
  }

  const speed = input.speed === 'deep' ? 'deep' : 'fast';
  const pathMap = buildFolderPathMap(input.folders);
  const { scopedItems, subfolderNames } = gatherFolderScope(
    input.folderId,
    input.includeSubfolders,
    input.folders,
    input.items,
  );

  if (scopedItems.length === 0) {
    throw new Error('No items found in this folder to shortlist.');
  }

  const included = scopedItems.slice(0, MAX_AI_ITEMS);
  const snippetCap = getAdaptiveSnippetLen(included.length);

  const itemSignature = included
    .map((it) => `${it.id}:${it.updatedAt ? it.updatedAt.toMillis() : 0}`)
    .join('|');
  const cacheKey = `${input.folderId}|${input.includeSubfolders}|${input.maxItems}|${speed}|${input.criteria.trim().toLowerCase()}|${itemSignature}`;
  if (!input.bypassCache) {
    const cached = shortlistCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return cached.result;
    }
  }

  const idToken = await currentUser.getIdToken();

  const payloadItems = included.map((it) => ({
    id: it.id,
    name: it.name,
    kind: it.kind,
    category: it.category,
    folderPath: it.folderId ? pathMap.get(it.folderId) || input.folderName : 'Vault root',
    tags: it.tags,
    description: it.description.slice(0, included.length > 300 ? 160 : 400),
    contentSnippet: snippetCap > 0 ? it.contentText.slice(0, snippetCap) : '',
    starred: it.starred,
    sizeBytes: it.sizeBytes,
  }));

  const response = await fetch('/api/shortlist', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      folderName: input.folderName,
      criteria: input.criteria.trim(),
      maxItems: input.maxItems,
      speed,
      subfolders: subfolderNames,
      items: payloadItems,
    }),
  });

  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new Error('Received an invalid response from the server.');
  }

  if (!response.ok) {
    const errMsg = typeof data.error === 'string' ? data.error : 'Shortlisting failed.';
    throw new Error(errMsg);
  }

  const result = data as unknown as ShortlistResult;
  shortlistCache.set(cacheKey, { ts: Date.now(), result });
  if (shortlistCache.size > 20) {
    const oldestKey = shortlistCache.keys().next().value;
    if (oldestKey) shortlistCache.delete(oldestKey);
  }
  return result;
}

export function formatShortlistAsMarkdown(
  folderName: string,
  criteria: string,
  result: ShortlistResult,
): string {
  const lines: string[] = [];
  lines.push(`# Shortlist: ${folderName}`);
  lines.push('');
  if (criteria.trim()) {
    lines.push(`Criteria: ${criteria.trim()}`);
    lines.push('');
  }
  lines.push(result.summary);
  lines.push('');

  if (result.subjects.length > 0) {
    lines.push('## Key Subjects');
    lines.push('');
    for (const s of result.subjects) {
      lines.push(`- **${s.title}** (${s.priority} priority) — ${s.summary}`);
    }
    lines.push('');
  }

  if (result.shortlistedItems.length > 0) {
    lines.push('## Shortlisted Items');
    lines.push('');
    result.shortlistedItems.forEach((item, idx) => {
      lines.push(
        `${idx + 1}. **${item.name}** — ${item.subject} · ${item.priority} priority · ${item.relevanceScore}/100`,
      );
      lines.push(`   ${item.reason}`);
    });
    lines.push('');
  }

  if (result.suggestedTags.length > 0) {
    lines.push(`Suggested tags: ${result.suggestedTags.map((t) => `#${t}`).join(', ')}`);
  }

  return lines.join('\n').trim();
}

import type { AccentColor, FolderRecord, TagRecord, VaultItemRecord } from '../types';
import { auth } from './firebase';
import { buildFolderPathMap, getDescendantFolderIds } from './smartSearch';

export type AiSpeed = 'fast' | 'deep';

export type AiActionType =
  | 'create_folder'
  | 'create_tag'
  | 'tag_items'
  | 'move_items'
  | 'star_items'
  | 'create_note'
  | 'run_search';

export interface AiActionStep {
  id: string;
  type: AiActionType;
  label: string;
  reason: string;
  targetName: string;
  parentFolderId: string;
  color: AccentColor;
  itemIds: string[];
  noteContent: string;
}

export interface AiActionPlan {
  summary: string;
  actions: AiActionStep[];
}

export interface AiItemAnalysis {
  description: string;
  suggestedTags: string[];
  keyTakeaways: string[];
}

export interface AiChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

async function getBearerHeader(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use Folio AI.');
  }
  const token = await user.getIdToken();
  return `Bearer ${token}`;
}

function getAdaptiveSnippetLen(count: number): number {
  if (count <= 30) return 1000;
  if (count <= 100) return 400;
  if (count <= 300) return 140;
  return 0;
}

export function buildCompactVaultContext(
  folders: FolderRecord[],
  items: VaultItemRecord[],
  tags: TagRecord[],
  options?: { folderId?: string; limitItems?: number },
) {
  const limitItems = options?.limitItems ?? 1000;
  const folderId = options?.folderId || '';
  const pathMap = buildFolderPathMap(folders);
  const nonTrashedFolders = folders.filter((f) => !f.trashed);
  const nonTrashedItems = items.filter((i) => !i.trashed);

  let scopedFolders = nonTrashedFolders;
  let scopedItems = nonTrashedItems;

  if (folderId) {
    const desc = getDescendantFolderIds(folderId, nonTrashedFolders);
    scopedFolders = nonTrashedFolders.filter((f) => desc.has(f.id));
    scopedItems = nonTrashedItems.filter((i) => i.folderId && desc.has(i.folderId));
  }

  const activeFolders = scopedFolders
    .slice(0, 250)
    .map((f) => ({
      id: f.id,
      name: f.name,
      path: pathMap.get(f.id) || f.name,
    }));

  const sliced = scopedItems.slice(0, limitItems);
  const snippetCap = getAdaptiveSnippetLen(sliced.length);
  const descCap = sliced.length > 300 ? 160 : 320;

  const activeItems = sliced.map((it) => ({
    id: it.id,
    name: it.name,
    kind: it.kind,
    category: it.category,
    folderId: it.folderId,
    folderPath: it.folderId ? pathMap.get(it.folderId) || 'Folder' : 'Vault root',
    tags: it.tags,
    description: it.description.slice(0, descCap),
    contentSnippet: snippetCap > 0 ? it.contentText.slice(0, snippetCap) : '',
    starred: it.starred,
    sizeBytes: it.sizeBytes,
  }));

  const tagNames = tags.map((t) => t.name).slice(0, 100);

  return {
    folders: activeFolders,
    items: activeItems,
    tags: tagNames,
    totalScopedCount: scopedItems.length,
  };
}

export async function streamAiAnswer(params: {
  prompt: string;
  scopeName: string;
  folderId?: string;
  speed: AiSpeed;
  folders: FolderRecord[];
  items: VaultItemRecord[];
  tags: TagRecord[];
  history: AiChatTurn[];
  signal?: AbortSignal;
  onDelta: (chunk: string) => void;
}): Promise<string> {
  const authHeader = await getBearerHeader();
  const ctx = buildCompactVaultContext(params.folders, params.items, params.tags, {
    folderId: params.folderId,
    limitItems: 1000,
  });

  const response = await fetch('/api/ai/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    signal: params.signal,
    body: JSON.stringify({
      prompt: params.prompt,
      scopeName: params.scopeName,
      speed: params.speed,
      folders: ctx.folders,
      items: ctx.items,
      tags: ctx.tags,
      history: params.history.slice(-6),
    }),
  });

  if (!response.ok || !response.body) {
    let message = 'AI request failed. Please try again.';
    try {
      const errData = (await response.json()) as { error?: string };
      if (errData.error) message = errData.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n\n');
    buffer = lines.pop() || '';

    for (const block of lines) {
      const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
      if (!dataLine) continue;
      try {
        const parsed = JSON.parse(dataLine.slice(6)) as {
          type?: string;
          text?: string;
          error?: string;
        };
        if (parsed.type === 'delta' && parsed.text) {
          fullText += parsed.text;
          params.onDelta(parsed.text);
        } else if (parsed.type === 'error' && parsed.error) {
          throw new Error(parsed.error);
        }
      } catch (e) {
        if (e instanceof Error && e.message !== 'Unexpected end of JSON input') {
          if (e.message.includes('Stream interrupted')) throw e;
        }
      }
    }
  }

  return fullText;
}

export async function requestAiActionPlan(params: {
  goal: string;
  scopeName: string;
  activeFolderId: string;
  folderId?: string;
  speed: AiSpeed;
  folders: FolderRecord[];
  items: VaultItemRecord[];
  tags: TagRecord[];
}): Promise<AiActionPlan> {
  const authHeader = await getBearerHeader();
  const ctx = buildCompactVaultContext(params.folders, params.items, params.tags, {
    folderId: params.folderId,
    limitItems: 1000,
  });

  const response = await fetch('/api/ai/plan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify({
      goal: params.goal,
      scopeName: params.scopeName,
      activeFolderId: params.activeFolderId,
      speed: params.speed,
      folders: ctx.folders,
      items: ctx.items,
      tags: ctx.tags,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Could not create action plan.');
  }

  return data as unknown as AiActionPlan;
}

export async function requestItemAnalysis(params: {
  item: VaultItemRecord;
  folderPath: string;
  existingTags: TagRecord[];
}): Promise<AiItemAnalysis> {
  const authHeader = await getBearerHeader();
  const response = await fetch('/api/ai/analyze-item', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify({
      name: params.item.name,
      kind: params.item.kind,
      category: params.item.category,
      folderPath: params.folderPath,
      url: params.item.url,
      description: params.item.description,
      contentText: params.item.contentText,
      existingTags: params.existingTags.map((t) => t.name),
      currentTags: params.item.tags,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Item analysis failed.');
  }

  return data as unknown as AiItemAnalysis;
}

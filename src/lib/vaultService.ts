import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type FieldValue,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  LIMITS,
  type AccentColor,
  type FolderRecord,
  type ItemCategory,
  type ItemKind,
  type TagRecord,
  type ThemePreference,
  type VaultItemRecord,
} from '../types';
import { deleteLocalBlob, requestPersistentStorage, saveLocalBlob } from './blobStore';
import {
  clampUtf8Bytes,
  detectCategory,
  extractSearchableText,
  generateSafeId,
  getExtension,
  normalizeUrl,
  slugifyTag,
  type CollectedUploadFile,
} from './fileUtils';
import { db, handleFirestoreError, OperationType } from './firebase';

function clampStr(val: string, maxBytes: number): string {
  return clampUtf8Bytes((val || '').trim(), maxBytes);
}

function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const s = slugifyTag(raw);
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
      if (out.length >= LIMITS.TAGS_PER_ITEM_MAX) break;
    }
  }
  return out;
}

export async function ensureUserProfile(user: User): Promise<{
  seeded: boolean;
  theme: ThemePreference;
}> {
  const path = `users/${user.uid}`;
  const ref = doc(db, path);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const displayName = clampStr(
        user.displayName || user.email?.split('@')[0] || 'Folio User',
        LIMITS.DISPLAY_NAME_MAX,
      );
      const email = clampStr(user.email || 'user@example.com', LIMITS.EMAIL_MAX);
      const photoURL = clampStr(user.photoURL || '', LIMITS.PHOTO_URL_MAX);
      await setDoc(ref, {
        ownerId: user.uid,
        displayName,
        email,
        photoURL,
        seeded: false,
        theme: 'light',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { seeded: false, theme: 'light' };
    }
    const data = snap.data();
    return {
      seeded: Boolean(data.seeded),
      theme: (data.theme as ThemePreference) || 'light',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserTheme(uid: string, theme: ThemePreference): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, path), {
      theme,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createFolder(
  uid: string,
  input: { name: string; parentId?: string; color?: AccentColor; description?: string },
): Promise<string> {
  const id = generateSafeId('fld');
  const path = `users/${uid}/folders/${id}`;
  const name = clampStr(input.name, LIMITS.FOLDER_NAME_MAX) || 'Untitled Folder';
  const parentId = input.parentId || '';
  const color: AccentColor = input.color || 'slate';
  const description = clampStr(input.description || '', LIMITS.FOLDER_DESC_MAX);

  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name,
      parentId,
      color,
      description,
      starred: false,
      trashed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateFolderDetails(
  uid: string,
  folderId: string,
  updates: { name: string; color: AccentColor; description: string },
): Promise<void> {
  const path = `users/${uid}/folders/${folderId}`;
  try {
    await updateDoc(doc(db, path), {
      name: clampStr(updates.name, LIMITS.FOLDER_NAME_MAX) || 'Untitled Folder',
      color: updates.color,
      description: clampStr(updates.description, LIMITS.FOLDER_DESC_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function moveFolder(
  uid: string,
  folderId: string,
  parentId: string,
): Promise<void> {
  const path = `users/${uid}/folders/${folderId}`;
  try {
    await updateDoc(doc(db, path), {
      parentId: parentId || '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleFolderStar(
  uid: string,
  folderId: string,
  starred: boolean,
): Promise<void> {
  const path = `users/${uid}/folders/${folderId}`;
  try {
    await updateDoc(doc(db, path), {
      starred,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setFolderTrashed(
  uid: string,
  folderId: string,
  trashed: boolean,
  descendantFolderIds: string[],
  descendantItemIds: string[],
): Promise<void> {
  const path = `users/${uid}/folders`;
  try {
    const ops: Array<{ type: 'folder' | 'item'; id: string }> = [
      { type: 'folder', id: folderId },
      ...descendantFolderIds.filter((id) => id !== folderId).map((id) => ({ type: 'folder' as const, id })),
      ...descendantItemIds.map((id) => ({ type: 'item' as const, id })),
    ];

    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + 400)) {
        const ref = doc(db, op.type === 'folder' ? `users/${uid}/folders/${op.id}` : `users/${uid}/items/${op.id}`);
        batch.update(ref, { trashed, updatedAt: serverTimestamp() });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function permanentlyDeleteFolderTree(
  uid: string,
  folderIds: string[],
  itemsToDelete: VaultItemRecord[],
): Promise<void> {
  const path = `users/${uid}/folders`;
  try {
    for (const item of itemsToDelete) {
      if (item.localBlobId) {
        await deleteLocalBlob(item.localBlobId).catch(() => undefined);
      }
    }
    const allRefs = [
      ...itemsToDelete.map((it) => doc(db, `users/${uid}/items/${it.id}`)),
      ...folderIds.map((fid) => doc(db, `users/${uid}/folders/${fid}`)),
    ];
    for (let i = 0; i < allRefs.length; i += 400) {
      const batch = writeBatch(db);
      for (const ref of allRefs.slice(i, i + 400)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createTag(
  uid: string,
  input: { name: string; color?: AccentColor; description?: string },
  existingTags: TagRecord[],
): Promise<TagRecord | null> {
  const name = clampStr(input.name, LIMITS.TAG_NAME_MAX);
  const slug = slugifyTag(name);
  if (!name || !slug) return null;

  const existing = existingTags.find((t) => t.slug === slug);
  if (existing) return existing;

  const id = generateSafeId('tag');
  const path = `users/${uid}/tags/${id}`;
  const color: AccentColor = input.color || 'cobalt';
  const description = clampStr(input.description || '', LIMITS.TAG_DESC_MAX);

  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name,
      slug,
      color,
      description,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      ownerId: uid,
      name,
      slug,
      color,
      description,
      createdAt: null,
      updatedAt: null,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTag(
  uid: string,
  tagId: string,
  updates: { name: string; color: AccentColor; description: string },
): Promise<void> {
  const path = `users/${uid}/tags/${tagId}`;
  try {
    await updateDoc(doc(db, path), {
      name: clampStr(updates.name, LIMITS.TAG_NAME_MAX) || 'Tag',
      color: updates.color,
      description: clampStr(updates.description, LIMITS.TAG_DESC_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTagAndDetach(
  uid: string,
  tag: TagRecord,
  allItems: VaultItemRecord[],
): Promise<void> {
  const path = `users/${uid}/tags/${tag.id}`;
  try {
    const affected = allItems.filter((it) => it.tags.includes(tag.slug));
    for (let i = 0; i < affected.length; i += 400) {
      const batch = writeBatch(db);
      for (const it of affected.slice(i, i + 400)) {
        batch.update(doc(db, `users/${uid}/items/${it.id}`), {
          tags: it.tags.filter((s) => s !== tag.slug),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createNoteItem(
  uid: string,
  input: {
    name: string;
    contentText: string;
    description?: string;
    folderId?: string;
    tags?: string[];
  },
): Promise<string> {
  const id = generateSafeId('itm');
  const path = `users/${uid}/items/${id}`;
  const contentText = (input.contentText || '').slice(0, LIMITS.CONTENT_TEXT_MAX);
  const sizeBytes = new Blob([contentText]).size;

  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name: clampStr(input.name, LIMITS.ITEM_NAME_MAX) || 'Untitled Note',
      kind: 'note' as ItemKind,
      category: 'note' as ItemCategory,
      mimeType: 'text/markdown',
      extension: 'md',
      sizeBytes,
      folderId: input.folderId || '',
      tags: cleanTags(input.tags || []),
      description: clampStr(input.description || '', LIMITS.ITEM_DESC_MAX),
      contentText,
      url: '',
      localBlobId: '',
      hasLocalBlob: false,
      starred: false,
      trashed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createLinkItem(
  uid: string,
  input: {
    name: string;
    url: string;
    description?: string;
    folderId?: string;
    tags?: string[];
  },
): Promise<string> {
  const id = generateSafeId('itm');
  const path = `users/${uid}/items/${id}`;
  const normalizedUrl = clampStr(normalizeUrl(input.url), LIMITS.URL_MAX);

  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      name: clampStr(input.name, LIMITS.ITEM_NAME_MAX) || normalizedUrl,
      kind: 'link' as ItemKind,
      category: 'link' as ItemCategory,
      mimeType: 'text/uri-list',
      extension: 'url',
      sizeBytes: normalizedUrl.length,
      folderId: input.folderId || '',
      tags: cleanTags(input.tags || []),
      description: clampStr(input.description || '', LIMITS.ITEM_DESC_MAX),
      contentText: '',
      url: normalizedUrl,
      localBlobId: '',
      hasLocalBlob: false,
      starred: false,
      trashed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface UploadProgressInfo {
  done: number;
  total: number;
  uploadedBytes: number;
  totalBytes: number;
  currentName: string;
}

export interface UploadResultSummary {
  createdFolders: number;
  createdItems: number;
  failedCount: number;
  metadataOnlyCount: number;
  totalBytes: number;
  cancelled: boolean;
}

export async function uploadCollectedFiles(
  uid: string,
  files: CollectedUploadFile[],
  emptyFolders: string[][],
  existingFolders: FolderRecord[],
  targetRootFolderId: string,
  initialTags: string[],
  onProgress?: (info: UploadProgressInfo) => void,
  signal?: AbortSignal,
): Promise<UploadResultSummary> {
  const sanitizedTags = cleanTags(initialTags);
  const totalBytes = files.reduce((sum, f) => sum + (f.file.size || 0), 0);

  // Ask the browser for persistent storage quota so 200 MB+ folders aren't evicted
  await requestPersistentStorage().catch(() => false);

  // Key: `${parentId}::${name.toLowerCase()}` -> folderId
  const folderKeyToId = new Map<string, string>();
  for (const f of existingFolders) {
    if (!f.trashed) {
      folderKeyToId.set(`${f.parentId}::${f.name.toLowerCase()}`, f.id);
    }
  }

  // Gather every unique relative folder path and sort by depth so parents exist before children
  const uniquePaths = new Map<string, string[]>();
  const registerPath = (parts: string[]) => {
    for (let d = 1; d <= parts.length; d += 1) {
      const slice = parts.slice(0, d);
      const key = slice.map((p) => p.toLowerCase()).join('/');
      if (!uniquePaths.has(key)) uniquePaths.set(key, slice);
    }
  };
  for (const item of files) registerPath(item.folderPath);
  for (const ef of emptyFolders) registerPath(ef);

  const sortedPaths = Array.from(uniquePaths.values()).sort((a, b) => a.length - b.length);
  const pathToFolderId = new Map<string, string>();
  let createdFolders = 0;

  const maxDepth = sortedPaths.reduce((m, p) => Math.max(m, p.length), 0);
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    if (signal?.aborted) break;
    const levelPaths = sortedPaths.filter((p) => p.length === depth);
    const toCreate: Array<{ id: string; name: string; parentId: string }> = [];

    for (const segments of levelPaths) {
      const fullKey = segments.map((s) => s.toLowerCase()).join('/');
      const parentKey = segments.slice(0, -1).map((s) => s.toLowerCase()).join('/');
      const parentId = depth === 1 ? targetRootFolderId : pathToFolderId.get(parentKey) || targetRootFolderId;
      const folderName = clampStr(segments[segments.length - 1], LIMITS.FOLDER_NAME_MAX) || 'Folder';
      const lookup = `${parentId}::${folderName.toLowerCase()}`;

      const existingId = folderKeyToId.get(lookup);
      if (existingId) {
        pathToFolderId.set(fullKey, existingId);
      } else {
        const newId = generateSafeId('fld');
        folderKeyToId.set(lookup, newId);
        pathToFolderId.set(fullKey, newId);
        toCreate.push({ id: newId, name: folderName, parentId });
      }
    }

    for (let i = 0; i < toCreate.length; i += 200) {
      if (signal?.aborted) break;
      const chunk = toCreate.slice(i, i + 200);
      const batch = writeBatch(db);
      for (const f of chunk) {
        batch.set(doc(db, `users/${uid}/folders/${f.id}`), {
          ownerId: uid,
          name: f.name,
          parentId: f.parentId,
          color: 'cobalt',
          description: '',
          starred: false,
          trashed: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
        createdFolders += chunk.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${uid}/folders`);
      }
    }
  }

  // Upload local binary blobs sequentially (keeps memory low on 200 MB+ folders)
  // and flush Firestore metadata in fast batches of 25 docs.
  const total = files.length;
  const textBudgetPerFile = total > 80 ? 12000 : total > 25 ? 24000 : 45000;
  let createdItems = 0;
  let failedCount = 0;
  let metadataOnlyCount = 0;
  let uploadedBytes = 0;
  let cancelled = false;

  const BATCH_SIZE = 25;
  let pendingDocs: Array<{
    itemId: string;
    blobId: string;
    hasLocalBlob: boolean;
    fileBytes: number;
    payload: Record<string, unknown>;
  }> = [];

  const flushBatch = async () => {
    if (pendingDocs.length === 0) return;
    const toCommit = pendingDocs;
    pendingDocs = [];
    try {
      const batch = writeBatch(db);
      for (const d of toCommit) {
        batch.set(doc(db, `users/${uid}/items/${d.itemId}`), d.payload);
      }
      await batch.commit();
      createdItems += toCommit.length;
    } catch {
      // Fallback per-document so one bad entry never blocks the rest of the folder
      for (const d of toCommit) {
        try {
          await setDoc(doc(db, `users/${uid}/items/${d.itemId}`), d.payload);
          createdItems += 1;
        } catch {
          failedCount += 1;
          if (d.hasLocalBlob) {
            await deleteLocalBlob(d.blobId).catch(() => undefined);
          }
        }
      }
    }
  };

  for (let i = 0; i < files.length; i += 1) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    const entry = files[i];
    const file = entry.file;
    onProgress?.({
      done: i,
      total,
      uploadedBytes,
      totalBytes,
      currentName: file.name,
    });

    const itemId = generateSafeId('itm');
    const blobId = generateSafeId('blb');
    const relKey = entry.folderPath.map((s) => s.toLowerCase()).join('/');
    const folderId =
      entry.folderPath.length > 0
        ? pathToFolderId.get(relKey) || targetRootFolderId
        : targetRootFolderId;

    const safeName = clampStr(file.name, LIMITS.ITEM_NAME_MAX) || 'Untitled file';
    const category = detectCategory(file.type, safeName);
    const extension = clampStr(getExtension(safeName), LIMITS.EXT_MAX);
    const safeMime = clampStr(file.type || 'application/octet-stream', LIMITS.MIME_MAX);
    const contentText = await extractSearchableText(file, textBudgetPerFile);

    let hasLocalBlob = false;
    try {
      await saveLocalBlob(blobId, file, safeName);
      hasLocalBlob = true;
    } catch (blobErr) {
      metadataOnlyCount += 1;
      console.warn('Could not store local blob in IndexedDB:', safeName, blobErr);
    }

    pendingDocs.push({
      itemId,
      blobId,
      hasLocalBlob,
      fileBytes: file.size || 0,
      payload: {
        ownerId: uid,
        name: safeName,
        kind: 'file' as ItemKind,
        category,
        mimeType: safeMime,
        extension,
        sizeBytes: Math.min(Math.max(0, file.size || 0), LIMITS.SIZE_MAX_BYTES),
        folderId,
        tags: sanitizedTags,
        description: '',
        contentText,
        url: '',
        localBlobId: hasLocalBlob ? blobId : '',
        hasLocalBlob,
        starred: false,
        trashed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });

    uploadedBytes += file.size || 0;

    if (pendingDocs.length >= BATCH_SIZE) {
      await flushBatch();
    }
  }

  await flushBatch();

  onProgress?.({
    done: cancelled ? createdItems : total,
    total,
    uploadedBytes,
    totalBytes,
    currentName: cancelled ? 'Cancelled' : 'Done',
  });

  return {
    createdFolders,
    createdItems,
    failedCount,
    metadataOnlyCount,
    totalBytes: uploadedBytes,
    cancelled,
  };
}

export async function reattachLocalFile(
  uid: string,
  item: VaultItemRecord,
  file: File,
): Promise<void> {
  const blobId = item.localBlobId || generateSafeId('blb');
  await saveLocalBlob(blobId, file, file.name);
  const contentText = await extractSearchableText(file, 45000, file.name, file.type);

  const path = `users/${uid}/items/${item.id}`;
  try {
    const updates: Record<string, string | number | boolean | FieldValue> = {
      localBlobId: blobId,
      hasLocalBlob: true,
      sizeBytes: Math.min(file.size, LIMITS.SIZE_MAX_BYTES),
      mimeType: clampStr(file.type || 'application/octet-stream', LIMITS.MIME_MAX),
      extension: getExtension(file.name),
      category: detectCategory(file.type, file.name),
      updatedAt: serverTimestamp(),
    };
    if (contentText) {
      updates.contentText = contentText;
    }
    await updateDoc(doc(db, path), updates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function reindexItemText(
  uid: string,
  item: VaultItemRecord,
  blob: Blob,
): Promise<string> {
  const contentText = await extractSearchableText(blob, 45000, item.name, item.mimeType);
  if (!contentText) return '';
  const path = `users/${uid}/items/${item.id}`;
  try {
    await updateDoc(doc(db, path), {
      contentText,
      updatedAt: serverTimestamp(),
    });
    return contentText;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveOcrTextToItem(
  uid: string,
  itemId: string,
  rawText: string,
): Promise<string> {
  const clamped = clampUtf8Bytes(rawText.trim(), LIMITS.CONTENT_TEXT_MAX - 512);
  if (!clamped) return '';
  const path = `users/${uid}/items/${itemId}`;
  try {
    await updateDoc(doc(db, path), {
      contentText: clamped,
      updatedAt: serverTimestamp(),
    });
    return clamped;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateItemDetails(
  uid: string,
  item: VaultItemRecord,
  updates: {
    name?: string;
    description?: string;
    tags?: string[];
    contentText?: string;
    url?: string;
  },
): Promise<void> {
  const path = `users/${uid}/items/${item.id}`;
  const payload: Record<string, string | string[] | number | FieldValue> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.name !== undefined) {
    payload.name = clampStr(updates.name, LIMITS.ITEM_NAME_MAX) || item.name;
  }
  if (updates.description !== undefined) {
    payload.description = clampStr(updates.description, LIMITS.ITEM_DESC_MAX);
  }
  if (updates.tags !== undefined) {
    payload.tags = cleanTags(updates.tags);
  }
  if (updates.contentText !== undefined) {
    const text = updates.contentText.slice(0, LIMITS.CONTENT_TEXT_MAX);
    payload.contentText = text;
    if (item.kind === 'note') {
      payload.sizeBytes = new Blob([text]).size;
    }
  }
  if (updates.url !== undefined) {
    payload.url = clampStr(normalizeUrl(updates.url), LIMITS.URL_MAX);
  }

  try {
    await updateDoc(doc(db, path), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateItemTagsOnly(
  uid: string,
  itemId: string,
  tags: string[],
): Promise<void> {
  const path = `users/${uid}/items/${itemId}`;
  try {
    await updateDoc(doc(db, path), {
      tags: cleanTags(tags),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function moveItemToFolder(
  uid: string,
  itemId: string,
  folderId: string,
): Promise<void> {
  const path = `users/${uid}/items/${itemId}`;
  try {
    await updateDoc(doc(db, path), {
      folderId: folderId || '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleItemStar(
  uid: string,
  itemId: string,
  starred: boolean,
): Promise<void> {
  const path = `users/${uid}/items/${itemId}`;
  try {
    await updateDoc(doc(db, path), {
      starred,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function setItemsTrashed(
  uid: string,
  itemIds: string[],
  trashed: boolean,
): Promise<void> {
  const path = `users/${uid}/items`;
  try {
    for (let i = 0; i < itemIds.length; i += 400) {
      const batch = writeBatch(db);
      for (const id of itemIds.slice(i, i + 400)) {
        batch.update(doc(db, `users/${uid}/items/${id}`), {
          trashed,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function bulkMoveItems(
  uid: string,
  itemIds: string[],
  folderId: string,
): Promise<void> {
  const path = `users/${uid}/items`;
  try {
    for (let i = 0; i < itemIds.length; i += 400) {
      const batch = writeBatch(db);
      for (const id of itemIds.slice(i, i + 400)) {
        batch.update(doc(db, `users/${uid}/items/${id}`), {
          folderId: folderId || '',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function bulkAddTagToItems(
  uid: string,
  items: VaultItemRecord[],
  slug: string,
): Promise<void> {
  const path = `users/${uid}/items`;
  try {
    for (let i = 0; i < items.length; i += 400) {
      const batch = writeBatch(db);
      for (const item of items.slice(i, i + 400)) {
        const nextTags = cleanTags([...item.tags, slug]);
        batch.update(doc(db, `users/${uid}/items/${item.id}`), {
          tags: nextTags,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function permanentlyDeleteItems(
  uid: string,
  items: VaultItemRecord[],
): Promise<void> {
  const path = `users/${uid}/items`;
  try {
    for (const item of items) {
      if (item.localBlobId) {
        await deleteLocalBlob(item.localBlobId).catch(() => undefined);
      }
    }
    for (let i = 0; i < items.length; i += 400) {
      const batch = writeBatch(db);
      for (const item of items.slice(i, i + 400)) {
        batch.delete(doc(db, `users/${uid}/items/${item.id}`));
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Explicit user-triggered sample workspace loader (strictly <= 10 docs total: 2 folders, 3 tags, 5 items).
 */
export async function loadSampleWorkspace(uid: string): Promise<void> {
  const fldWork = generateSafeId('fld');
  const fldFinance = generateSafeId('fld');

  const tagActive = generateSafeId('tag');
  const tagFinance = generateSafeId('tag');
  const tagReference = generateSafeId('tag');

  // Batch 1: Folders + Tags + Profile seeded flag (6 ops)
  const batch1 = writeBatch(db);
  batch1.set(doc(db, `users/${uid}/folders/${fldWork}`), {
    ownerId: uid,
    name: 'Product Specs',
    parentId: '',
    color: 'cobalt',
    description: 'Roadmaps, technical briefs, and design notes.',
    starred: true,
    trashed: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch1.set(doc(db, `users/${uid}/folders/${fldFinance}`), {
    ownerId: uid,
    name: 'Finance & Legal',
    parentId: '',
    color: 'emerald',
    description: 'Tax records, contracts, and recurring receipts.',
    starred: false,
    trashed: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const sampleTags: Array<{ id: string; name: string; slug: string; color: AccentColor; description: string }> = [
    { id: tagActive, name: 'Active', slug: 'active', color: 'cobalt', description: 'In-progress documents you check often.' },
    { id: tagFinance, name: 'Finance', slug: 'finance', color: 'emerald', description: 'Invoices, taxes, and budgets.' },
    { id: tagReference, name: 'Reference', slug: 'reference', color: 'amber', description: 'Guides, links, and checklists.' },
  ];
  for (const t of sampleTags) {
    batch1.set(doc(db, `users/${uid}/tags/${t.id}`), {
      ownerId: uid,
      name: t.name,
      slug: t.slug,
      color: t.color,
      description: t.description,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch1.update(doc(db, `users/${uid}`), {
    seeded: true,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch1.commit();

    // Batch 2: 5 sample items (created after folders so exists() check passes)
    const batch2 = writeBatch(db);
    const items = [
      {
        id: generateSafeId('itm'),
        name: 'Q4 Launch Brief.md',
        kind: 'note' as ItemKind,
        category: 'note' as ItemCategory,
        mimeType: 'text/markdown',
        extension: 'md',
        folderId: fldWork,
        tags: ['active'],
        description: 'Key milestones, launch checklist, and stakeholder sign-offs.',
        contentText:
          '# Q4 Launch Brief\n\nObjective: Ship unified tagging and fast operator search across folders.\n\n## Milestones\n- Alpha freeze: October 12\n- Security & permissions review: October 19\n- Public rollout: October 28\n\n## Open Questions\n- Confirm archive export naming format.\n- Verify keyboard shortcut conflicts on Windows browsers.',
        url: '',
        starred: true,
      },
      {
        id: generateSafeId('itm'),
        name: 'Annual Tax Checklist.md',
        kind: 'note' as ItemKind,
        category: 'note' as ItemCategory,
        mimeType: 'text/markdown',
        extension: 'md',
        folderId: fldFinance,
        tags: ['finance', 'active'],
        description: 'Required statements, invoices, and deduction notes before filing.',
        contentText:
          '# Annual Tax Checklist\n\n- Quarterly estimated payment receipts\n- Home office internet and equipment invoices\n- Cloud hosting and domain renewal statements\n- Health insurance summary (Form 1095)\n- Contractor 1099 forms',
        url: '',
        starred: false,
      },
      {
        id: generateSafeId('itm'),
        name: 'Quarterly Expense Tracker.csv',
        kind: 'file' as ItemKind,
        category: 'spreadsheet' as ItemCategory,
        mimeType: 'text/csv',
        extension: 'csv',
        folderId: fldFinance,
        tags: ['finance'],
        description: 'Exported expense breakdown indexed for instant search.',
        contentText:
          'Date,Vendor,Category,Amount,Status\n2026-10-03,Northstar Cloud,Infrastructure,142.00,Paid\n2026-10-08,Studio Paper Co,Office Supplies,38.50,Paid\n2026-10-15,Linearity Software,Subscriptions,24.00,Paid\n2026-10-22,City Transit Pass,Travel,89.00,Pending',
        url: '',
        starred: false,
      },
      {
        id: generateSafeId('itm'),
        name: 'Smart Search Syntax Guide',
        kind: 'note' as ItemKind,
        category: 'note' as ItemCategory,
        mimeType: 'text/markdown',
        extension: 'md',
        folderId: '',
        tags: ['reference'],
        description: 'Quick cheatsheet for filtering your vault from the search bar.',
        contentText:
          '# Smart Search Operators\n\nCombine plain keywords with structured operators in the top search bar (press / or Cmd+K):\n\n- `tag:finance` — match items with the finance tag\n- `type:pdf` or `type:note` — filter by file format or item type\n- `in:specs` — search inside matching folders and subfolders\n- `is:starred` — show only starred documents\n- `is:untagged` — find items waiting to be organized\n- `size:>1mb` — find larger stored files\n- `after:month` — modified within the last 30 days',
        url: '',
        starred: true,
      },
      {
        id: generateSafeId('itm'),
        name: 'MDN Web File System Reference',
        kind: 'link' as ItemKind,
        category: 'link' as ItemCategory,
        mimeType: 'text/uri-list',
        extension: 'url',
        folderId: fldWork,
        tags: ['reference'],
        description: 'Browser documentation for drag-and-drop directory uploads.',
        contentText: '',
        url: 'https://developer.mozilla.org/en-US/docs/Web/API/File_API',
        starred: false,
      },
    ];

    for (const it of items) {
      batch2.set(doc(db, `users/${uid}/items/${it.id}`), {
        ownerId: uid,
        name: it.name,
        kind: it.kind,
        category: it.category,
        mimeType: it.mimeType,
        extension: it.extension,
        sizeBytes: new Blob([it.contentText || it.url]).size,
        folderId: it.folderId,
        tags: it.tags,
        description: it.description,
        contentText: it.contentText,
        url: it.url,
        localBlobId: '',
        hasLocalBlob: false,
        starred: it.starred,
        trashed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch2.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }
}

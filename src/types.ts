import type { Timestamp } from 'firebase/firestore';

export type AccentColor =
  | 'slate'
  | 'cobalt'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'teal'
  | 'violet';

export type ThemePreference = 'light' | 'dark' | 'system';

export type ItemKind = 'file' | 'note' | 'link';

export type ItemCategory =
  | 'document'
  | 'pdf'
  | 'image'
  | 'spreadsheet'
  | 'presentation'
  | 'code'
  | 'audio'
  | 'video'
  | 'archive'
  | 'note'
  | 'link'
  | 'other';

export interface UserProfile {
  ownerId: string;
  displayName: string;
  email: string;
  photoURL: string;
  seeded: boolean;
  theme: ThemePreference;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface FolderRecord {
  id: string;
  ownerId: string;
  name: string;
  parentId: string;
  color: AccentColor;
  description: string;
  starred: boolean;
  trashed: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TagRecord {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  color: AccentColor;
  description: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface VaultItemRecord {
  id: string;
  ownerId: string;
  name: string;
  kind: ItemKind;
  category: ItemCategory;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  folderId: string;
  tags: string[];
  description: string;
  contentText: string;
  url: string;
  localBlobId: string;
  hasLocalBlob: boolean;
  starred: boolean;
  trashed: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type ActiveScope =
  | { type: 'all' }
  | { type: 'recent' }
  | { type: 'starred' }
  | { type: 'untagged' }
  | { type: 'trash' }
  | { type: 'folder'; folderId: string }
  | { type: 'tag'; slug: string }
  | { type: 'category'; category: ItemCategory };

export type ViewMode = 'list' | 'grid';
export type SortField = 'updatedAt' | 'name' | 'sizeBytes' | 'category';
export type SortDirection = 'asc' | 'desc';

// Blueprint-synced validation constants (mirror firebase-blueprint.json & firestore.rules)
export const LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 120,
  EMAIL_MAX: 254,
  PHOTO_URL_MAX: 500,
  FOLDER_NAME_MAX: 140,
  FOLDER_DESC_MAX: 500,
  TAG_NAME_MAX: 40,
  TAG_SLUG_MAX: 40,
  TAG_SLUG_PATTERN: /^[a-z0-9-]+$/,
  TAG_DESC_MAX: 200,
  ITEM_NAME_MAX: 240,
  MIME_MAX: 160,
  EXT_MAX: 24,
  SIZE_MAX_BYTES: 10737418240, // 10 GB
  TAGS_PER_ITEM_MAX: 10,
  ITEM_DESC_MAX: 1000,
  CONTENT_TEXT_MAX: 60000,
  URL_MAX: 1000,
} as const;

export const ACCENT_COLORS: {
  key: AccentColor;
  label: string;
  dot: string;
  text: string;
  subtleBg: string;
}[] = [
  {
    key: 'slate',
    label: 'Slate',
    dot: 'bg-slate-500',
    text: 'text-slate-700 dark:text-slate-300',
    subtleBg: 'bg-slate-100 dark:bg-slate-800',
  },
  {
    key: 'cobalt',
    label: 'Cobalt',
    dot: 'bg-blue-600',
    text: 'text-blue-700 dark:text-blue-300',
    subtleBg: 'bg-blue-50 dark:bg-blue-950/60',
  },
  {
    key: 'emerald',
    label: 'Emerald',
    dot: 'bg-emerald-600',
    text: 'text-emerald-700 dark:text-emerald-300',
    subtleBg: 'bg-emerald-50 dark:bg-emerald-950/60',
  },
  {
    key: 'amber',
    label: 'Amber',
    dot: 'bg-amber-600',
    text: 'text-amber-700 dark:text-amber-300',
    subtleBg: 'bg-amber-50 dark:bg-amber-950/60',
  },
  {
    key: 'rose',
    label: 'Rose',
    dot: 'bg-rose-600',
    text: 'text-rose-700 dark:text-rose-300',
    subtleBg: 'bg-rose-50 dark:bg-rose-950/60',
  },
  {
    key: 'teal',
    label: 'Teal',
    dot: 'bg-teal-600',
    text: 'text-teal-700 dark:text-teal-300',
    subtleBg: 'bg-teal-50 dark:bg-teal-950/60',
  },
  {
    key: 'violet',
    label: 'Violet',
    dot: 'bg-violet-600',
    text: 'text-violet-700 dark:text-violet-300',
    subtleBg: 'bg-violet-50 dark:bg-violet-950/60',
  },
];

export const COLOR_MAP = Object.fromEntries(
  ACCENT_COLORS.map((c) => [c.key, c]),
) as Record<AccentColor, (typeof ACCENT_COLORS)[number]>;

export const CATEGORY_LABELS: Record<ItemCategory, string> = {
  document: 'Document',
  pdf: 'PDF',
  image: 'Image',
  spreadsheet: 'Spreadsheet',
  presentation: 'Presentation',
  code: 'Code',
  audio: 'Audio',
  video: 'Video',
  archive: 'Archive',
  note: 'Note',
  link: 'Link',
  other: 'File',
};

import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Globe,
  Presentation,
  StickyNote,
} from 'lucide-react';
import type { ItemCategory } from '../types';

export function CategoryIcon({
  category,
  className = 'h-4 w-4',
}: {
  category: ItemCategory;
  className?: string;
}) {
  switch (category) {
    case 'pdf':
      return <FileText className={`${className} text-rose-600 dark:text-rose-400`} />;
    case 'document':
      return <FileText className={`${className} text-blue-600 dark:text-blue-400`} />;
    case 'image':
      return <FileImage className={`${className} text-teal-600 dark:text-teal-400`} />;
    case 'spreadsheet':
      return <FileSpreadsheet className={`${className} text-emerald-600 dark:text-emerald-400`} />;
    case 'presentation':
      return <Presentation className={`${className} text-amber-600 dark:text-amber-400`} />;
    case 'code':
      return <FileCode2 className={`${className} text-violet-600 dark:text-violet-400`} />;
    case 'audio':
      return <FileAudio className={`${className} text-sky-600 dark:text-sky-400`} />;
    case 'video':
      return <FileVideo className={`${className} text-indigo-600 dark:text-indigo-400`} />;
    case 'archive':
      return <FileArchive className={`${className} text-slate-600 dark:text-slate-400`} />;
    case 'note':
      return <StickyNote className={`${className} text-amber-600 dark:text-amber-400`} />;
    case 'link':
      return <Globe className={`${className} text-blue-600 dark:text-blue-400`} />;
    default:
      return <File className={`${className} text-slate-500 dark:text-slate-400`} />;
  }
}

export function BrandMark({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="2"
        y="4"
        width="24"
        height="20"
        rx="3"
        className="fill-[#1D4ED8] dark:fill-[#3B82F6]"
      />
      <path
        d="M2 8C2 5.79086 3.79086 4 6 4H11.5L14 7H22C24.2091 7 26 8.79086 26 11V11.5H2V8Z"
        className="fill-[#1E40AF] dark:fill-[#2563EB]"
      />
      <rect x="7" y="15" width="9" height="2" rx="1" fill="white" fillOpacity="0.92" />
      <rect x="7" y="19" width="14" height="2" rx="1" fill="white" fillOpacity="0.62" />
    </svg>
  );
}

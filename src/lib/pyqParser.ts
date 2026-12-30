import type { FolderRecord, VaultItemRecord } from '../types';
import { buildFolderPathMap, getDescendantFolderIds } from './smartSearch';

export type PyqPaperStatus = 'ready' | 'needs_ocr' | 'missing_local';
export type PyqYearWindow = '2' | '3' | '5' | 'all';

export interface DetectedPyqPaper {
  item: VaultItemRecord;
  folderPath: string;
  semester: string;
  subjectCode: string;
  subjectName: string;
  subjectKey: string;
  year: number | null;
  examSession: string;
  status: PyqPaperStatus;
}

export interface SubjectCodeBucket {
  code: string;
  count: number;
  readyCount: number;
  ocrCount: number;
}

export interface GroupedPyqSubject {
  subjectKey: string;
  subjectName: string;
  semesters: string[];
  codes: SubjectCodeBucket[];
  papers: DetectedPyqPaper[];
  count: number;
  readyCount: number;
  ocrCount: number;
  missingCount: number;
  minYear: number | null;
  maxYear: number | null;
}

const AKTU_CODE_REGEX =
  /\b(BCS|KCS|BAS|KAS|BOE|KOE|BNC|KNC|BEE|KEE|BEC|KEC|BME|KME|BCE|KCE|BIT|KIT|BVE|KVE|REC|RCS|RME|RCE|REE|RAS|BCH|KCH|BAI|KAI|BDS|KDS|BCO|KCO|BAM|BTH|BTX|BMN|BHM|KHM|BBA|MBA|MCA|BTE|KTE|BSE|KSE|BML|KML)[\s_-]?(\d{3}[A-Z]?)\b/i;

const AKTU_CODE_GLOBAL_REGEX =
  /\b(BCS|KCS|BAS|KAS|BOE|KOE|BNC|KNC|BEE|KEE|BEC|KEC|BME|KME|BCE|KCE|BIT|KIT|BVE|KVE|REC|RCS|RME|RCE|REE|RAS|BCH|KCH|BAI|KAI|BDS|KDS|BCO|KCO|BAM|BTH|BTX|BMN|BHM|KHM|BBA|MBA|MCA|BTE|KTE|BSE|KSE|BML|KML)[\s_-]?(\d{3}[A-Z]?)\b/gi;

const SEMESTER_NUM_REGEX =
  /(?:sem(?:ester)?[\s_-]*([1-8])|\b([1-8])(?:st|nd|rd|th)[\s_-]*sem(?:ester)?\b)/i;

const SEMESTER_ROMAN_REGEX = /\bsem(?:ester)?[\s_-]*(viii|vii|vi|iv|v|iii|ii|i)\b/i;

const ROMAN_TO_NUM: Record<string, string> = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
};

const YEAR_REGEX = /\b(201[4-9]|202[0-7])\b/g;

/**
 * Canonical AKTU B.Tech subject names mapped from normalized codes (without hyphen).
 * Handles old RCS, KCS/KAS/KEC/KEE/KME/KCE/KNC/KVE, and newer BCS/BAS/BEC/BEE/BME/BCE/BNC/BVE schemes
 * so 2+ different codes for the same subject automatically merge into one Subject Name.
 */
const CODE_TO_CANONICAL_SUBJECT: Record<string, string> = {
  // 1st Year (Sem 1 & Sem 2)
  BAS101: 'Engineering Physics',
  BAS201: 'Engineering Physics',
  KAS101: 'Engineering Physics',
  KAS201: 'Engineering Physics',
  KAS101T: 'Engineering Physics',
  KAS201T: 'Engineering Physics',
  RAS101: 'Engineering Physics',
  RAS201: 'Engineering Physics',

  BAS102: 'Engineering Chemistry',
  BAS202: 'Engineering Chemistry',
  KAS102: 'Engineering Chemistry',
  KAS202: 'Engineering Chemistry',
  KAS102T: 'Engineering Chemistry',
  KAS202T: 'Engineering Chemistry',
  RAS102: 'Engineering Chemistry',
  RAS202: 'Engineering Chemistry',

  BAS103: 'Engineering Mathematics I',
  KAS103: 'Engineering Mathematics I',
  KAS103T: 'Engineering Mathematics I',
  RAS103: 'Engineering Mathematics I',

  BAS203: 'Engineering Mathematics II',
  KAS203: 'Engineering Mathematics II',
  KAS203T: 'Engineering Mathematics II',
  RAS203: 'Engineering Mathematics II',

  BAS104: 'Environment and Ecology',
  BAS204: 'Environment and Ecology',
  BAS105: 'Soft Skills',
  BAS205: 'Soft Skills',
  KAS105: 'Soft Skills',
  KAS205: 'Soft Skills',
  KAS105T: 'Soft Skills',
  KAS205T: 'Soft Skills',

  BEE101: 'Fundamentals of Electrical Engineering',
  BEE201: 'Fundamentals of Electrical Engineering',
  KEE101: 'Fundamentals of Electrical Engineering',
  KEE201: 'Fundamentals of Electrical Engineering',
  KEE101T: 'Fundamentals of Electrical Engineering',
  KEE201T: 'Fundamentals of Electrical Engineering',
  REE101: 'Fundamentals of Electrical Engineering',
  REE201: 'Fundamentals of Electrical Engineering',

  BEC101: 'Fundamentals of Electronics Engineering',
  BEC201: 'Fundamentals of Electronics Engineering',
  KEC101: 'Fundamentals of Electronics Engineering',
  KEC201: 'Fundamentals of Electronics Engineering',
  KEC101T: 'Fundamentals of Electronics Engineering',
  KEC201T: 'Fundamentals of Electronics Engineering',
  REC101: 'Fundamentals of Electronics Engineering',
  REC201: 'Fundamentals of Electronics Engineering',

  BCS101: 'Programming for Problem Solving',
  BCS201: 'Programming for Problem Solving',
  KCS101: 'Programming for Problem Solving',
  KCS201: 'Programming for Problem Solving',
  KCS101T: 'Programming for Problem Solving',
  KCS201T: 'Programming for Problem Solving',
  RCS101: 'Programming for Problem Solving',
  RCS201: 'Programming for Problem Solving',

  BME101: 'Fundamentals of Mechanical Engineering',
  BME201: 'Fundamentals of Mechanical Engineering',
  KME101: 'Fundamentals of Mechanical Engineering',
  KME201: 'Fundamentals of Mechanical Engineering',
  KME101T: 'Fundamentals of Mechanical Engineering',
  KME201T: 'Fundamentals of Mechanical Engineering',

  // 2nd Year (Sem 3 & Sem 4) — CSE / IT / AI / DS core
  BCS301: 'Data Structures',
  KCS301: 'Data Structures',
  RCS301: 'Data Structures',
  RCS305: 'Data Structures',

  BCS302: 'Computer Organization and Architecture',
  KCS302: 'Computer Organization and Architecture',
  RCS302: 'Computer Organization and Architecture',

  BCS303: 'Discrete Structures and Theory of Logic',
  KCS303: 'Discrete Structures and Theory of Logic',
  RCS303: 'Discrete Structures and Theory of Logic',

  BAS301: 'Technical Communication',
  BAS401: 'Technical Communication',
  KAS301: 'Technical Communication',
  KAS401: 'Technical Communication',

  BAS303: 'Mathematics IV',
  BAS403: 'Mathematics IV',
  KAS302: 'Mathematics IV',
  KAS402: 'Mathematics IV',

  BVE301: 'Universal Human Values',
  BVE401: 'Universal Human Values',
  KVE301: 'Universal Human Values',
  KVE401: 'Universal Human Values',
  RVE301: 'Universal Human Values',
  RVE401: 'Universal Human Values',

  BNC301: 'Computer System Security',
  BNC401: 'Computer System Security',
  KNC301: 'Computer System Security',
  KNC401: 'Computer System Security',

  BNC302: 'Python Programming',
  BNC402: 'Python Programming',
  KNC302: 'Python Programming',
  KNC402: 'Python Programming',

  BOE310: 'Digital Electronics',
  BOE410: 'Digital Electronics',
  KOE039: 'Digital Electronics',
  KOE049: 'Digital Electronics',
  REC301: 'Digital Electronics',
  REC401: 'Digital Electronics',
  BCS301D: 'Digital Electronics',

  BOE312: 'Sensor and Instrumentation',
  BOE412: 'Sensor and Instrumentation',
  KOE034: 'Sensor and Instrumentation',
  KOE044: 'Sensor and Instrumentation',

  BCS401: 'Operating Systems',
  KCS401: 'Operating Systems',
  RCS401: 'Operating Systems',

  BCS402: 'Theory of Automata and Formal Languages',
  KCS402: 'Theory of Automata and Formal Languages',
  RCS402: 'Theory of Automata and Formal Languages',

  BCS403: 'Object Oriented Programming with Java',
  KCS403: 'Object Oriented Programming with Java',
  KCS403A: 'Object Oriented Programming with Java',
  RCS403: 'Object Oriented Programming with Java',
  KCS305: 'Object Oriented Programming',

  KCS404: 'Microprocessor',
  BCS404: 'Microprocessor',
  RCS404: 'Microprocessor',

  // 3rd Year (Sem 5 & Sem 6)
  BCS501: 'Database Management System',
  KCS501: 'Database Management System',
  RCS501: 'Database Management System',

  BCS502: 'Web Technology',
  KCS502: 'Web Technology',
  RCS502: 'Web Technology',
  KIT501: 'Web Technology',
  KCS602: 'Web Technology',

  BCS503: 'Design and Analysis of Algorithm',
  KCS503: 'Design and Analysis of Algorithm',
  RCS503: 'Design and Analysis of Algorithm',

  KCS052: 'Compiler Design',
  BCS052: 'Compiler Design',
  BCS602: 'Compiler Design',
  RCS602: 'Compiler Design',

  KCS055: 'Machine Learning Techniques',
  BCS055: 'Machine Learning Techniques',
  KAI501: 'Artificial Intelligence',
  BCS054: 'Artificial Intelligence',
  KCS054: 'Artificial Intelligence',

  BCS601: 'Software Engineering',
  KCS601: 'Software Engineering',
  RCS601: 'Software Engineering',

  BCS603: 'Computer Networks',
  KCS603: 'Computer Networks',
  RCS603: 'Computer Networks',

  // 4th Year (Sem 7 & Sem 8)
  BCS701: 'Artificial Intelligence',
  KCS701: 'Artificial Intelligence',
  BCS702: 'Cloud Computing',
  KCS702: 'Cloud Computing',
  KCS713: 'Cloud Computing',
  BCS703: 'Distributed Systems',
  KCS703: 'Distributed Systems',
  BCS071: 'Cryptography and Network Security',
  KCS071: 'Cryptography and Network Security',
  KCS074: 'Cryptography and Network Security',
};

/** Alias phrases / abbreviations mapped to a single canonical display name */
const SUBJECT_ALIAS_MAP: Array<{ match: RegExp; name: string }> = [
  { match: /\b(dsa|data\s*struct(?:ure)?s?(?:\s*and\s*algos?)?)\b/i, name: 'Data Structures' },
  { match: /\b(coa|comp(?:uter)?\s*org(?:anization)?(?:\s*(?:and|&)\s*arch(?:itecture)?)?)\b/i, name: 'Computer Organization and Architecture' },
  { match: /\b(dstl|discrete\s*struct(?:ure)?s?(?:\s*(?:and|&)\s*theory\s*of\s*logic)?)\b/i, name: 'Discrete Structures and Theory of Logic' },
  { match: /\b(dbms|database\s*management(?:\s*system)?s?)\b/i, name: 'Database Management System' },
  { match: /\b(os|operating\s*system(?:s)?)\b/i, name: 'Operating Systems' },
  { match: /\b(tafl|toc|theory\s*of\s*automata(?:\s*(?:and|&)\s*formal\s*languages)?)\b/i, name: 'Theory of Automata and Formal Languages' },
  { match: /\b(daa|design\s*(?:and|&)\s*analysis\s*of\s*algorithms?)\b/i, name: 'Design and Analysis of Algorithm' },
  { match: /\b(cn|computer\s*networks?)\b/i, name: 'Computer Networks' },
  { match: /\b(se|software\s*eng(?:ineering)?)\b/i, name: 'Software Engineering' },
  { match: /\b(wt|web\s*tech(?:nology|nologies)?)\b/i, name: 'Web Technology' },
  { match: /\b(cd|compiler\s*design)\b/i, name: 'Compiler Design' },
  { match: /\b(oops?|object\s*oriented\s*programming(?:\s*(?:with|using)\s*java)?)\b/i, name: 'Object Oriented Programming with Java' },
  { match: /\b(pps|programming\s*for\s*problem\s*solving)\b/i, name: 'Programming for Problem Solving' },
  { match: /\b(uhv|universal\s*human\s*values?)\b/i, name: 'Universal Human Values' },
  { match: /\b(css|cyber\s*security|computer\s*system\s*security)\b/i, name: 'Computer System Security' },
  { match: /\b(de|digital\s*electronics|digital\s*logic(?:\s*design)?)\b/i, name: 'Digital Electronics' },
  { match: /\b(mlt?|machine\s*learning(?:\s*techniques)?)\b/i, name: 'Machine Learning Techniques' },
  { match: /\b(ai|artificial\s*intelligence)\b/i, name: 'Artificial Intelligence' },
  { match: /\b(eng(?:g|ineering)?\s*phys(?:ics)?)\b/i, name: 'Engineering Physics' },
  { match: /\b(eng(?:g|ineering)?\s*chem(?:istry)?)\b/i, name: 'Engineering Chemistry' },
  { match: /\b(math(?:s|ematics)?\s*(?:iv|4))\b/i, name: 'Mathematics IV' },
  { match: /\b(math(?:s|ematics)?\s*(?:iii|3))\b/i, name: 'Mathematics III' },
  { match: /\b(math(?:s|ematics)?\s*(?:ii|2))\b/i, name: 'Engineering Mathematics II' },
  { match: /\b(math(?:s|ematics)?\s*(?:i|1))\b/i, name: 'Engineering Mathematics I' },
  { match: /\b(python(?:\s*programming)?)\b/i, name: 'Python Programming' },
  { match: /\b(microprocessor(?:s)?)\b/i, name: 'Microprocessor' },
  { match: /\b(technical\s*communication|tc)\b/i, name: 'Technical Communication' },
  { match: /\b(soft\s*skills?)\b/i, name: 'Soft Skills' },
  { match: /\b(cloud\s*computing)\b/i, name: 'Cloud Computing' },
  { match: /\b(distributed\s*systems?)\b/i, name: 'Distributed Systems' },
  { match: /\b(cryptography(?:\s*(?:and|&)\s*network\s*security)?)\b/i, name: 'Cryptography and Network Security' },
  { match: /\b(big\s*data)\b/i, name: 'Big Data' },
  { match: /\b(image\s*processing)\b/i, name: 'Image Processing' },
  { match: /\b(data\s*analytics)\b/i, name: 'Data Analytics' },
  { match: /\b(electrical\s*eng(?:g|ineering)?|fee)\b/i, name: 'Fundamentals of Electrical Engineering' },
  { match: /\b(electronics\s*eng(?:g|ineering)?)\b/i, name: 'Fundamentals of Electronics Engineering' },
  { match: /\b(mechanical\s*eng(?:g|ineering)?|fme)\b/i, name: 'Fundamentals of Mechanical Engineering' },
  { match: /\b(sensor(?:s)?\s*(?:and|&)\s*instrumentation)\b/i, name: 'Sensor and Instrumentation' },
];

const GENERIC_FOLDER_REGEX =
  /^(?:all[\s_-]*(?:sem(?:ester)?s?|pyqs?|papers?|subjects?)|aktu|pyqs?|previous[\s_-]*year(?:s)?|question[\s_-]*papers?|papers?|exam[\s_-]*papers?|b\.?\s*tech|cse|cs|it|ece|ee|me|ce|ai(?:ml|ds)?|ds|notes?|solved|unsolved|pdfs?|scans?|uploads?|odd|even|carry[\s_-]*over|cop|put|mid[\s_-]*sem|semester|sem|yr|year|\d{4}(?:[\s_-]*\d{2,4})?|unit[\s_-]*[1-5iv]+)$/i;

const CODE_ONLY_FOLDER_REGEX =
  /^(?:BCS|KCS|BAS|KAS|BOE|KOE|BNC|KNC|BEE|KEE|BEC|KEC|BME|KME|BCE|KCE|BIT|KIT|BVE|KVE|REC|RCS|RME|RCE|REE|RAS|BCH|KCH|BAI|KAI|BDS|KDS|BCO|KCO|BAM|BTH|BTX|BMN|BHM|KHM|BBA|MBA|MCA|BTE|KTE|BSE|KSE|BML|KML)[\s_-]?\d{3}[A-Z]?$/i;

function normalizeCodeCompact(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function formatCodeDisplay(prefix: string, num: string): string {
  return `${prefix.toUpperCase()}-${num.toUpperCase()}`;
}

function titleCaseClean(raw: string): string {
  const words = raw
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const minor = new Set(['and', 'of', 'the', 'for', 'in', 'with', 'to', 'a', 'an', 'on', 'by']);
  return words
    .map((w, idx) => {
      if (w.length <= 4 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w;
      const lower = w.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      if (['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii'].includes(lower)) {
        return lower.toUpperCase();
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function cleanHumanSubjectCandidate(raw: string): string {
  let s = raw.replace(/\.[a-z0-9]{1,5}$/i, '');
  // Replace separators with spaces
  s = s.replace(/[_|]+/g, ' ');
  // Remove AKTU codes
  s = s.replace(AKTU_CODE_GLOBAL_REGEX, ' ');
  // Remove year ranges & standalone years
  s = s.replace(/\b20[12]\d\s*[-–]\s*(?:20)?[12]?\d\b/g, ' ');
  s = s.replace(/\b20[12]\d\b/g, ' ');
  // Remove common exam / file noise words
  s = s.replace(
    /\b(?:aktu|uptu|pyqs?|previous\s*year(?:\s*question)?s?|question\s*papers?|papers?|exam|solved|unsolved|solutions?|solution|answer\s*key|notes?|odd|even|carry\s*over|cop|put|regular|special|sem(?:ester)?\s*[1-8ivx]*|[1-8](?:st|nd|rd|th)\s*sem(?:ester)?|b\.?\s*tech|revised|new|old|scheme|syllabus|pdf|scan|scanned|copy|final|latest|updated|set\s*[a-z0-9]?)\b/gi,
    ' ',
  );
  // Remove brackets and trailing punctuation/numbers
  s = s.replace(/[()[\]{}]+/g, ' ');
  s = s.replace(/[-–—:,./]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  // Drop stray single digits/letters unless roman numeral I/II/III/IV/V
  const tokens = s.split(' ').filter((tok) => {
    if (!tok) return false;
    if (/^\d+$/.test(tok)) return false;
    if (tok.length === 1 && !['i', 'v'].includes(tok.toLowerCase())) return false;
    return true;
  });
  return tokens.join(' ').trim();
}

function canonicalizeSubjectName(cleaned: string): string {
  const trimmed = cleaned.trim();
  if (!trimmed) return '';
  for (const entry of SUBJECT_ALIAS_MAP) {
    // Prefer exact/dominant match (so "Data Structures and Algorithms" -> "Data Structures", etc.)
    if (entry.match.test(trimmed)) {
      // Guard against short abbreviations matching inside random phrases
      if (trimmed.length <= 60 || entry.match.source.length > 18) {
        return entry.name;
      }
    }
  }
  return titleCaseClean(trimmed);
}

function makeSubjectKey(subjectName: string): string {
  return (
    subjectName
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 64) || 'general-subject'
  );
}

export function detectSemester(folderPath: string, fileName: string): string {
  const parts = folderPath
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);

  // Check each folder segment (deepest to shallowest) then filename
  const candidates = [...parts].reverse().concat(fileName);
  for (const seg of candidates) {
    const numMatch = seg.match(SEMESTER_NUM_REGEX);
    if (numMatch) {
      const n = numMatch[1] || numMatch[2];
      if (n) return `Sem ${n}`;
    }
    const romanMatch = seg.match(SEMESTER_ROMAN_REGEX);
    if (romanMatch) {
      const n = ROMAN_TO_NUM[romanMatch[1].toLowerCase()];
      if (n) return `Sem ${n}`;
    }
  }
  return 'All / General';
}

export function detectSubjectCodeAndName(
  folderPath: string,
  fileName: string,
  contentHead: string,
): { subjectCode: string; subjectName: string; subjectKey: string } {
  const parts = folderPath
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);

  // 1) Detect AKTU subject code from filename, deepest folder, full path, then text header
  const codeSources = [fileName, ...[...parts].reverse(), contentHead.slice(0, 1200)];
  let code = '';
  for (const s of codeSources) {
    const m = s.match(AKTU_CODE_REGEX);
    if (m) {
      code = formatCodeDisplay(m[1], m[2]);
      break;
    }
  }

  // 2) Map code via canonical AKTU syllabus equivalence table first (guarantees multi-code merging!)
  const canonicalFromCode = code ? CODE_TO_CANONICAL_SUBJECT[normalizeCodeCompact(code)] || '' : '';

  // 3) Find best human-readable Subject Name folder (walking deepest -> root, skipping generic/semester/year/code-only folders)
  let folderCandidate = '';
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const seg = parts[i].trim();
    if (!seg) continue;
    if (GENERIC_FOLDER_REGEX.test(seg)) continue;
    if (SEMESTER_NUM_REGEX.test(seg) && cleanHumanSubjectCandidate(seg).length < 4) continue;
    if (SEMESTER_ROMAN_REGEX.test(seg) && cleanHumanSubjectCandidate(seg).length < 4) continue;
    if (CODE_ONLY_FOLDER_REGEX.test(seg)) continue;
    const cleaned = cleanHumanSubjectCandidate(seg);
    if (cleaned.length >= 2) {
      folderCandidate = cleaned;
      break;
    }
  }

  // 4) Fallback to filename cleaned text if no descriptive folder name exists
  const fileCandidate = cleanHumanSubjectCandidate(fileName);

  // Prefer canonical code name; otherwise normalize folder name; otherwise filename; otherwise fallback
  let subjectName = canonicalFromCode;
  if (!subjectName && folderCandidate) {
    subjectName = canonicalizeSubjectName(folderCandidate);
  }
  if (!subjectName && fileCandidate) {
    subjectName = canonicalizeSubjectName(fileCandidate);
  }
  if (!subjectName) {
    subjectName = code ? `Subject ${code}` : 'General Papers';
  }

  const subjectKey = makeSubjectKey(subjectName);
  return {
    subjectCode: code || 'NO-CODE',
    subjectName,
    subjectKey,
  };
}

export function detectYear(fileName: string, folderPath: string, contentHead: string): number | null {
  const tryMatch = (str: string): number | null => {
    const matches = Array.from(str.matchAll(YEAR_REGEX)).map((m) => Number(m[1]));
    if (matches.length === 0) return null;
    // Prefer the most recent year in a range like "2022-23" -> 2023
    return Math.max(...matches);
  };
  return (
    tryMatch(fileName) ??
    tryMatch(folderPath) ??
    tryMatch(contentHead.slice(0, 800)) ??
    null
  );
}

export function detectExamSession(fileName: string, folderPath: string, contentHead: string): string {
  const sample = `${fileName} ${folderPath} ${contentHead.slice(0, 500)}`.toLowerCase();
  if (/carry\s*over|\bcop\b/.test(sample)) return 'Carry Over';
  if (/\beven\b/.test(sample)) return 'Even';
  if (/\bodd\b/.test(sample)) return 'Odd';
  return '';
}

export function buildDetectedPapers(
  folders: FolderRecord[],
  items: VaultItemRecord[],
  rootFolderId = '',
): DetectedPyqPaper[] {
  const activeFolders = folders.filter((f) => !f.trashed);
  const pathMap = buildFolderPathMap(activeFolders);
  const allowedFolderIds = rootFolderId
    ? getDescendantFolderIds(rootFolderId, activeFolders)
    : null;

  const activeItems = items.filter((it) => {
    if (it.trashed) return false;
    if (it.kind !== 'file' && it.kind !== 'note') return false;
    if (allowedFolderIds) {
      return Boolean(it.folderId && allowedFolderIds.has(it.folderId));
    }
    return true;
  });

  return activeItems
    .map((item) => {
      const folderPath = item.folderId ? pathMap.get(item.folderId) || '' : '';
      const semester = detectSemester(folderPath, item.name);
      const { subjectCode, subjectName, subjectKey } = detectSubjectCodeAndName(
        folderPath,
        item.name,
        item.contentText || '',
      );
      const year = detectYear(item.name, folderPath, item.contentText || '');
      const examSession = detectExamSession(item.name, folderPath, item.contentText || '');
      const hasEnoughText = (item.contentText || '').trim().length >= 120;
      const isScanCandidate =
        item.kind === 'file' && (item.category === 'pdf' || item.category === 'image');

      let status: PyqPaperStatus = 'missing_local';
      if (hasEnoughText) {
        status = 'ready';
      } else if (isScanCandidate && item.hasLocalBlob && item.localBlobId) {
        status = 'needs_ocr';
      }

      return {
        item,
        folderPath,
        semester,
        subjectCode,
        subjectName,
        subjectKey,
        year,
        examSession,
        status,
      };
    })
    .sort((a, b) => {
      const yDiff = (b.year || 0) - (a.year || 0);
      if (yDiff !== 0) return yDiff;
      return a.item.name.localeCompare(b.item.name);
    });
}

/**
 * Groups papers by canonical subject name so 2+ different AKTU subject codes
 * (e.g. BCS-301, KCS-301, RCS-301) are categorized together under one subject.
 */
export function groupPapersBySubject(papers: DetectedPyqPaper[]): GroupedPyqSubject[] {
  const map = new Map<
    string,
    {
      subjectKey: string;
      subjectName: string;
      semesters: Set<string>;
      codeMap: Map<string, SubjectCodeBucket>;
      papers: DetectedPyqPaper[];
      readyCount: number;
      ocrCount: number;
      missingCount: number;
      minYear: number | null;
      maxYear: number | null;
    }
  >();

  for (const p of papers) {
    let entry = map.get(p.subjectKey);
    if (!entry) {
      entry = {
        subjectKey: p.subjectKey,
        subjectName: p.subjectName,
        semesters: new Set(),
        codeMap: new Map(),
        papers: [],
        readyCount: 0,
        ocrCount: 0,
        missingCount: 0,
        minYear: null,
        maxYear: null,
      };
      map.set(p.subjectKey, entry);
    }

    entry.papers.push(p);
    entry.semesters.add(p.semester);
    if (p.status === 'ready') entry.readyCount += 1;
    else if (p.status === 'needs_ocr') entry.ocrCount += 1;
    else entry.missingCount += 1;

    if (p.year !== null) {
      entry.minYear = entry.minYear === null ? p.year : Math.min(entry.minYear, p.year);
      entry.maxYear = entry.maxYear === null ? p.year : Math.max(entry.maxYear, p.year);
    }

    const codeKey = p.subjectCode || 'NO-CODE';
    const existingCode = entry.codeMap.get(codeKey);
    if (existingCode) {
      existingCode.count += 1;
      if (p.status === 'ready') existingCode.readyCount += 1;
      if (p.status === 'needs_ocr') existingCode.ocrCount += 1;
    } else {
      entry.codeMap.set(codeKey, {
        code: codeKey,
        count: 1,
        readyCount: p.status === 'ready' ? 1 : 0,
        ocrCount: p.status === 'needs_ocr' ? 1 : 0,
      });
    }
  }

  return Array.from(map.values())
    .map((entry) => ({
      subjectKey: entry.subjectKey,
      subjectName: entry.subjectName,
      semesters: Array.from(entry.semesters).sort((a, b) => a.localeCompare(b)),
      codes: Array.from(entry.codeMap.values()).sort((a, b) => {
        if (a.code === 'NO-CODE') return 1;
        if (b.code === 'NO-CODE') return -1;
        if (b.count !== a.count) return b.count - a.count;
        return a.code.localeCompare(b.code);
      }),
      papers: entry.papers,
      count: entry.papers.length,
      readyCount: entry.readyCount,
      ocrCount: entry.ocrCount,
      missingCount: entry.missingCount,
      minYear: entry.minYear,
      maxYear: entry.maxYear,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.subjectName.localeCompare(b.subjectName);
    });
}

export function getYearWindowRange(
  papers: DetectedPyqPaper[],
  window: PyqYearWindow,
): { minYear: number | null; maxYear: number | null; label: string } {
  const knownYears = papers
    .map((p) => p.year)
    .filter((y): y is number => y !== null);
  if (knownYears.length === 0) {
    return {
      minYear: null,
      maxYear: null,
      label: window === 'all' ? 'All years' : `Last ${window} years`,
    };
  }
  const latest = Math.max(...knownYears);
  const earliest = Math.min(...knownYears);
  if (window === 'all') {
    return {
      minYear: null,
      maxYear: null,
      label: earliest === latest ? `${latest} (all)` : `All years (${earliest}–${latest})`,
    };
  }
  const span = Number(window);
  const cutoff = latest - (span - 1);
  return {
    minYear: cutoff,
    maxYear: latest,
    label: `Last ${span} years (${cutoff}–${latest})`,
  };
}

let ocrPdfWorkerReady = false;

async function blobToJpegBase64(
  canvas: HTMLCanvasElement,
  quality = 0.72,
): Promise<{ mimeType: string; data: string }> {
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = dataUrl.split(',')[1] || '';
  return { mimeType: 'image/jpeg', data: base64 };
}

/**
 * Renders up to `maxPages` of a scanned PDF (or resizes an image blob)
 * into compact JPEG base64 strings ready for server-side Gemini Vision OCR.
 */
export async function renderPaperForOcr(
  blob: Blob,
  mimeType: string,
  fileName: string,
  maxPages = 6,
  onPageProgress?: (done: number, total: number) => void,
): Promise<Array<{ mimeType: string; data: string }>> {
  const lower = fileName.toLowerCase();
  const isPdf = mimeType === 'application/pdf' || lower.endsWith('.pdf');

  if (isPdf) {
    const [pdfjs, workerMod] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    if (!ocrPdfWorkerReady) {
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
      ocrPdfWorkerReady = true;
    }
    const buf = await blob.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
    const pdf = await loadingTask.promise;
    const totalPages = Math.min(pdf.numPages, maxPages);
    const images: Array<{ mimeType: string; data: string }> = [];

    for (let pageNo = 1; pageNo <= totalPages; pageNo += 1) {
      const page = await pdf.getPage(pageNo);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetWidth = 1280;
      const scale = Math.min(2, Math.max(0.8, targetWidth / (baseViewport.width || 800)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        images.push(await blobToJpegBase64(canvas, 0.72));
      }
      onPageProgress?.(pageNo, totalPages);
    }

    await loadingTask.destroy().catch(() => undefined);
    return images;
  }

  // Image file: draw onto canvas to normalize size & format
  const imgUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image.'));
      el.src = imgUrl;
    });
    const maxDim = 1400;
    const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * ratio));
    canvas.height = Math.max(1, Math.round(img.height * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    onPageProgress?.(1, 1);
    return [await blobToJpegBase64(canvas, 0.76)];
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export interface PyqRepeatedQuestion {
  question: string;
  frequency: number;
  years: string[];
  unit: string;
  marks: number;
  section: 'A' | 'B' | 'C';
  priority: 'high' | 'medium' | 'low';
  topic: string;
  sourceItemIds: string[];
}

export interface PyqUnitWeightage {
  unit: string;
  label: string;
  questionCount: number;
  estimatedMarks: number;
  weightPercent: number;
  topTopics: string[];
}

export interface PyqYearTrend {
  year: string;
  paperCount: number;
  sectionAMarks: number;
  sectionBMarks: number;
  sectionCMarks: number;
  totalMarks: number;
}

export interface PyqPredictedQuestion {
  label: string;
  question: string;
  marks: number;
  unit: string;
  rationale: string;
  sourceItemIds: string[];
}

export interface PyqSectionCQuestion {
  number: string;
  unit: string;
  optionA: string;
  optionB: string;
  marks: number;
  rationale: string;
  sourceItemIds: string[];
}

export interface PyqPredictedPaper {
  title: string;
  subjectCode: string;
  subjectName: string;
  totalMarks: number;
  duration: string;
  sectionA: PyqPredictedQuestion[];
  sectionB: PyqPredictedQuestion[];
  sectionC: PyqSectionCQuestion[];
}

export interface PyqAnalysisReport {
  summary: string;
  subjectCode: string;
  subjectCodes?: string[];
  subjectName: string;
  yearWindowLabel?: string;
  yearsCovered: string[];
  paperCount: number;
  repeatedQuestions: PyqRepeatedQuestion[];
  unitWeightage: PyqUnitWeightage[];
  yearTrends: PyqYearTrend[];
  predictedPaper: PyqPredictedPaper;
}

const PYQ_CACHE_PREFIX = 'folio_pyq_report_v2::';

export function buildPyqCacheKey(
  subjectKey: string,
  paperIds: string[],
  yearWindow: PyqYearWindow = 'all',
  speed: 'fast' | 'deep' = 'deep',
): string {
  const sig = [...paperIds].sort().join(',').slice(0, 200);
  return `${PYQ_CACHE_PREFIX}${subjectKey}::${yearWindow}::${speed}::${paperIds.length}::${sig}`;
}

export function loadCachedPyqReport(cacheKey: string): PyqAnalysisReport | null {
  try {
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    return JSON.parse(raw) as PyqAnalysisReport;
  } catch {
    return null;
  }
}

export function saveCachedPyqReport(cacheKey: string, report: PyqAnalysisReport): void {
  try {
    localStorage.setItem(cacheKey, JSON.stringify(report));
  } catch {
    // ignore quota issues
  }
}

export function formatPyqReportAsMarkdown(report: PyqAnalysisReport): string {
  const codesText =
    report.subjectCodes && report.subjectCodes.length > 0
      ? report.subjectCodes.join(' / ')
      : report.subjectCode;
  const lines: string[] = [
    `# ${report.subjectName}${codesText && codesText !== 'NO-CODE' ? ` (${codesText})` : ''} — AKTU PYQ Analysis`,
    '',
    `Papers analyzed: ${report.paperCount}${report.yearWindowLabel ? ` · Window: ${report.yearWindowLabel}` : ''} · Years: ${report.yearsCovered.join(', ') || 'Various'}`,
    '',
    report.summary,
    '',
    '## High-Frequency Repeated Questions',
    '',
  ];

  report.repeatedQuestions.forEach((q, idx) => {
    lines.push(
      `${idx + 1}. **${q.question}** *(Asked ${q.frequency}x · ${q.years.join(', ')} · ${q.unit} · ${q.marks}M · Section ${q.section})*`,
    );
  });

  lines.push('', '## Unit-Wise Weightage', '');
  report.unitWeightage.forEach((u) => {
    lines.push(
      `- **${u.unit} — ${u.label}**: ${u.weightPercent}% (${u.estimatedMarks} est. marks · ${u.questionCount} questions) — Topics: ${u.topTopics.join(', ')}`,
    );
  });

  lines.push(
    '',
    `## Predicted AKTU Model Paper (${report.predictedPaper.totalMarks} Marks · ${report.predictedPaper.duration})`,
    '',
    '### Section A — Attempt all 7 questions (7 × 2 = 14 Marks)',
    '',
  );
  report.predictedPaper.sectionA.forEach((q) => {
    lines.push(`- **${q.label}.** ${q.question} *(2M · ${q.unit})*`);
  });

  lines.push('', '### Section B — Attempt any 3 of 5 questions (3 × 7 = 21 Marks)', '');
  report.predictedPaper.sectionB.forEach((q) => {
    lines.push(`- **${q.label}.** ${q.question} *(7M · ${q.unit})*`);
  });

  lines.push('', '### Section C — Attempt all 5 questions with internal choice (5 × 7 = 35 Marks)', '');
  report.predictedPaper.sectionC.forEach((q) => {
    lines.push(`- **${q.number} (${q.unit} · 7M)**`);
    lines.push(`  - (a) ${q.optionA}`);
    lines.push(`  - **OR**`);
    lines.push(`  - (b) ${q.optionB}`);
  });

  return lines.join('\n');
}

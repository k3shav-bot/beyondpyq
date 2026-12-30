import { auth } from './firebase';
import type { DetectedPyqPaper, PyqAnalysisReport } from './pyqParser';

async function getAuthHeader(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use the PYQ Analyzer.');
  }
  const token = await user.getIdToken();
  return `Bearer ${token}`;
}

export interface PyqOcrResult {
  extractedText: string;
  detectedSubjectCode: string;
  detectedYear: string;
}

export async function runPyqVisionOcr(params: {
  fileName: string;
  images: Array<{ mimeType: string; data: string }>;
  signal?: AbortSignal;
}): Promise<PyqOcrResult> {
  const authHeader = await getAuthHeader();
  const response = await fetch('/api/pyq/ocr', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    signal: params.signal,
    body: JSON.stringify({
      fileName: params.fileName,
      images: params.images.slice(0, 6),
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Vision OCR failed.');
  }

  return {
    extractedText: typeof data.extractedText === 'string' ? data.extractedText : '',
    detectedSubjectCode:
      typeof data.detectedSubjectCode === 'string' ? data.detectedSubjectCode : '',
    detectedYear: typeof data.detectedYear === 'string' ? data.detectedYear : '',
  };
}

export async function requestPyqAnalysis(params: {
  subjectCode: string;
  subjectCodes: string[];
  subjectName: string;
  semester: string;
  yearWindowLabel: string;
  speed: 'fast' | 'deep';
  papers: DetectedPyqPaper[];
}): Promise<PyqAnalysisReport> {
  const authHeader = await getAuthHeader();
  const usablePapers = params.papers.slice(0, 40);
  const textPerPaper = usablePapers.length > 15 ? 4500 : usablePapers.length > 8 ? 7500 : 12000;

  const response = await fetch('/api/pyq/analyze', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify({
      subjectCode: params.subjectCode,
      subjectCodes: params.subjectCodes,
      subjectName: params.subjectName,
      semester: params.semester,
      yearWindowLabel: params.yearWindowLabel,
      speed: params.speed,
      papers: usablePapers.map((p) => ({
        id: p.item.id,
        name: p.item.name,
        subjectCode: p.subjectCode,
        folderPath: p.folderPath || 'Vault root',
        year: p.year ? String(p.year) : '',
        examSession: p.examSession,
        contentText: (p.item.contentText || '').slice(0, textPerPaper),
      })),
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'PYQ analysis failed.');
  }

  return data as unknown as PyqAnalysisReport;
}

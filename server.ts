import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import mammoth from 'mammoth';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // 12 MB
const ALLOWED_GOOGLE_HOSTS = new Set([
  'docs.google.com',
  'drive.google.com',
  'drive.usercontent.google.com',
]);

function isAllowedGoogleRedirectHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    ALLOWED_GOOGLE_HOSTS.has(lower) ||
    lower.endsWith('.googleusercontent.com') ||
    lower.endsWith('.google.com')
  );
}

function resolveGoogleDownloadUrl(
  rawUrl: string,
  preferFormat: 'excel' | 'text' | 'raw'
): { downloadUrl: string; inferredName: string; kind: 'sheets' | 'docs' | 'drive' } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please paste a valid Google Drive, Google Docs, or Google Sheets URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS Google links are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'docs.google.com' && host !== 'drive.google.com') {
    throw new Error(
      'Only links from docs.google.com or drive.google.com are allowed.'
    );
  }

  // Extract Google file ID safely
  const pathMatch = parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]{10,120})/);
  const queryId = parsed.searchParams.get('id');
  const fileId =
    pathMatch?.[1] ||
    (queryId && /^[a-zA-Z0-9_-]{10,120}$/.test(queryId) ? queryId : null);

  if (!fileId) {
    throw new Error(
      'Could not locate a Google file ID in that link. Please paste the full share link from Google Drive, Docs, or Sheets.'
    );
  }

  if (host === 'docs.google.com' && parsed.pathname.includes('/spreadsheets/')) {
    const fmt = preferFormat === 'text' ? 'csv' : 'xlsx';
    return {
      downloadUrl: `https://docs.google.com/spreadsheets/d/${fileId}/export?format=${fmt}`,
      inferredName: `Google_Sheet_${fileId.slice(0, 8)}.${fmt}`,
      kind: 'sheets',
    };
  }

  if (host === 'docs.google.com' && parsed.pathname.includes('/document/')) {
    return {
      downloadUrl: `https://docs.google.com/document/d/${fileId}/export?format=txt`,
      inferredName: `Google_Doc_${fileId.slice(0, 8)}.txt`,
      kind: 'docs',
    };
  }

  // Standard Google Drive file link
  return {
    downloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
    inferredName: `Google_Drive_${fileId.slice(0, 8)}`,
    kind: 'drive',
  };
}

async function fetchValidatedGoogleFile(
  rawUrl: string,
  preferFormat: 'excel' | 'text' | 'raw'
): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  const { downloadUrl, inferredName } = resolveGoogleDownloadUrl(rawUrl, preferFormat);
  let currentUrl = downloadUrl;
  let response: globalThis.Response | null = null;

  for (let hop = 0; hop < 5; hop++) {
    const checkUrl = new URL(currentUrl);
    if (checkUrl.protocol !== 'https:' || !isAllowedGoogleRedirectHost(checkUrl.hostname)) {
      throw new Error('Blocked redirect to a non-Google host.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'SUKOD-Portal/1.0',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Invalid redirect from Google Drive.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    break;
  }

  if (!response || !response.ok) {
    throw new Error(
      `Could not download file from Google link (HTTP ${response?.status ?? 'network error'}). Make sure link sharing is set to "Anyone with the link can view".`
    );
  }

  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  if (contentType.includes('text/html')) {
    throw new Error(
      'Google returned a sign-in or access page instead of the file. Please set the Google Drive / Docs / Sheets sharing permission to "Anyone with the link can view".'
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 12 MB limit.');
  }

  const disposition = response.headers.get('content-disposition') || '';
  const nameMatch = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)/i);
  const fileName = nameMatch?.[1]
    ? decodeURIComponent(nameMatch[1].replace(/"/g, '').trim())
    : inferredName;

  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType: contentType.split(';')[0].trim(),
    fileName,
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable automatic extraction from unstructured documents.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function prepareDocumentForGemini(payload: {
  fileBase64?: string;
  mimeType?: string;
  fileName?: string;
  textContent?: string;
  googleUrl?: string;
}): Promise<{
  extractedText?: string;
  inlinePart?: { inlineData: { mimeType: string; data: string } };
  resolvedFileName: string;
}> {
  let buffer: Buffer | null = null;
  let mimeType = (payload.mimeType || '').toLowerCase();
  let resolvedFileName = payload.fileName || 'Uploaded_Document';

  if (payload.googleUrl && payload.googleUrl.trim()) {
    const fetched = await fetchValidatedGoogleFile(payload.googleUrl, 'text');
    buffer = fetched.buffer;
    mimeType = fetched.mimeType.toLowerCase();
    resolvedFileName = fetched.fileName;
  } else if (payload.fileBase64) {
    buffer = Buffer.from(payload.fileBase64, 'base64');
    if (buffer.byteLength > MAX_UPLOAD_BYTES) {
      throw new Error('Uploaded file exceeds 12 MB limit.');
    }
  }

  if (payload.textContent && payload.textContent.trim()) {
    return {
      extractedText: payload.textContent.trim(),
      resolvedFileName,
    };
  }

  if (!buffer) {
    throw new Error('Please upload a file or paste a Google Drive / Docs / Sheets link.');
  }

  const lowerName = resolvedFileName.toLowerCase();

  // DOCX extraction via mammoth
  if (
    lowerName.endsWith('.docx') ||
    mimeType.includes('wordprocessingml.document')
  ) {
    const { value } = await mammoth.extractRawText({ buffer });
    return {
      extractedText: value.trim(),
      resolvedFileName,
    };
  }

  // Plain text / CSV / Markdown
  if (
    mimeType.startsWith('text/') ||
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.csv') ||
    lowerName.endsWith('.md')
  ) {
    return {
      extractedText: buffer.toString('utf-8').trim(),
      resolvedFileName,
    };
  }

  // PDF or Image -> send directly as multimodal inlineData to Gemini
  if (
    mimeType === 'application/pdf' ||
    lowerName.endsWith('.pdf') ||
    mimeType.startsWith('image/')
  ) {
    const safeMime = lowerName.endsWith('.pdf') ? 'application/pdf' : mimeType;
    return {
      inlinePart: {
        inlineData: {
          mimeType: safeMime,
          data: buffer.toString('base64'),
        },
      },
      resolvedFileName,
    };
  }

  // Fallback: attempt UTF-8 text decode
  return {
    extractedText: buffer.toString('utf-8').trim(),
    resolvedFileName,
  };
}

async function createServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '16mb' }));

  // 0. Client metadata for Exam Activity Logs (IP & User-Agent)
  app.get('/api/client-info', (req: Request, res: Response) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : req.ip || req.socket?.remoteAddress || '127.0.0.1';
    const userAgent = req.headers['user-agent'] || 'Unknown Browser';
    res.json({ ip, userAgent });
  });

  // 1. Fetch a Google Sheets / Drive Excel file for Assessment Data import
  app.post('/api/fetch-google-file', async (req: Request, res: Response) => {
    try {
      const { googleUrl } = req.body as { googleUrl?: string };
      if (!googleUrl || typeof googleUrl !== 'string') {
        res.status(400).json({ error: 'Please provide a Google Drive or Google Sheets URL.' });
        return;
      }
      const fetched = await fetchValidatedGoogleFile(googleUrl, 'excel');
      res.json({
        fileBase64: fetched.buffer.toString('base64'),
        mimeType: fetched.mimeType,
        fileName: fetched.fileName,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch Google link.';
      res.status(400).json({ error: message });
    }
  });

  // 2. Parse uploaded Test Questionnaire (Local File or Google Link) -> Auto-generate Exam Questions
  app.post('/api/parse-questionnaire', async (req: Request, res: Response) => {
    try {
      const {
        fileBase64,
        mimeType,
        fileName,
        textContent,
        googleUrl,
        subjectHeader,
        tosEntries,
      } = req.body as {
        fileBase64?: string;
        mimeType?: string;
        fileName?: string;
        textContent?: string;
        googleUrl?: string;
        subjectHeader?: string;
        tosEntries?: Array<{ competencyCode?: string; competency: string; itemNumbers: number[] }>;
      };

      const prepared = await prepareDocumentForGemini({
        fileBase64,
        mimeType,
        fileName,
        textContent,
        googleUrl,
      });

      const ai = getGeminiClient();

      const tosHint =
        Array.isArray(tosEntries) && tosEntries.length > 0
          ? `\nUse this Table of Specifications (TOS) to map each item number to its matching learning competency:\n${JSON.stringify(
              tosEntries
            )}`
          : '';

      const promptText = `You are an academic assessment extractor for Barobo National High School (SUKOD Portal).
Extract and generate ALL numbered exam questions from the provided Test Questionnaire for subject "${
        subjectHeader || 'General Subject'
      }".
Rules:
- Preserve every numbered item in order (1, 2, 3, ...).
- Each question must have 4 options: choiceA, choiceB, choiceC, choiceD. If an item in the source is True/False or Identification, convert cleanly or supply sensible choices while keeping the exact source wording.
- Determine the correctAnswer ("A", "B", "C", or "D") from the answer key in the document, or by solving the question accurately if no answer key is attached.
- Assign the matching learning competency string (use the provided TOS mapping if itemNumber matches, otherwise infer a concise DepEd learning competency).${tosHint}
${prepared.extractedText ? `\n--- TEST QUESTIONNAIRE CONTENT ---\n${prepared.extractedText.slice(0, 45000)}` : ''}`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
        [];
      if (prepared.inlinePart) {
        parts.push(prepared.inlinePart);
      }
      parts.push({ text: promptText });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    itemNumber: { type: Type.INTEGER },
                    questionText: { type: Type.STRING },
                    choiceA: { type: Type.STRING },
                    choiceB: { type: Type.STRING },
                    choiceC: { type: Type.STRING },
                    choiceD: { type: Type.STRING },
                    correctAnswer: { type: Type.STRING },
                    competency: { type: Type.STRING },
                  },
                  required: [
                    'itemNumber',
                    'questionText',
                    'choiceA',
                    'choiceB',
                    'choiceC',
                    'choiceD',
                    'correctAnswer',
                  ],
                },
              },
            },
            required: ['questions'],
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as {
        questions?: Array<{
          itemNumber: number;
          questionText: string;
          choiceA: string;
          choiceB: string;
          choiceC: string;
          choiceD: string;
          correctAnswer: string;
          competency?: string;
        }>;
      };

      const questions = (parsed.questions || []).map((q, idx) => {
        const cleanAns = (q.correctAnswer || 'A').trim().toUpperCase().charAt(0);
        const validAns: 'A' | 'B' | 'C' | 'D' =
          cleanAns === 'B' || cleanAns === 'C' || cleanAns === 'D' ? cleanAns : 'A';
        return {
          id: `q-${Date.now()}-${idx}`,
          itemNumber: Number(q.itemNumber) || idx + 1,
          questionText: q.questionText,
          choices: {
            A: q.choiceA,
            B: q.choiceB,
            C: q.choiceC,
            D: q.choiceD,
          },
          correctAnswer: validAns,
          competency: q.competency || '',
        };
      });

      res.json({
        fileName: prepared.resolvedFileName,
        questions,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to extract questions from Test Questionnaire.';
      res.status(400).json({ error: message });
    }
  });

  // 3. Parse uploaded Table of Specifications (TOS) (Local File or Google Link)
  app.post('/api/parse-tos', async (req: Request, res: Response) => {
    try {
      const { fileBase64, mimeType, fileName, textContent, googleUrl, subjectHeader } =
        req.body as {
          fileBase64?: string;
          mimeType?: string;
          fileName?: string;
          textContent?: string;
          googleUrl?: string;
          subjectHeader?: string;
        };

      const prepared = await prepareDocumentForGemini({
        fileBase64,
        mimeType,
        fileName,
        textContent,
        googleUrl,
      });

      const ai = getGeminiClient();

      const promptText = `You are an academic Table of Specifications (TOS) parser for Barobo National High School (SUKOD Portal).
Extract all Learning Competencies and their assigned Item Placement numbers from this TOS document for subject "${
        subjectHeader || 'General Subject'
      }".
Rules:
- Expand item ranges like "1-5" or "1, 2, 3" into an integer array of itemNumbers (e.g. [1, 2, 3, 4, 5]).
- Include competencyCode if present (e.g. "EN7RC-I-a-7"), otherwise leave empty string.
- Include cognitiveLevel if mentioned (e.g. "Remembering", "Understanding", "Applying", "Analyzing", "Evaluating", "Creating").
${prepared.extractedText ? `\n--- TOS DOCUMENT CONTENT ---\n${prepared.extractedText.slice(0, 45000)}` : ''}`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
        [];
      if (prepared.inlinePart) {
        parts.push(prepared.inlinePart);
      }
      parts.push({ text: promptText });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              entries: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    competencyCode: { type: Type.STRING },
                    competency: { type: Type.STRING },
                    itemNumbers: {
                      type: Type.ARRAY,
                      items: { type: Type.INTEGER },
                    },
                    cognitiveLevel: { type: Type.STRING },
                  },
                  required: ['competency', 'itemNumbers'],
                },
              },
            },
            required: ['entries'],
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as {
        entries?: Array<{
          competencyCode?: string;
          competency: string;
          itemNumbers: number[];
          cognitiveLevel?: string;
        }>;
      };

      const entries = (parsed.entries || []).map((e, idx) => ({
        id: `tos-${Date.now()}-${idx}`,
        competencyCode: e.competencyCode || '',
        competency: e.competency,
        itemNumbers: Array.from(
          new Set(
            (e.itemNumbers || [])
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n > 0)
          )
        ).sort((a, b) => a - b),
        cognitiveLevel: e.cognitiveLevel || 'Understanding',
      }));

      res.json({
        fileName: prepared.resolvedFileName,
        entries,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to parse Table of Specifications (TOS).';
      res.status(400).json({ error: message });
    }
  });

  // Serve Vite middlewares in development or static dist in production
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SUKOD Portal server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

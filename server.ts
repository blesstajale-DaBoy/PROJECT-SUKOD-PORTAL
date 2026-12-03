import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import mammoth from 'mammoth';
import nodemailer from 'nodemailer';
import * as XLSX from 'xlsx';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  extractDocxTextFromBuffer,
  parseQuestionnaireTextLocally,
  parseTOSTextLocally,
} from './src/utils/documentParsers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_INITIAL_PASSWORD = 'bnhs2026';
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BYTES = 32;

function hashPasswordSecure(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEY_BYTES, 'sha256')
    .toString('hex');
  return `pbkdf2$${salt}$${derived}`;
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPasswordHash(
  password: string,
  storedHash?: string,
  fallbackPlain?: string
): boolean {
  if (typeof storedHash === 'string' && storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const derived = crypto.pbkdf2Sync(
        password,
        salt,
        PBKDF2_ITERATIONS,
        PBKDF2_KEY_BYTES,
        'sha256'
      );
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  if (typeof storedHash === 'string' && storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    try {
      const derived = crypto.scryptSync(password, salt, 64);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  const target =
    typeof fallbackPlain === 'string' && fallbackPlain.length > 0
      ? fallbackPlain
      : DEFAULT_INITIAL_PASSWORD;
  return safeEqualStrings(password, target);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 200;
}

async function sendPasswordChangedEmail(params: {
  toEmail: string;
  accountName: string;
  roleLabel: string;
  changedAtIso: string;
}): Promise<{ status: 'sent' | 'smtp_not_configured' | 'failed'; message: string }> {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const port = Number(process.env.SMTP_PORT) || 587;
  const from = process.env.SMTP_FROM?.trim() || user || 'noreply@barobonhs.edu.ph';

  if (!host || !user || !pass) {
    return {
      status: 'smtp_not_configured',
      message: `Password updated and synced. To deliver live emails automatically to ${params.toEmail}, configure SMTP_HOST, SMTP_USER, and SMTP_PASS in Settings > Secrets.`,
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });

    const formattedTime = new Date(params.changedAtIso).toLocaleString('en-PH', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    const safeName = escapeHtml(params.accountName);
    const safeRole = escapeHtml(params.roleLabel);
    const safeEmail = escapeHtml(params.toEmail);
    const safeTime = escapeHtml(formattedTime);

    await transporter.sendMail({
      from: `"SUKOD Portal — Barobo NHS" <${from}>`,
      to: params.toEmail,
      subject: 'SUKOD Portal — Password Changed Confirmation',
      text: [
        `Hello ${params.accountName},`,
        '',
        'Your SUKOD Portal password at Barobo National High School was successfully changed.',
        `Account Role: ${params.roleLabel}`,
        `Registered Email: ${params.toEmail}`,
        `Date & Time: ${formattedTime}`,
        '',
        'If you did not authorize this change, please contact the Barobo NHS Super Admin immediately.',
        '',
        'Barobo National High School · SUKOD Assessment & Academic Performance Monitoring Tool',
      ].join('\n'),
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e7e5e4; border-radius: 8px; overflow: hidden;">
          <div style="background: #661224; color: #ffffff; padding: 18px 22px;">
            <h2 style="margin: 0; font-size: 16px;">SUKOD Portal — Password Updated</h2>
            <p style="margin: 4px 0 0; font-size: 12px; color: #fbf1d6;">Barobo National High School</p>
          </div>
          <div style="padding: 20px 22px; color: #1c1917; font-size: 13px; line-height: 1.6;">
            <p>Hello <strong>${safeName}</strong>,</p>
            <p>Your SUKOD Portal password has been successfully updated.</p>
            <div style="background: #faf8f8; border: 1px solid #e7e5e4; border-radius: 6px; padding: 12px 14px; margin: 14px 0;">
              <div><strong>Account Role:</strong> ${safeRole}</div>
              <div><strong>Email:</strong> ${safeEmail}</div>
              <div><strong>Updated On:</strong> ${safeTime}</div>
            </div>
            <p style="color: #57534e; font-size: 12px;">If you did not make this change, please contact your School Principal / Super Admin immediately.</p>
          </div>
        </div>
      `,
    });

    return {
      status: 'sent',
      message: `Password updated and confirmation email automatically sent to ${params.toEmail}.`,
    };
  } catch (err) {
    console.error('SMTP email dispatch error:', err instanceof Error ? err.message : err);
    return {
      status: 'failed',
      message: `Password updated and synced, but email delivery to ${params.toEmail} failed. Please verify your SMTP settings in Settings > Secrets.`,
    };
  }
}

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_BYTES = 18 * 1024 * 1024; // 18 MB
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

function normalizeGoogleInputUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(?:docs|drive)\.google\.com\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function resolveGoogleDownloadUrl(
  rawUrl: string,
  preferFormat: 'excel' | 'text' | 'raw'
): {
  downloadUrl: string;
  fallbackUrls: string[];
  fileId: string;
  inferredName: string;
  kind: 'sheets' | 'docs' | 'slides' | 'drive';
} {
  let parsed: URL;
  try {
    parsed = new URL(normalizeGoogleInputUrl(rawUrl));
  } catch {
    throw new Error('Please paste a valid Google Drive, Google Docs, or Google Sheets URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS Google links are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host !== 'docs.google.com' &&
    host !== 'drive.google.com' &&
    host !== 'drive.usercontent.google.com'
  ) {
    throw new Error(
      'Only links from docs.google.com or drive.google.com are allowed.'
    );
  }

  // Extract Google file ID safely (handles /d/ID, /u/0/d/ID, /file/d/ID, ?id=ID)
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
    const fmt = preferFormat === 'text' ? 'xlsx' : 'xlsx';
    const gid = parsed.searchParams.get('gid') || parsed.hash.match(/gid=(\d+)/)?.[1];
    const gidSuffix = gid ? `&gid=${gid}` : '';
    return {
      downloadUrl: `https://docs.google.com/spreadsheets/d/${fileId}/export?format=${fmt}${gidSuffix}`,
      fallbackUrls: [
        `https://docs.google.com/spreadsheets/d/${fileId}/export?format=csv${gidSuffix}`,
      ],
      fileId,
      inferredName: `Google_Sheet_${fileId.slice(0, 8)}.${fmt}`,
      kind: 'sheets',
    };
  }

  if (host === 'docs.google.com' && parsed.pathname.includes('/document/')) {
    return {
      downloadUrl: `https://docs.google.com/document/d/${fileId}/export?format=txt`,
      fallbackUrls: [
        `https://docs.google.com/document/d/${fileId}/export?format=docx`,
      ],
      fileId,
      inferredName: `Google_Doc_${fileId.slice(0, 8)}.txt`,
      kind: 'docs',
    };
  }

  if (host === 'docs.google.com' && parsed.pathname.includes('/presentation/')) {
    return {
      downloadUrl: `https://docs.google.com/presentation/d/${fileId}/export/txt`,
      fallbackUrls: [
        `https://docs.google.com/presentation/d/${fileId}/export/pdf`,
      ],
      fileId,
      inferredName: `Google_Slides_${fileId.slice(0, 8)}.txt`,
      kind: 'slides',
    };
  }

  // Standard Google Drive file link:
  // Use drive.usercontent.google.com with confirm=t to bypass virus-scan HTML interstitial,
  // and provide native Google Docs / Sheets export fallbacks if the Drive file is a Docs/Sheets item!
  return {
    downloadUrl: `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`,
    fallbackUrls: [
      `https://drive.google.com/uc?export=download&confirm=t&id=${fileId}`,
      `https://docs.google.com/document/d/${fileId}/export?format=txt`,
      `https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx`,
    ],
    fileId,
    inferredName: `Google_Drive_${fileId.slice(0, 8)}`,
    kind: 'drive',
  };
}

async function fetchSingleGoogleUrl(
  startUrl: string,
  inferredName: string
): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  let currentUrl = startUrl;
  let response: globalThis.Response | null = null;

  for (let hop = 0; hop < 8; hop++) {
    const checkUrl = new URL(currentUrl);
    if (checkUrl.protocol !== 'https:' || !isAllowedGoogleRedirectHost(checkUrl.hostname)) {
      throw new Error('Blocked redirect to a non-Google host.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
      response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; SUKOD-Portal/1.0; +https://barobonhs.edu.ph)',
          Accept: '*/*',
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
      `HTTP ${response?.status ?? 'network error'}`
    );
  }

  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  if (contentType.includes('text/html')) {
    const htmlBody = await response.text();
    // Check for Google Drive virus-scan download confirm form
    const actionMatch = htmlBody.match(/action="(https:\/\/drive\.usercontent\.google\.com\/download[^"]*)"/i);
    if (actionMatch?.[1]) {
      const confirmUrl = new URL(actionMatch[1].replace(/&amp;/g, '&'));
      const hiddenRegex = /<input[^>]+type="hidden"[^>]+name="([^"]+)"[^>]+value="([^"]*)"/gi;
      let hm: RegExpExecArray | null;
      while ((hm = hiddenRegex.exec(htmlBody)) !== null) {
        confirmUrl.searchParams.set(hm[1], hm[2]);
      }
      return fetchSingleGoogleUrl(confirmUrl.toString(), inferredName);
    }
    throw new Error('HTML_ACCESS_PAGE');
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 18 MB limit.');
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

async function fetchValidatedGoogleFile(
  rawUrl: string,
  preferFormat: 'excel' | 'text' | 'raw'
): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  const { downloadUrl, fallbackUrls, inferredName } = resolveGoogleDownloadUrl(
    rawUrl,
    preferFormat
  );

  const candidates = [downloadUrl, ...fallbackUrls];
  let lastError: unknown = null;

  for (const candidateUrl of candidates) {
    try {
      const result = await fetchSingleGoogleUrl(candidateUrl, inferredName);
      if (result.buffer.byteLength > 0) {
        return result;
      }
    } catch (err) {
      lastError = err;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : '';
  if (msg === 'HTML_ACCESS_PAGE') {
    throw new Error(
      'Google returned a sign-in or access-denied page instead of the file. Please set the Google Drive / Docs / Sheets sharing permission to "Anyone with the link can view".'
    );
  }
  throw new Error(
    `Could not download file from Google link (${msg || 'access denied'}). Make sure link sharing is set to "Anyone with the link can view".`
  );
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

function safeParseGeminiJson<T>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new Error('The AI document parser returned an empty response. Please try again.');
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error(
      'Could not structure the document content into valid JSON. Try uploading a .docx, .xlsx, or clear PDF file.'
    );
  }
}

function extractExcelBufferToText(buffer: Buffer): string {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const parts: string[] = [];
  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    const lines = rows
      .map((row) =>
        row
          .map((cell) => String(cell ?? '').replace(/\s+/g, ' ').trim())
          .join('\t')
          .trim()
      )
      .filter(Boolean);
    if (lines.length > 0) {
      parts.push(lines.join('\n'));
    }
  }
  return parts.join('\n\n').trim();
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

  if (payload.textContent && payload.textContent.trim()) {
    return {
      extractedText: payload.textContent.trim(),
      resolvedFileName,
    };
  }

  if (payload.googleUrl && payload.googleUrl.trim()) {
    const fetched = await fetchValidatedGoogleFile(payload.googleUrl, 'text');
    buffer = fetched.buffer;
    mimeType = fetched.mimeType.toLowerCase();
    resolvedFileName = fetched.fileName;
  } else if (payload.fileBase64) {
    buffer = Buffer.from(payload.fileBase64, 'base64');
    if (buffer.byteLength > MAX_UPLOAD_BYTES) {
      throw new Error('Uploaded file exceeds 18 MB limit.');
    }
  }

  if (!buffer) {
    throw new Error('Please upload a file or paste a Google Drive / Docs / Sheets link.');
  }

  const lowerName = resolvedFileName.toLowerCase();
  const isZipArchive =
    buffer.byteLength >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  const isPdfMagic =
    buffer.byteLength >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const isPngMagic =
    buffer.byteLength >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isJpegMagic =
    buffer.byteLength >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  const isOleSpreadsheet =
    buffer.byteLength >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  // Detect ZIP-based Office formats accurately even when Google Drive omits file extensions
  const zipSignatureProbe = isZipArchive
    ? buffer.subarray(0, Math.min(buffer.byteLength, 65536)).toString('latin1')
    : '';
  const looksLikeDocx =
    lowerName.endsWith('.docx') ||
    mimeType.includes('wordprocessingml.document') ||
    (isZipArchive && zipSignatureProbe.includes('word/'));
  const looksLikeXlsx =
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    mimeType.includes('spreadsheetml') ||
    mimeType.includes('ms-excel') ||
    (isZipArchive && zipSignatureProbe.includes('xl/')) ||
    (isOleSpreadsheet && (lowerName.endsWith('.xls') || mimeType.includes('excel')));

  // Excel spreadsheet extraction (.xlsx / .xls)
  if (looksLikeXlsx) {
    const sheetText = extractExcelBufferToText(buffer);
    if (sheetText) {
      return {
        extractedText: sheetText,
        resolvedFileName,
      };
    }
  }

  // DOCX extraction preserving Word auto-numbered lists (1., 2., 3. / A., B., C., D.) with mammoth fallback
  if (looksLikeDocx) {
    try {
      const ab = buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength
      ) as ArrayBuffer;
      const numberedText = await extractDocxTextFromBuffer(ab);
      if (numberedText && numberedText.length > 20) {
        return {
          extractedText: numberedText,
          resolvedFileName,
        };
      }
    } catch {
      // Fall back to mammoth below
    }
    const { value } = await mammoth.extractRawText({ buffer });
    return {
      extractedText: value.trim(),
      resolvedFileName,
    };
  }

  // PDF or Image -> send directly as multimodal inlineData to Gemini
  if (
    isPdfMagic ||
    mimeType === 'application/pdf' ||
    lowerName.endsWith('.pdf') ||
    isPngMagic ||
    isJpegMagic ||
    mimeType.startsWith('image/')
  ) {
    const safeMime =
      isPdfMagic || lowerName.endsWith('.pdf')
        ? 'application/pdf'
        : isPngMagic
        ? 'image/png'
        : isJpegMagic
        ? 'image/jpeg'
        : mimeType || 'image/png';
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

  // Fallback: attempt UTF-8 text decode
  return {
    extractedText: buffer.toString('utf-8').trim(),
    resolvedFileName,
  };
}

async function createServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '25mb' }));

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

  // 0b. Server-side salted PBKDF2-SHA256 password hashing for new accounts
  app.post('/api/auth/hash-password', (req: Request, res: Response) => {
    const { password } = req.body as { password?: unknown };
    if (typeof password !== 'string' || password.trim().length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    res.json({
      passwordHash: hashPasswordSecure(password),
      passwordUpdatedAt: new Date().toISOString(),
    });
  });

  // 0c. Server-side password verification for account login
  app.post('/api/auth/verify-password', (req: Request, res: Response) => {
    const { password, passwordHash, fallbackPlain } = req.body as {
      password?: unknown;
      passwordHash?: unknown;
      fallbackPlain?: unknown;
    };
    if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
      res.status(400).json({ valid: false, error: 'Please enter your password.' });
      return;
    }
    const valid = verifyPasswordHash(
      password,
      typeof passwordHash === 'string' ? passwordHash : undefined,
      typeof fallbackPlain === 'string' ? fallbackPlain : undefined
    );
    res.json({ valid });
  });

  // 0d. Change Password + Automatic Email Notification
  app.post('/api/auth/change-password', async (req: Request, res: Response) => {
    const {
      accountName,
      email,
      roleLabel,
      currentPassword,
      existingPasswordHash,
      existingPlainPassword,
      newPassword,
    } = req.body as {
      accountName?: unknown;
      email?: unknown;
      roleLabel?: unknown;
      currentPassword?: unknown;
      existingPasswordHash?: unknown;
      existingPlainPassword?: unknown;
      newPassword?: unknown;
    };

    if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
      res.status(400).json({ error: 'Please enter your current password.' });
      return;
    }
    if (
      typeof newPassword !== 'string' ||
      newPassword.trim().length < 6 ||
      newPassword.length > 128
    ) {
      res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      return;
    }
    if (typeof email !== 'string' || !isValidEmailAddress(email.trim())) {
      res.status(400).json({ error: 'Please enter a valid email address for notification.' });
      return;
    }

    const currentValid = verifyPasswordHash(
      currentPassword,
      typeof existingPasswordHash === 'string' ? existingPasswordHash : undefined,
      typeof existingPlainPassword === 'string' ? existingPlainPassword : undefined
    );
    if (!currentValid) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const passwordHash = hashPasswordSecure(newPassword);
    const changedAt = new Date().toISOString();
    const cleanEmail = email.trim();
    const cleanName =
      typeof accountName === 'string' && accountName.trim()
        ? accountName.trim().slice(0, 120)
        : 'SUKOD Portal User';
    const cleanRole =
      typeof roleLabel === 'string' && roleLabel.trim()
        ? roleLabel.trim().slice(0, 120)
        : 'Portal Account';

    const emailResult = await sendPasswordChangedEmail({
      toEmail: cleanEmail,
      accountName: cleanName,
      roleLabel: cleanRole,
      changedAtIso: changedAt,
    });

    res.json({
      ok: true,
      passwordHash,
      passwordUpdatedAt: changedAt,
      emailStatus: emailResult.status,
      emailMessage: emailResult.message,
    });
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

      // Fast deterministic path for clean structured text (Google Docs, DOCX, XLSX, TXT) — responds in < 50ms
      if (prepared.extractedText) {
        const fastQuestions = parseQuestionnaireTextLocally(
          prepared.extractedText,
          (tosEntries || []).map((t, i) => ({
            id: `tos-hint-${i}`,
            competencyCode: t.competencyCode || '',
            competency: t.competency,
            itemNumbers: t.itemNumbers,
            cognitiveLevel: 'Understanding',
          }))
        );
        const hasRealChoices = fastQuestions.some(
          (q) => q.choices.A !== 'Option A' && q.choices.B !== 'Option B'
        );
        if (fastQuestions.length >= 1 && hasRealChoices) {
          res.json({
            fileName: prepared.resolvedFileName,
            questions: fastQuestions,
            mode: 'instant',
          });
          return;
        }
      }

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
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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

      const parsed = safeParseGeminiJson<{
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
      }>(response.text);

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

      // Fast deterministic path for structured TOS text / spreadsheets — responds in < 50ms
      if (prepared.extractedText) {
        const fastEntries = parseTOSTextLocally(prepared.extractedText);
        if (fastEntries.length > 0) {
          res.json({
            fileName: prepared.resolvedFileName,
            entries: fastEntries,
            mode: 'instant',
          });
          return;
        }
      }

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
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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

      const parsed = safeParseGeminiJson<{
        entries?: Array<{
          competencyCode?: string;
          competency: string;
          itemNumbers: number[];
          cognitiveLevel?: string;
        }>;
      }>(response.text);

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

  // Always return JSON for unmatched /api/* routes (never fall through to HTML)
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Express JSON error middleware (e.g., 413 Payload Too Large or malformed JSON body)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const type =
      typeof err === 'object' &&
      err !== null &&
      'type' in err &&
      typeof (err as { type?: unknown }).type === 'string'
        ? (err as { type: string }).type
        : '';
    if (status === 413 || type === 'entity.too.large') {
      res.status(413).json({
        error:
          'Uploaded file is too large (exceeds 18 MB limit). Please upload a smaller file or convert it to .docx / .xlsx.',
      });
      return;
    }
    const message =
      err instanceof Error ? err.message : 'Unexpected server error while processing request.';
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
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
    process.env.VITE_CONFIG_NATIVE_IGNORE_WARNING ??= 'true';
    process.env.DISABLE_HMR ??= 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Preserve Vite's client helpers (CSS updateStyle, createHotContext) while
    // skipping the HMR WebSocket connect call that fails behind the preview proxy.
    app.get('/@vite/client', async (req, res, next) => {
      try {
        const result = await vite.transformRequest(req.originalUrl);
        if (!result) {
          next();
          return;
        }
        const code = result.code.replace(
          /transport\.connect\(createHMRHandler\([^)]*\)\);/g,
          '/* HMR WebSocket disabled */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(code);
      } catch {
        next();
      }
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

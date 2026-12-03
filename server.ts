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
  'sheets.google.com',
]);

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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
  if (/^(?:docs|drive|sheets)\.google\.com\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function decodeHtmlEntitiesBasic(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function extractReadableTextFromGoogleHtml(html: string): string {
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const body = bodyMatch ? bodyMatch[1] : html;
  const cleaned = body
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<\/(td|th)>/gi, '\t')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h1|h2|h3|h4|h5|h6|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const decoded = decodeHtmlEntitiesBasic(cleaned);
  return decoded
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \f\v]+/g, ' ').replace(/\t+/g, '\t').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function looksLikeGoogleSignInOrErrorHtml(html: string, finalUrl: string): boolean {
  const lowerUrl = finalUrl.toLowerCase();
  if (
    lowerUrl.includes('accounts.google.com') ||
    lowerUrl.includes('/servicelogin') ||
    lowerUrl.includes('/v3/signin')
  ) {
    return true;
  }
  const lower = html.slice(0, 12000).toLowerCase();
  if (
    lower.includes('accounts.google.com/servicelogin') ||
    lower.includes('name="identifier"') ||
    lower.includes('request access') ||
    lower.includes('you need access') ||
    lower.includes('sign in to continue to google') ||
    lower.includes('sorry, the file you have requested does not exist') ||
    lower.includes('google drive - access denied')
  ) {
    return true;
  }
  return false;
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
    host !== 'drive.usercontent.google.com' &&
    host !== 'sheets.google.com'
  ) {
    throw new Error(
      'Only links from docs.google.com or drive.google.com are allowed.'
    );
  }

  // Handle "Publish to the web" Google Sheets / Docs links (/d/e/2PACX-...)
  const pubMatch = parsed.pathname.match(/\/(spreadsheets|document)\/d\/e\/([a-zA-Z0-9_-]+)/);
  if (pubMatch) {
    const docType = pubMatch[1];
    const pubId = pubMatch[2];
    const gid = parsed.searchParams.get('gid') || parsed.hash.match(/gid=(\d+)/)?.[1];
    const gidSuffix = gid ? `&gid=${gid}` : '';
    if (docType === 'spreadsheets') {
      return {
        downloadUrl: `https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=xlsx${gidSuffix}`,
        fallbackUrls: [
          `https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=csv${gidSuffix}`,
          `https://docs.google.com/spreadsheets/d/e/${pubId}/pubhtml${gid ? `?gid=${gid}&single=true` : ''}`,
        ],
        fileId: pubId,
        inferredName: `Google_Sheet_${pubId.slice(0, 8)}.xlsx`,
        kind: 'sheets',
      };
    }
    return {
      downloadUrl: `https://docs.google.com/document/d/e/${pubId}/pub`,
      fallbackUrls: [],
      fileId: pubId,
      inferredName: `Google_Doc_${pubId.slice(0, 8)}.txt`,
      kind: 'docs',
    };
  }

  // Extract Google file ID safely (handles /d/ID, /u/0/d/ID, /file/d/ID, /open?id=ID, ?id=ID)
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

  // Preserve Google Workspace resourcekey when present (required for older/Workspace shared files!)
  const resourceKey = parsed.searchParams.get('resourcekey') || parsed.searchParams.get('resourceKey') || '';
  const rkParam = resourceKey ? `&resourcekey=${encodeURIComponent(resourceKey)}` : '';
  const rkQuery = resourceKey ? `?resourcekey=${encodeURIComponent(resourceKey)}` : '';

  if (
    (host === 'docs.google.com' || host === 'sheets.google.com') &&
    parsed.pathname.includes('/spreadsheets/')
  ) {
    const gid = parsed.searchParams.get('gid') || parsed.hash.match(/gid=(\d+)/)?.[1];
    const gidSuffix = gid ? `&gid=${gid}` : '';
    return {
      downloadUrl: `https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx${gidSuffix}${rkParam}`,
      fallbackUrls: [
        `https://docs.google.com/spreadsheets/d/${fileId}/export?format=csv${gidSuffix}${rkParam}`,
        `https://docs.google.com/spreadsheets/d/${fileId}/gviz/tq?tqx=out:csv${gidSuffix}${rkParam}`,
        `https://docs.google.com/spreadsheets/d/${fileId}/htmlview${rkQuery}`,
      ],
      fileId,
      inferredName: `Google_Sheet_${fileId.slice(0, 8)}.xlsx`,
      kind: 'sheets',
    };
  }

  if (host === 'docs.google.com' && parsed.pathname.includes('/document/')) {
    return {
      downloadUrl: `https://docs.google.com/document/d/${fileId}/export?format=txt${rkParam}`,
      fallbackUrls: [
        `https://docs.google.com/document/d/${fileId}/export?format=docx${rkParam}`,
        `https://docs.google.com/document/d/${fileId}/export?format=html${rkParam}`,
        `https://docs.google.com/document/d/${fileId}/mobilebasic${rkQuery}`,
        `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t${rkParam}`,
      ],
      fileId,
      inferredName: `Google_Doc_${fileId.slice(0, 8)}.txt`,
      kind: 'docs',
    };
  }

  if (host === 'docs.google.com' && parsed.pathname.includes('/presentation/')) {
    return {
      downloadUrl: `https://docs.google.com/presentation/d/${fileId}/export/txt${rkQuery}`,
      fallbackUrls: [
        `https://docs.google.com/presentation/d/${fileId}/export/pdf${rkQuery}`,
      ],
      fileId,
      inferredName: `Google_Slides_${fileId.slice(0, 8)}.txt`,
      kind: 'slides',
    };
  }

  // Standard Google Drive file link (supports PDF, DOCX, XLSX, images, and native Google Docs/Sheets):
  const excelFirst = preferFormat === 'excel';
  return {
    downloadUrl: excelFirst
      ? `https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx${rkParam}`
      : `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t${rkParam}`,
    fallbackUrls: excelFirst
      ? [
          `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t${rkParam}`,
          `https://drive.google.com/uc?export=download&confirm=t&id=${fileId}${rkParam}`,
          `https://docs.google.com/spreadsheets/d/${fileId}/gviz/tq?tqx=out:csv${rkParam}`,
        ]
      : [
          `https://drive.google.com/uc?export=download&confirm=t&id=${fileId}${rkParam}`,
          `https://docs.google.com/document/d/${fileId}/export?format=txt${rkParam}`,
          `https://docs.google.com/document/d/${fileId}/export?format=docx${rkParam}`,
          `https://docs.google.com/document/d/${fileId}/mobilebasic${rkQuery}`,
          `https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx${rkParam}`,
          `https://docs.google.com/spreadsheets/d/${fileId}/gviz/tq?tqx=out:csv${rkParam}`,
          `https://docs.google.com/presentation/d/${fileId}/export/txt${rkQuery}`,
        ],
    fileId,
    inferredName: `Google_Drive_${fileId.slice(0, 8)}`,
    kind: 'drive',
  };
}

function parseGoogleDriveConfirmUrl(htmlBody: string, baseUrl: string): string | null {
  // Pattern 1: Form pointing to drive.usercontent.google.com/download or /download
  const formMatch = htmlBody.match(/<form[^>]+action="([^"]*download[^"]*)"[^>]*>([\s\S]*?)<\/form>/i);
  if (formMatch?.[1]) {
    try {
      const actionUrl = new URL(formMatch[1].replace(/&amp;/g, '&'), baseUrl);
      const inputTags = formMatch[2].match(/<input\b[^>]*>/gi) || [];
      for (const tag of inputTags) {
        const nameMatch = tag.match(/\bname="([^"]+)"/i);
        const valueMatch = tag.match(/\bvalue="([^"]*)"/i);
        if (nameMatch?.[1]) {
          actionUrl.searchParams.set(nameMatch[1], decodeHtmlEntitiesBasic(valueMatch?.[1] || ''));
        }
      }
      return actionUrl.toString();
    } catch {
      // Continue to Pattern 2
    }
  }

  // Pattern 2: Direct confirm download anchor link (uc-download-link or confirm=...)
  const linkMatch =
    htmlBody.match(/id="uc-download-link"[^>]+href="([^"]+)"/i) ||
    htmlBody.match(/href="([^"]*(?:export=download|\/download\?)[^"]*confirm=[^"]+)"/i);
  if (linkMatch?.[1]) {
    try {
      return new URL(linkMatch[1].replace(/&amp;/g, '&'), baseUrl).toString();
    } catch {
      return null;
    }
  }

  return null;
}

async function fetchSingleGoogleUrl(
  startUrl: string,
  inferredName: string,
  depth = 0
): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  if (depth > 2) {
    throw new Error('Too many Google Drive confirmation redirects.');
  }
  let currentUrl = startUrl;
  let response: globalThis.Response | null = null;
  const cookieJar = new Map<string, string>();

  for (let hop = 0; hop < 10; hop++) {
    const checkUrl = new URL(currentUrl);
    if (checkUrl.protocol !== 'https:' || !isAllowedGoogleRedirectHost(checkUrl.hostname)) {
      throw new Error('Blocked redirect to a non-Google host.');
    }

    const cookieHeader = Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
      });
    } finally {
      clearTimeout(timer);
    }

    // Collect Set-Cookie values across redirect hops (required for Google Drive confirm flows)
    const setCookies =
      typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie()
        : response.headers.get('set-cookie')
        ? [response.headers.get('set-cookie')!]
        : [];
    for (const rawCookie of setCookies) {
      const pair = rawCookie.split(';')[0]?.trim();
      const eqIdx = pair?.indexOf('=') ?? -1;
      if (pair && eqIdx > 0) {
        cookieJar.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
      }
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('Invalid redirect from Google Drive.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      if (nextUrl.toLowerCase().includes('accounts.google.com')) {
        throw new Error('HTML_ACCESS_PAGE');
      }
      currentUrl = nextUrl;
      continue;
    }

    break;
  }

  if (!response || !response.ok) {
    throw new Error(`HTTP ${response?.status ?? 'network error'}`);
  }

  const contentType = response.headers.get('content-type') || 'application/octet-stream';
  if (contentType.toLowerCase().includes('text/html')) {
    const htmlBody = await response.text();
    // 1. Check for Google Drive virus-scan / large-file confirmation page
    const confirmUrl = parseGoogleDriveConfirmUrl(htmlBody, currentUrl);
    if (confirmUrl) {
      return fetchSingleGoogleUrl(confirmUrl, inferredName, depth + 1);
    }

    // 2. Reject actual Google sign-in / access-denied / not-found pages
    if (looksLikeGoogleSignInOrErrorHtml(htmlBody, currentUrl)) {
      throw new Error('HTML_ACCESS_PAGE');
    }

    // 3. For Google Docs mobilebasic / export?format=html / pub / Sheets htmlview, extract clean text!
    const isReadableGoogleHtml =
      currentUrl.includes('/mobilebasic') ||
      currentUrl.includes('format=html') ||
      currentUrl.includes('/htmlview') ||
      currentUrl.includes('/pub');
    if (isReadableGoogleHtml) {
      const readableText = extractReadableTextFromGoogleHtml(htmlBody);
      if (readableText.length >= 25) {
        return {
          buffer: Buffer.from(readableText, 'utf-8'),
          mimeType: 'text/plain',
          fileName: inferredName.replace(/\.(xlsx|html)$/i, '.txt'),
        };
      }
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
      'Google returned a sign-in or restricted-access page. If your Google account is managed by a school/DepEd domain, confirm that external sharing is allowed and "Anyone with the link" (Viewer or Editor) is enabled — or download the file and upload via Local File.'
    );
  }
  throw new Error(
    `Could not download file from Google link (${msg || 'access denied'}). Make sure link sharing is set to "Anyone with the link" (Viewer or Editor).`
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
  app.use(express.text({ type: 'text/plain', limit: '25mb' }));

  // ==================== REAL-TIME WORKSPACE AUTO-SYNC ENGINE ====================
  const WORKSPACE_STATE_FILE = path.resolve(__dirname, '.sukod-workspace-state.json');

  interface StoredWorkspaceEnvelope {
    initialized: boolean;
    revision: number;
    updatedAt: string;
    updatedByClientId: string;
    fingerprint: string;
    payload: {
      schoolName?: string;
      schoolYear: string;
      accounts: unknown[];
      students: unknown[];
      assessments: unknown[];
      examPackages: unknown[];
      schedules: unknown[];
      activityLogs: unknown[];
      retakeRequests: unknown[];
    } | null;
  }

  const sseSyncClients = new Set<{ res: Response; clientId: string }>();

  function loadPersistedWorkspaceEnvelope(): StoredWorkspaceEnvelope {
    try {
      if (fs.existsSync(WORKSPACE_STATE_FILE)) {
        const raw = fs.readFileSync(WORKSPACE_STATE_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<StoredWorkspaceEnvelope>;
        if (
          parsed &&
          parsed.initialized &&
          parsed.payload &&
          Array.isArray(parsed.payload.accounts) &&
          Array.isArray(parsed.payload.assessments)
        ) {
          return {
            initialized: true,
            revision: typeof parsed.revision === 'number' && parsed.revision > 0 ? parsed.revision : 1,
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
            updatedByClientId:
              typeof parsed.updatedByClientId === 'string' ? parsed.updatedByClientId : 'server',
            fingerprint: typeof parsed.fingerprint === 'string' ? parsed.fingerprint : '',
            payload: parsed.payload,
          };
        }
      }
    } catch (err) {
      console.error('Could not load saved workspace snapshot:', err instanceof Error ? err.message : err);
    }
    return {
      initialized: false,
      revision: 0,
      updatedAt: '',
      updatedByClientId: '',
      fingerprint: '',
      payload: null,
    };
  }

  let liveWorkspaceEnvelope: StoredWorkspaceEnvelope = loadPersistedWorkspaceEnvelope();

  function saveWorkspaceEnvelopeToDisk(envelope: StoredWorkspaceEnvelope): void {
    try {
      const tmpFile = `${WORKSPACE_STATE_FILE}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(envelope), 'utf-8');
      fs.renameSync(tmpFile, WORKSPACE_STATE_FILE);
    } catch (err) {
      console.error('Failed to persist workspace snapshot:', err instanceof Error ? err.message : err);
    }
  }

  function validateWorkspacePayload(raw: unknown): StoredWorkspaceEnvelope['payload'] | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (
      typeof obj.schoolYear !== 'string' ||
      obj.schoolYear.trim().length < 2 ||
      obj.schoolYear.length > 64 ||
      !Array.isArray(obj.accounts) ||
      !Array.isArray(obj.students) ||
      !Array.isArray(obj.assessments) ||
      !Array.isArray(obj.examPackages) ||
      !Array.isArray(obj.schedules) ||
      !Array.isArray(obj.activityLogs) ||
      !Array.isArray(obj.retakeRequests)
    ) {
      return null;
    }
    const cleanSchoolName =
      typeof obj.schoolName === 'string' && obj.schoolName.trim().length >= 2
        ? obj.schoolName.trim().slice(0, 140)
        : 'Barobo National High School';
    return {
      schoolName: cleanSchoolName,
      schoolYear: obj.schoolYear.trim(),
      accounts: obj.accounts,
      students: obj.students,
      assessments: obj.assessments,
      examPackages: obj.examPackages,
      schedules: obj.schedules,
      activityLogs: obj.activityLogs,
      retakeRequests: obj.retakeRequests,
    };
  }

  function commitAndBroadcastWorkspace(
    rawPayload: unknown,
    clientIdRaw: unknown,
    fingerprintRaw: unknown
  ): { ok: true; revision: number; updatedAt: string; changed: boolean } | { ok: false; error: string } {
    const validated = validateWorkspacePayload(rawPayload);
    if (!validated) {
      return { ok: false, error: 'Invalid workspace snapshot payload.' };
    }
    const serializedPayload = JSON.stringify(validated);
    if (Buffer.byteLength(serializedPayload, 'utf-8') > MAX_UPLOAD_BYTES) {
      return { ok: false, error: 'Workspace snapshot exceeds maximum sync payload size.' };
    }
    const clientId =
      typeof clientIdRaw === 'string' && clientIdRaw.trim()
        ? clientIdRaw.trim().slice(0, 80)
        : 'anonymous-tab';
    const fingerprint =
      typeof fingerprintRaw === 'string' && fingerprintRaw.trim()
        ? fingerprintRaw.trim().slice(0, 128)
        : crypto.createHash('sha256').update(serializedPayload).digest('hex');

    // No-op skip if identical to already-committed snapshot
    if (liveWorkspaceEnvelope.initialized && liveWorkspaceEnvelope.fingerprint === fingerprint) {
      return {
        ok: true,
        revision: liveWorkspaceEnvelope.revision,
        updatedAt: liveWorkspaceEnvelope.updatedAt,
        changed: false,
      };
    }

    const nextRevision = liveWorkspaceEnvelope.revision + 1;
    const nowIso = new Date().toISOString();
    liveWorkspaceEnvelope = {
      initialized: true,
      revision: nextRevision,
      updatedAt: nowIso,
      updatedByClientId: clientId,
      fingerprint,
      payload: validated,
    };

    saveWorkspaceEnvelopeToDisk(liveWorkspaceEnvelope);

    const broadcastPacket = `data: ${JSON.stringify({
      type: 'workspace_update',
      revision: nextRevision,
      updatedAt: nowIso,
      clientId,
      fingerprint,
      payload: validated,
    })}\n\n`;

    for (const subscriber of sseSyncClients) {
      if (subscriber.clientId === clientId) continue;
      if (subscriber.res.writableEnded) {
        sseSyncClients.delete(subscriber);
        continue;
      }
      try {
        subscriber.res.write(broadcastPacket);
      } catch {
        sseSyncClients.delete(subscriber);
      }
    }

    return { ok: true, revision: nextRevision, updatedAt: nowIso, changed: true };
  }

  app.get('/api/workspace/state', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      initialized: liveWorkspaceEnvelope.initialized,
      revision: liveWorkspaceEnvelope.revision,
      updatedAt: liveWorkspaceEnvelope.updatedAt,
      updatedByClientId: liveWorkspaceEnvelope.updatedByClientId,
      fingerprint: liveWorkspaceEnvelope.fingerprint,
      payload: liveWorkspaceEnvelope.payload,
    });
  });

  app.put('/api/workspace/state', (req: Request, res: Response) => {
    const body = req.body as {
      clientId?: unknown;
      fingerprint?: unknown;
      payload?: unknown;
    };
    const result = commitAndBroadcastWorkspace(body?.payload, body?.clientId, body?.fingerprint);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/workspace/beacon', (req: Request, res: Response) => {
    let parsed: { clientId?: unknown; fingerprint?: unknown; payload?: unknown } | null = null;
    if (typeof req.body === 'string') {
      try {
        parsed = JSON.parse(req.body) as {
          clientId?: unknown;
          fingerprint?: unknown;
          payload?: unknown;
        };
      } catch {
        parsed = null;
      }
    } else if (req.body && typeof req.body === 'object') {
      parsed = req.body as { clientId?: unknown; fingerprint?: unknown; payload?: unknown };
    }
    if (!parsed) {
      res.status(400).json({ error: 'Invalid beacon body.' });
      return;
    }
    const result = commitAndBroadcastWorkspace(parsed.payload, parsed.clientId, parsed.fingerprint);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.get('/api/workspace/stream', (req: Request, res: Response) => {
    const rawClientId = typeof req.query.clientId === 'string' ? req.query.clientId : '';
    const clientId = rawClientId.trim().slice(0, 80) || `client-${Date.now()}`;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const subscriber = { res, clientId };
    sseSyncClients.add(subscriber);

    res.write(
      `data: ${JSON.stringify({
        type: 'connected',
        revision: liveWorkspaceEnvelope.revision,
        updatedAt: liveWorkspaceEnvelope.updatedAt,
        fingerprint: liveWorkspaceEnvelope.fingerprint,
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(heartbeat);
        sseSyncClients.delete(subscriber);
        return;
      }
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        sseSyncClients.delete(subscriber);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseSyncClients.delete(subscriber);
    });
  });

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

  // 1. Fetch any public Google Docs / Sheets / Slides / Drive file via server (bypasses browser CORS)
  app.post('/api/fetch-google-file', async (req: Request, res: Response) => {
    try {
      const { googleUrl, preferFormat } = req.body as {
        googleUrl?: string;
        preferFormat?: 'excel' | 'text' | 'raw';
      };
      if (!googleUrl || typeof googleUrl !== 'string') {
        res.status(400).json({ error: 'Please provide a Google Drive, Docs, or Sheets URL.' });
        return;
      }
      const mode: 'excel' | 'text' | 'raw' =
        preferFormat === 'text' || preferFormat === 'raw' ? preferFormat : 'excel';
      const fetched = await fetchValidatedGoogleFile(googleUrl, mode);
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

  // Server-side LRU extraction cache (keyed by content hash or normalized Google File ID)
  interface ServerExtractionCacheEntry {
    payload: Record<string, unknown>;
    cachedAt: number;
  }
  const MAX_EXTRACTION_CACHE = 40;
  const EXTRACTION_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes
  const serverExtractionCache = new Map<string, ServerExtractionCacheEntry>();

  const normalizeGoogleCacheSignature = (rawUrl: string): string => {
    const trimmed = rawUrl.trim();
    const idMatch =
      trimmed.match(/\/d\/([a-zA-Z0-9_-]{15,})/) ||
      trimmed.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
    const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
    if (idMatch?.[1]) {
      return `glink:${idMatch[1]}${gidMatch?.[1] ? `:gid=${gidMatch[1]}` : ''}`;
    }
    return `url:${trimmed.toLowerCase()}`;
  };

  const buildExtractionCacheKey = (params: {
    kind: 'questionnaire' | 'tos';
    googleUrl?: string;
    fileBase64?: string;
    textContent?: string;
    inlineImages?: Array<{ mimeType: string; data: string }>;
    pageRangeLabel?: string;
  }): string | null => {
    const hasher = crypto.createHash('sha256');
    hasher.update(params.kind);
    hasher.update('|');
    if (params.googleUrl && params.googleUrl.trim()) {
      hasher.update(normalizeGoogleCacheSignature(params.googleUrl));
      return hasher.digest('hex');
    }
    if (Array.isArray(params.inlineImages) && params.inlineImages.length > 0) {
      hasher.update(`imgs:${params.inlineImages.length}:${params.pageRangeLabel || ''}|`);
      for (const img of params.inlineImages) {
        hasher.update(img.mimeType || 'image/jpeg');
        hasher.update(':');
        hasher.update(img.data || '');
        hasher.update('|');
      }
      return hasher.digest('hex');
    }
    if (params.textContent && params.textContent.trim()) {
      hasher.update('text:');
      hasher.update(params.textContent.trim());
      return hasher.digest('hex');
    }
    if (params.fileBase64 && params.fileBase64.trim()) {
      hasher.update('b64:');
      hasher.update(params.fileBase64);
      return hasher.digest('hex');
    }
    return null;
  };

  const getCachedServerExtraction = (key: string | null): Record<string, unknown> | null => {
    if (!key) return null;
    const hit = serverExtractionCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.cachedAt > EXTRACTION_CACHE_TTL_MS) {
      serverExtractionCache.delete(key);
      return null;
    }
    // Refresh LRU order
    serverExtractionCache.delete(key);
    serverExtractionCache.set(key, hit);
    return hit.payload;
  };

  const setCachedServerExtraction = (
    key: string | null,
    payload: Record<string, unknown>
  ): void => {
    if (!key) return;
    if (serverExtractionCache.has(key)) {
      serverExtractionCache.delete(key);
    }
    serverExtractionCache.set(key, { payload, cachedAt: Date.now() });
    while (serverExtractionCache.size > MAX_EXTRACTION_CACHE) {
      const oldestKey = serverExtractionCache.keys().next().value;
      if (oldestKey !== undefined) serverExtractionCache.delete(oldestKey);
      else break;
    }
  };

  // 2. Parse uploaded Test Questionnaire (Local File, Parallel PDF Page Chunks, or Google Link) -> Auto-generate Exam Questions
  app.post('/api/parse-questionnaire', async (req: Request, res: Response) => {
    const {
      fileBase64,
      mimeType,
      fileName,
      textContent,
      googleUrl,
      subjectHeader,
      tosEntries,
      inlineImages,
      pageRangeLabel,
      stream: wantStream,
    } = req.body as {
      fileBase64?: string;
      mimeType?: string;
      fileName?: string;
      textContent?: string;
      googleUrl?: string;
      subjectHeader?: string;
      tosEntries?: Array<{ competencyCode?: string; competency: string; itemNumbers: number[] }>;
      inlineImages?: Array<{ mimeType: string; data: string }>;
      pageRangeLabel?: string;
      stream?: boolean;
    };

    const sendSse = (payload: Record<string, unknown>) => {
      if (!wantStream || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    if (wantStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      sendSse({
        type: 'status',
        stage: 'reading',
        message: googleUrl
          ? 'Downloading file from Google link...'
          : pageRangeLabel
          ? `Scanning ${pageRangeLabel}...`
          : 'Reading uploaded document...',
      });
    }

    try {
      const validInlineImages = Array.isArray(inlineImages)
        ? inlineImages
            .filter((img) => img && typeof img.data === 'string' && img.data.length > 0)
            .slice(0, 6)
            .map((img) => ({
              mimeType:
                typeof img.mimeType === 'string' && img.mimeType.startsWith('image/')
                  ? img.mimeType
                  : 'image/jpeg',
              data: img.data,
            }))
        : [];

      const cacheKey = buildExtractionCacheKey({
        kind: 'questionnaire',
        googleUrl,
        fileBase64,
        textContent,
        inlineImages: validInlineImages,
        pageRangeLabel,
      });

      const cached = getCachedServerExtraction(cacheKey);
      if (cached) {
        const donePayload = { ...cached, mode: 'cache' };
        if (wantStream) {
          sendSse({ type: 'done', ...donePayload });
          res.end();
        } else {
          res.json(donePayload);
        }
        return;
      }

      let prepared: {
        extractedText?: string;
        inlinePart?: { inlineData: { mimeType: string; data: string } };
        resolvedFileName: string;
      };

      if (validInlineImages.length > 0) {
        prepared = {
          extractedText: '',
          resolvedFileName: fileName || 'Uploaded PDF',
        };
      } else {
        prepared = await prepareDocumentForGemini({
          fileBase64,
          mimeType,
          fileName,
          textContent,
          googleUrl,
        });
      }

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
          const donePayload = {
            fileName: prepared.resolvedFileName,
            questions: fastQuestions,
            mode: 'instant',
          };
          setCachedServerExtraction(cacheKey, donePayload);
          if (wantStream) {
            sendSse({ type: 'done', ...donePayload });
            res.end();
          } else {
            res.json(donePayload);
          }
          return;
        }
      }

      sendSse({
        type: 'status',
        stage: 'extracting',
        message: pageRangeLabel
          ? `Extracting exam questions from ${pageRangeLabel}...`
          : 'Reading document layout & extracting exam questions...',
      });

      const ai = getGeminiClient();

      const tosHint =
        Array.isArray(tosEntries) && tosEntries.length > 0
          ? `\nMap item numbers to matching competency from this TOS:\n${JSON.stringify(
              tosEntries.map((t) => ({
                code: t.competencyCode || '',
                comp: t.competency,
                items: t.itemNumbers,
              }))
            )}`
          : '';

      const pageRangeNote = pageRangeLabel
        ? `\nScope: You are viewing ${pageRangeLabel} of a multi-page questionnaire. Extract ONLY the numbered questions visible on these pages and preserve their exact printed item numbers (do NOT renumber starting from 1 unless item 1 is printed here).`
        : '';

      const promptText = `Extract ALL exam questions from this Test Questionnaire for "${
        subjectHeader || 'General Subject'
      }" as compact JSON.
Rules:
- Keep every numbered item in exact order (n = exact printed item number).
- Output keys: n (int), q (question text), a, b, c, d (4 choices; for True/False or Identification keep exact wording and supply clean options), k (correct answer letter "A"|"B"|"C"|"D" from answer key or solved accurately), lc (short learning competency or empty string if none).${pageRangeNote}${tosHint}
${prepared.extractedText ? `\n--- QUESTIONNAIRE ---\n${prepared.extractedText.slice(0, 45000)}` : ''}`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
        [];
      if (validInlineImages.length > 0) {
        for (const img of validInlineImages) {
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
        }
      } else if (prepared.inlinePart) {
        parts.push(prepared.inlinePart);
      }
      parts.push({ text: promptText });

      const questionSchema = {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                n: { type: Type.INTEGER },
                q: { type: Type.STRING },
                a: { type: Type.STRING },
                b: { type: Type.STRING },
                c: { type: Type.STRING },
                d: { type: Type.STRING },
                k: { type: Type.STRING },
                lc: { type: Type.STRING },
              },
              required: ['n', 'q', 'a', 'b', 'c', 'd', 'k'],
            },
          },
        },
        required: ['items'],
      };

      const runFastAiExtraction = async (
        model: 'gemini-3.1-flash-lite' | 'gemini-4-hydrogen'
      ): Promise<string> => {
        const thinkingLevel =
          model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
        const streamResp = await ai.models.generateContentStream({
          model,
          contents: { parts },
          config: {
            thinkingConfig: { thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: questionSchema,
          },
        });

        let fullText = '';
        let lastSentCount = 0;
        let lastPingTs = Date.now();
        for await (const chunk of streamResp) {
          const piece = chunk.text || '';
          if (!piece) continue;
          fullText += piece;
          if (wantStream) {
            const countMatch = fullText.match(/"q"\s*:/g);
            const extractedCount = countMatch ? countMatch.length : 0;
            const now = Date.now();
            if (extractedCount > lastSentCount || now - lastPingTs >= 450) {
              lastSentCount = extractedCount;
              lastPingTs = now;
              sendSse({
                type: 'progress',
                count: extractedCount,
                message:
                  extractedCount > 0
                    ? `Extracted ${extractedCount} question${extractedCount === 1 ? '' : 's'} so far...`
                    : 'Scanning pages and reading questions...',
              });
            }
          }
        }
        return fullText;
      };

      let rawJsonText = '';
      try {
        rawJsonText = await runFastAiExtraction('gemini-3.1-flash-lite');
      } catch {
        sendSse({
          type: 'status',
          stage: 'extracting',
          message: 'Switching to secondary AI extractor for complex layout...',
        });
        rawJsonText = await runFastAiExtraction('gemini-4-hydrogen');
      }

      const parsed = safeParseGeminiJson<{
        items?: Array<{
          n: number;
          q: string;
          a: string;
          b: string;
          c: string;
          d: string;
          k: string;
          lc?: string;
        }>;
      }>(rawJsonText);

      const questions = (parsed.items || []).map((q, idx) => {
        const cleanAns = (q.k || 'A').trim().toUpperCase().charAt(0);
        const validAns: 'A' | 'B' | 'C' | 'D' =
          cleanAns === 'B' || cleanAns === 'C' || cleanAns === 'D' ? cleanAns : 'A';
        return {
          id: `q-${Date.now()}-${idx}`,
          itemNumber: Number(q.n) || idx + 1,
          questionText: q.q,
          choices: {
            A: q.a,
            B: q.b,
            C: q.c,
            D: q.d,
          },
          correctAnswer: validAns,
          competency: q.lc || '',
        };
      });

      const donePayload = {
        fileName: prepared.resolvedFileName,
        questions,
        mode: validInlineImages.length > 0 ? 'ai-parallel' : 'ai-fast',
      };
      if (questions.length > 0) {
        setCachedServerExtraction(cacheKey, donePayload);
      }
      if (wantStream) {
        sendSse({ type: 'done', ...donePayload });
        res.end();
      } else {
        res.json(donePayload);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to extract questions from Test Questionnaire.';
      if (wantStream) {
        sendSse({ type: 'error', error: message });
        res.end();
      } else {
        res.status(400).json({ error: message });
      }
    }
  });

  // 3. Parse uploaded Table of Specifications (TOS) (Local File, Parallel PDF Page Chunks, or Google Link)
  app.post('/api/parse-tos', async (req: Request, res: Response) => {
    const {
      fileBase64,
      mimeType,
      fileName,
      textContent,
      googleUrl,
      subjectHeader,
      inlineImages,
      pageRangeLabel,
      stream: wantStream,
    } = req.body as {
      fileBase64?: string;
      mimeType?: string;
      fileName?: string;
      textContent?: string;
      googleUrl?: string;
      subjectHeader?: string;
      inlineImages?: Array<{ mimeType: string; data: string }>;
      pageRangeLabel?: string;
      stream?: boolean;
    };

    const sendSse = (payload: Record<string, unknown>) => {
      if (!wantStream || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    if (wantStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      sendSse({
        type: 'status',
        stage: 'reading',
        message: googleUrl
          ? 'Downloading TOS from Google link...'
          : pageRangeLabel
          ? `Scanning TOS ${pageRangeLabel}...`
          : 'Reading uploaded TOS document...',
      });
    }

    try {
      const validInlineImages = Array.isArray(inlineImages)
        ? inlineImages
            .filter((img) => img && typeof img.data === 'string' && img.data.length > 0)
            .slice(0, 6)
            .map((img) => ({
              mimeType:
                typeof img.mimeType === 'string' && img.mimeType.startsWith('image/')
                  ? img.mimeType
                  : 'image/jpeg',
              data: img.data,
            }))
        : [];

      const cacheKey = buildExtractionCacheKey({
        kind: 'tos',
        googleUrl,
        fileBase64,
        textContent,
        inlineImages: validInlineImages,
        pageRangeLabel,
      });

      const cached = getCachedServerExtraction(cacheKey);
      if (cached) {
        const donePayload = { ...cached, mode: 'cache' };
        if (wantStream) {
          sendSse({ type: 'done', ...donePayload });
          res.end();
        } else {
          res.json(donePayload);
        }
        return;
      }

      let prepared: {
        extractedText?: string;
        inlinePart?: { inlineData: { mimeType: string; data: string } };
        resolvedFileName: string;
      };

      if (validInlineImages.length > 0) {
        prepared = {
          extractedText: '',
          resolvedFileName: fileName || 'Uploaded TOS PDF',
        };
      } else {
        prepared = await prepareDocumentForGemini({
          fileBase64,
          mimeType,
          fileName,
          textContent,
          googleUrl,
        });
      }

      // Fast deterministic path for structured TOS text / spreadsheets — responds in < 50ms
      if (prepared.extractedText) {
        const fastEntries = parseTOSTextLocally(prepared.extractedText);
        if (fastEntries.length > 0) {
          const donePayload = {
            fileName: prepared.resolvedFileName,
            entries: fastEntries,
            mode: 'instant',
          };
          setCachedServerExtraction(cacheKey, donePayload);
          if (wantStream) {
            sendSse({ type: 'done', ...donePayload });
            res.end();
          } else {
            res.json(donePayload);
          }
          return;
        }
      }

      sendSse({
        type: 'status',
        stage: 'extracting',
        message: pageRangeLabel
          ? `Scanning TOS competencies on ${pageRangeLabel}...`
          : 'Scanning TOS table and extracting competencies...',
      });

      const ai = getGeminiClient();

      const pageRangeNote = pageRangeLabel
        ? `\nScope: You are viewing ${pageRangeLabel} of a multi-page TOS document. Extract all competency rows and item placement numbers visible on these pages.`
        : '';

      const promptText = `Extract all Learning Competencies and Item Placement numbers from this Table of Specifications (TOS) for "${
        subjectHeader || 'General Subject'
      }" as compact JSON.
Rules:
- Expand item ranges like "1-5" or "1, 2, 3" into integer array nums (e.g. [1,2,3,4,5]).
- Output keys: cd (competencyCode or ""), c (competency text), nums (integer[]), lv (cognitiveLevel e.g. "Remembering"|"Understanding"|"Applying"|"Analyzing"|"Evaluating"|"Creating").${pageRangeNote}
${prepared.extractedText ? `\n--- TOS DOCUMENT ---\n${prepared.extractedText.slice(0, 45000)}` : ''}`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
        [];
      if (validInlineImages.length > 0) {
        for (const img of validInlineImages) {
          parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
        }
      } else if (prepared.inlinePart) {
        parts.push(prepared.inlinePart);
      }
      parts.push({ text: promptText });

      const tosSchema = {
        type: Type.OBJECT,
        properties: {
          entries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                cd: { type: Type.STRING },
                c: { type: Type.STRING },
                nums: {
                  type: Type.ARRAY,
                  items: { type: Type.INTEGER },
                },
                lv: { type: Type.STRING },
              },
              required: ['c', 'nums'],
            },
          },
        },
        required: ['entries'],
      };

      const runFastTosExtraction = async (
        model: 'gemini-3.1-flash-lite' | 'gemini-4-hydrogen'
      ): Promise<string> => {
        const thinkingLevel =
          model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
        const streamResp = await ai.models.generateContentStream({
          model,
          contents: { parts },
          config: {
            thinkingConfig: { thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: tosSchema,
          },
        });

        let fullText = '';
        let lastSentCount = 0;
        let lastPingTs = Date.now();
        for await (const chunk of streamResp) {
          const piece = chunk.text || '';
          if (!piece) continue;
          fullText += piece;
          if (wantStream) {
            const countMatch = fullText.match(/"c"\s*:/g);
            const extractedCount = countMatch ? countMatch.length : 0;
            const now = Date.now();
            if (extractedCount > lastSentCount || now - lastPingTs >= 450) {
              lastSentCount = extractedCount;
              lastPingTs = now;
              sendSse({
                type: 'progress',
                count: extractedCount,
                message:
                  extractedCount > 0
                    ? `Extracted ${extractedCount} competenc${extractedCount === 1 ? 'y' : 'ies'} so far...`
                    : 'Reading TOS columns and item numbers...',
              });
            }
          }
        }
        return fullText;
      };

      let rawJsonText = '';
      try {
        rawJsonText = await runFastTosExtraction('gemini-3.1-flash-lite');
      } catch {
        sendSse({
          type: 'status',
          stage: 'extracting',
          message: 'Switching to secondary AI extractor for complex TOS layout...',
        });
        rawJsonText = await runFastTosExtraction('gemini-4-hydrogen');
      }

      const parsed = safeParseGeminiJson<{
        entries?: Array<{
          cd?: string;
          c: string;
          nums: number[];
          lv?: string;
        }>;
      }>(rawJsonText);

      const entries = (parsed.entries || []).map((e, idx) => ({
        id: `tos-${Date.now()}-${idx}`,
        competencyCode: e.cd || '',
        competency: e.c,
        itemNumbers: Array.from(
          new Set(
            (e.nums || [])
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n > 0)
          )
        ).sort((a, b) => a - b),
        cognitiveLevel: e.lv || 'Understanding',
      }));

      const donePayload = {
        fileName: prepared.resolvedFileName,
        entries,
        mode: validInlineImages.length > 0 ? 'ai-parallel' : 'ai-fast',
      };
      if (entries.length > 0) {
        setCachedServerExtraction(cacheKey, donePayload);
      }
      if (wantStream) {
        sendSse({ type: 'done', ...donePayload });
        res.end();
      } else {
        res.json(donePayload);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to parse Table of Specifications (TOS).';
      if (wantStream) {
        sendSse({ type: 'error', error: message });
        res.end();
      } else {
        res.status(400).json({ error: message });
      }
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

import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import mammoth from 'mammoth';
import multer from 'multer';
import nodemailer from 'nodemailer';
import * as XLSX from 'xlsx';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  alignQuestionsWithTOS,
  extractDocxEmbeddedImages,
  extractDocxTextFromBuffer,
  extractExamHeaderMetadata,
  parseQuestionnaireTextLocally,
  parseTOSTextLocally,
  splitIntegratedExamDocument,
} from './src/utils/documentParsers.ts';
import {
  extractSpreadsheetAsText,
  parseQuestionnaireSpreadsheetBuffer,
  parseTOSSpreadsheetBuffer,
} from './src/utils/excelService.ts';
import type {
  ExamQuestion,
  ExamScheduleConfig,
  SubjectExamPackage,
  TOSEntry,
} from './src/types/assessment.ts';
import { applyAutoVanishCleanup } from './src/utils/examAutoVanish.ts';

function getServerGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

async function runVerbatimOcrQuestionnaire(params: {
  parts: Array<{ inlineData: { mimeType: string; data: string } }>;
  pageRangeLabel?: string;
  subjectHeader?: string;
}): Promise<{
  examTitle: string;
  examInstructions: string;
  questions: Array<{
    id: string;
    itemNumber: number;
    originalQuestionNumber: number;
    questionText: string;
    choices: { A: string; B: string; C: string; D: string };
    correctAnswer: 'A' | 'B' | 'C' | 'D';
    answerVerified: boolean;
    uncertainOcr: boolean;
    verificationStatus: 'approved' | 'needs_review';
    competency: string;
    rawSourceSnippet: string;
  }>;
  rawTranscript: string;
}> {
  const ai = getServerGeminiClient();
  if (!ai) {
    throw new Error(
      'Scanned image/PDF OCR requires GEMINI_API_KEY on the server. Alternatively, upload a text-based PDF, Word (.docx / .doc), Excel (.xlsx), or Google Docs file for instant deterministic extraction.'
    );
  }

  const systemInstruction = [
    'You are a strict verbatim OCR transcription engine for school examination questionnaires.',
    'CRITICAL PRESERVATION RULES — NEVER VIOLATE THESE:',
    '1. Transcribe every question number, question stem, and choices A, B, C, D EXACTLY word-for-word, punctuation-for-punctuation as printed in the image/PDF.',
    '2. NEVER rewrite, paraphrase, improve grammar, shorten, summarize, translate, or invent questions or choices.',
    '3. Keep the EXACT printed question number (itemNumber) from the document. Do NOT renumber items.',
    '4. If a choice is blank or missing in the scan, return an empty string "" — NEVER invent filler choices.',
    '5. Set answerDetected=true ONLY if an explicit answer key, circled letter, underline, check mark, or asterisk clearly marks the correct answer in the document. Otherwise set answerDetected=false and correctAnswer="A". NEVER guess or solve questions to infer answers.',
    '6. Set uncertain=true if any word, symbol, equation, or letter in that item is blurry, cut off, or partially illegible so the teacher can verify it.',
    '7. Also transcribe any printed exam title and general directions/instructions verbatim (empty string if none on these pages).',
  ].join('\n');

  const prompt = [
    `Transcribe verbatim all examination questions visible in the attached scanned document${
      params.pageRangeLabel ? ` (${params.pageRangeLabel})` : ''
    }${params.subjectHeader ? ` for ${params.subjectHeader}` : ''}.`,
    'Preserve exact wording, math notation, punctuation, original item numbering, and A/B/C/D options without altering anything.',
  ].join(' ');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      examTitle: { type: Type.STRING },
      examInstructions: { type: Type.STRING },
      rawTranscript: { type: Type.STRING },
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
            answerDetected: { type: Type.BOOLEAN },
            uncertain: { type: Type.BOOLEAN },
          },
          required: [
            'itemNumber',
            'questionText',
            'choiceA',
            'choiceB',
            'choiceC',
            'choiceD',
            'answerDetected',
            'uncertain',
          ],
        },
      },
    },
    required: ['questions'],
  };

  const modelsToTry: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  ];

  let lastErr: unknown = null;
  for (const candidate of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: [
          {
            role: 'user',
            parts: [...params.parts, { text: prompt }],
          },
        ],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
      const text = response.text?.trim() || '';
      if (!text) continue;
      const parsed = JSON.parse(text) as {
        examTitle?: string;
        examInstructions?: string;
        rawTranscript?: string;
        questions?: Array<{
          itemNumber?: number;
          questionText?: string;
          choiceA?: string;
          choiceB?: string;
          choiceC?: string;
          choiceD?: string;
          correctAnswer?: string;
          answerDetected?: boolean;
          uncertain?: boolean;
        }>;
      };
      const items = (parsed.questions || [])
        .filter((q) => typeof q.questionText === 'string' && q.questionText.trim().length > 0)
        .map((q, idx) => {
          const itemNum =
            typeof q.itemNumber === 'number' && Number.isFinite(q.itemNumber) && q.itemNumber > 0
              ? Math.round(q.itemNumber)
              : idx + 1;
          const rawAns = String(q.correctAnswer || '')
            .trim()
            .toUpperCase();
          const validAns: 'A' | 'B' | 'C' | 'D' =
            rawAns === 'A' || rawAns === 'B' || rawAns === 'C' || rawAns === 'D' ? rawAns : 'A';
          const verified = Boolean(q.answerDetected) && ['A', 'B', 'C', 'D'].includes(rawAns);
          const uncertain = Boolean(q.uncertain);
          const stem = String(q.questionText || '').trim();
          const cA = String(q.choiceA || '').trim();
          const cB = String(q.choiceB || '').trim();
          const cC = String(q.choiceC || '').trim();
          const cD = String(q.choiceD || '').trim();
          return {
            id: `q-ocr-${Date.now()}-${itemNum}-${idx}`,
            itemNumber: itemNum,
            originalQuestionNumber: itemNum,
            questionText: stem,
            choices: { A: cA, B: cB, C: cC, D: cD },
            correctAnswer: validAns,
            answerVerified: verified,
            uncertainOcr: uncertain,
            verificationStatus: (verified && !uncertain ? 'approved' : 'needs_review') as
              | 'approved'
              | 'needs_review',
            competency: '',
            rawSourceSnippet: `${itemNum}. ${stem}\nA. ${cA}\nB. ${cB}\nC. ${cC}\nD. ${cD}`.slice(
              0,
              600
            ),
          };
        });
      return {
        examTitle: String(parsed.examTitle || '').trim().slice(0, 200),
        examInstructions: String(parsed.examInstructions || '').trim().slice(0, 2000),
        questions: items,
        rawTranscript: String(parsed.rawTranscript || '').trim().slice(0, 30000),
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(
    lastErr instanceof Error
      ? `Scanned OCR transcription failed: ${lastErr.message}`
      : 'Scanned OCR transcription failed. Try uploading a clearer scan or a Word (.docx) / text-based PDF.'
  );
}

async function runVerbatimTextQuestionnaireStructure(params: {
  rawText: string;
  subjectHeader?: string;
}): Promise<
  Array<{
    id: string;
    itemNumber: number;
    originalQuestionNumber: number;
    questionText: string;
    choices: { A: string; B: string; C: string; D: string };
    correctAnswer: 'A' | 'B' | 'C' | 'D';
    answerVerified: boolean;
    uncertainOcr: boolean;
    verificationStatus: 'approved' | 'needs_review';
    competency: string;
    rawSourceSnippet: string;
  }>
> {
  const ai = getServerGeminiClient();
  const cleanText = params.rawText.trim();
  if (!ai || cleanText.length < 12) return [];

  const systemInstruction = [
    'You are a strict verbatim parser for school examination questionnaires.',
    'CRITICAL PRESERVATION RULES — NEVER VIOLATE THESE:',
    '1. Extract every examination item and its choices (A, B, C, D) EXACTLY word-for-word, punctuation-for-punctuation from the provided source text.',
    '2. NEVER rewrite, paraphrase, improve grammar, shorten, summarize, translate, or invent questions or choices.',
    '3. Keep the EXACT printed item number if present, otherwise number sequentially starting from 1.',
    '4. If a question has no multiple-choice options (e.g., Identification, True/False, Short Answer, Essay) or fewer than 4 choices, leave missing choices as empty string "" — NEVER invent filler choices.',
    '5. Set answerDetected=true ONLY if an explicit answer key or marked correct answer letter is present in the source text. Otherwise set answerDetected=false and correctAnswer="A".',
    '6. Skip school headers, teacher/student name blanks, date lines, and section titles unless no other items exist.',
  ].join('\n');

  const responseSchema = {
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
            answerDetected: { type: Type.BOOLEAN },
          },
          required: [
            'itemNumber',
            'questionText',
            'choiceA',
            'choiceB',
            'choiceC',
            'choiceD',
            'answerDetected',
          ],
        },
      },
    },
    required: ['questions'],
  };

  const modelsToTry: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  ];

  for (const candidate of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Extract every question verbatim from the following uploaded questionnaire${
                  params.subjectHeader ? ` (${params.subjectHeader})` : ''
                } without rewriting or inventing any text:\n\n${cleanText.slice(0, 45000)}`,
              },
            ],
          },
        ],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
      const text = response.text?.trim() || '';
      if (!text) continue;
      const parsed = JSON.parse(text) as {
        questions?: Array<{
          itemNumber?: number;
          questionText?: string;
          choiceA?: string;
          choiceB?: string;
          choiceC?: string;
          choiceD?: string;
          correctAnswer?: string;
          answerDetected?: boolean;
        }>;
      };
      const items = (parsed.questions || [])
        .filter((q) => typeof q.questionText === 'string' && q.questionText.trim().length > 0)
        .map((q, idx) => {
          const itemNum =
            typeof q.itemNumber === 'number' && Number.isFinite(q.itemNumber) && q.itemNumber > 0
              ? Math.round(q.itemNumber)
              : idx + 1;
          const rawAns = String(q.correctAnswer || '')
            .trim()
            .toUpperCase();
          const validAns: 'A' | 'B' | 'C' | 'D' =
            rawAns === 'A' || rawAns === 'B' || rawAns === 'C' || rawAns === 'D' ? rawAns : 'A';
          const verified = Boolean(q.answerDetected) && ['A', 'B', 'C', 'D'].includes(rawAns);
          const stem = String(q.questionText || '').trim();
          const cA = String(q.choiceA || '').trim();
          const cB = String(q.choiceB || '').trim();
          const cC = String(q.choiceC || '').trim();
          const cD = String(q.choiceD || '').trim();
          return {
            id: `q-struct-${Date.now()}-${itemNum}-${idx}`,
            itemNumber: itemNum,
            originalQuestionNumber: itemNum,
            questionText: stem,
            choices: { A: cA, B: cB, C: cC, D: cD },
            correctAnswer: validAns,
            answerVerified: verified,
            uncertainOcr: false,
            verificationStatus: (verified ? 'approved' : 'needs_review') as
              | 'approved'
              | 'needs_review',
            competency: '',
            rawSourceSnippet: `${itemNum}. ${stem}${cA ? `\nA. ${cA}` : ''}${
              cB ? `\nB. ${cB}` : ''
            }${cC ? `\nC. ${cC}` : ''}${cD ? `\nD. ${cD}` : ''}`.slice(0, 600),
          };
        });
      if (items.length > 0) return items;
    } catch {
      // Try next model or fall back silently to deterministic parser
    }
  }
  return [];
}

async function runVerbatimOcrTos(params: {
  parts: Array<{ inlineData: { mimeType: string; data: string } }>;
  subjectHeader?: string;
}): Promise<
  Array<{
    id: string;
    competencyCode: string;
    competency: string;
    itemNumbers: number[];
    cognitiveLevel: string;
  }>
> {
  const ai = getServerGeminiClient();
  if (!ai) {
    throw new Error(
      'Scanned TOS OCR requires GEMINI_API_KEY on the server. Alternatively, upload an Excel (.xlsx), Word (.docx), or text-based PDF TOS.'
    );
  }

  const systemInstruction = [
    'You are a strict verbatim OCR transcription engine for DepEd Tables of Specifications (TOS).',
    'Transcribe each TOS row exactly as printed without inventing competencies, codes, or item numbers.',
    'Expand item ranges like "1-5" into exact integer arrays [1, 2, 3, 4, 5].',
    'Only include item numbers explicitly printed for each competency row.',
  ].join('\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      entries: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            competencyCode: { type: Type.STRING },
            competency: { type: Type.STRING },
            cognitiveLevel: { type: Type.STRING },
            itemNumbers: {
              type: Type.ARRAY,
              items: { type: Type.INTEGER },
            },
          },
          required: ['competency', 'itemNumbers'],
        },
      },
    },
    required: ['entries'],
  };

  const modelsToTry: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  ];

  let lastErr: unknown = null;
  for (const candidate of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: [
          {
            role: 'user',
            parts: [
              ...params.parts,
              {
                text: `Extract every Table of Specifications (TOS) competency row, competency code, cognitive level, and exact item placement numbers verbatim${
                  params.subjectHeader ? ` for ${params.subjectHeader}` : ''
                }.`,
              },
            ],
          },
        ],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
      const text = response.text?.trim() || '';
      if (!text) continue;
      const parsed = JSON.parse(text) as {
        entries?: Array<{
          competencyCode?: string;
          competency?: string;
          cognitiveLevel?: string;
          itemNumbers?: number[];
        }>;
      };
      return (parsed.entries || [])
        .filter(
          (e) =>
            typeof e.competency === 'string' &&
            e.competency.trim().length > 0 &&
            Array.isArray(e.itemNumbers) &&
            e.itemNumbers.length > 0
        )
        .map((e, idx) => ({
          id: `tos-ocr-${Date.now()}-${idx}`,
          competencyCode: String(e.competencyCode || '').trim(),
          competency: String(e.competency || '').trim(),
          cognitiveLevel: String(e.cognitiveLevel || 'Understanding').trim() || 'Understanding',
          itemNumbers: Array.from(
            new Set(
              (e.itemNumbers || [])
                .map((n) => Math.round(Number(n)))
                .filter((n) => Number.isFinite(n) && n > 0 && n <= 300)
            )
          ).sort((a, b) => a - b),
        }));
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(
    lastErr instanceof Error
      ? `Scanned TOS OCR failed: ${lastErr.message}`
      : 'Scanned TOS OCR failed. Please upload an Excel (.xlsx), Word (.docx), or clearer scan.'
  );
}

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
  const rawHost = process.env.SMTP_HOST?.trim() || '';
  const host = /^(none|disabled|optional|n\/a|skip|-)$/i.test(rawHost) ? '' : rawHost;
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
  const body = (bodyMatch ? bodyMatch[1] : html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '');

  // Preserve <ol><li> numbering (1., 2., 3. and nested A., B., C., D.) before stripping HTML tags
  const listStack: Array<{ ordered: boolean; kind: 'decimal' | 'alpha'; counter: number }> = [];
  const withListNumbers = body.replace(/<\/?(ol|ul|li)\b[^>]*>/gi, (tag) => {
    const lower = tag.toLowerCase();
    if (lower.startsWith('<ol')) {
      const startMatch = tag.match(/\bstart\s*=\s*["']?(\d+)["']?/i);
      const startVal = startMatch ? Math.max(1, Number(startMatch[1])) : 1;
      const typeMatch = tag.match(/\btype\s*=\s*["']?([aAiI1])["']?/i);
      const styleAlpha = /list-style-type\s*:\s*(?:upper|lower)-alpha/i.test(tag);
      const nestedOrderedDepth = listStack.filter((l) => l.ordered).length;
      const isAlpha =
        styleAlpha ||
        typeMatch?.[1] === 'A' ||
        typeMatch?.[1] === 'a' ||
        (nestedOrderedDepth >= 1 && typeMatch?.[1] !== '1');
      listStack.push({
        ordered: true,
        kind: isAlpha ? 'alpha' : 'decimal',
        counter: startVal - 1,
      });
      return '\n';
    }
    if (lower.startsWith('<ul')) {
      listStack.push({ ordered: false, kind: 'decimal', counter: 0 });
      return '\n';
    }
    if (lower.startsWith('</ol') || lower.startsWith('</ul')) {
      listStack.pop();
      return '\n';
    }
    if (lower.startsWith('<li')) {
      const top = listStack[listStack.length - 1];
      if (top && top.ordered) {
        top.counter += 1;
        if (top.kind === 'alpha') {
          const idx = Math.max(0, (top.counter - 1) % 26);
          return `\n${String.fromCharCode(65 + idx)}. `;
        }
        return `\n${top.counter}. `;
      }
      return '\n';
    }
    // </li>
    return '\n';
  });

  const cleaned = withListNumbers
    .replace(/<\/(td|th)>/gi, '\t')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h1|h2|h3|h4|h5|h6|section|article)>/gi, '\n')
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
      downloadUrl: `https://docs.google.com/document/d/${fileId}/export?format=docx${rkParam}`,
      fallbackUrls: [
        `https://docs.google.com/document/d/${fileId}/export?format=txt${rkParam}`,
        `https://docs.google.com/document/d/${fileId}/export?format=html${rkParam}`,
        `https://docs.google.com/document/d/${fileId}/mobilebasic${rkQuery}`,
        `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t${rkParam}`,
      ],
      fileId,
      inferredName: `Google_Doc_${fileId.slice(0, 8)}.docx`,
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
          `https://docs.google.com/document/d/${fileId}/export?format=docx${rkParam}`,
          `https://docs.google.com/document/d/${fileId}/export?format=txt${rkParam}`,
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

function extractBearerTokenFromReq(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

function extractDriveIdFromUrlOrId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    const m =
      parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/) ||
      parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (m?.[1]) return m[1];
    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam)) return idParam;
  } catch {
    const m =
      trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,})/) ||
      trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
    if (m?.[1]) return m[1];
  }
  return null;
}

async function fetchGoogleDriveWithBearerToken(
  googleUrlOrId: string,
  bearerToken: string,
  timeoutMs = 12_000
): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
  const fileId = extractDriveIdFromUrlOrId(googleUrlOrId);
  if (!fileId) {
    throw new Error('Could not extract a Google Drive file ID from that link.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}?fields=id,name,mimeType,size&supportsAllDrives=true`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${bearerToken}` },
        signal: controller.signal,
      }
    );
    if (!metaRes.ok) {
      throw new Error(`Google Drive API metadata lookup failed (HTTP ${metaRes.status}).`);
    }
    const meta = (await metaRes.json()) as { name?: string; mimeType?: string };
    const origName = meta.name || `Google_Drive_${fileId.slice(0, 8)}`;
    const origMime = (meta.mimeType || '').toLowerCase();

    let downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?alt=media&supportsAllDrives=true`;
    let resolvedMime = origMime || 'application/octet-stream';
    let resolvedName = origName;

    if (origMime === 'application/vnd.google-apps.document') {
      resolvedMime =
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      resolvedName = origName.toLowerCase().endsWith('.docx') ? origName : `${origName}.docx`;
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}/export?mimeType=${encodeURIComponent(resolvedMime)}`;
    } else if (origMime === 'application/vnd.google-apps.spreadsheet') {
      resolvedMime =
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      resolvedName = origName.toLowerCase().endsWith('.xlsx') ? origName : `${origName}.xlsx`;
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}/export?mimeType=${encodeURIComponent(resolvedMime)}`;
    } else if (origMime === 'application/vnd.google-apps.presentation') {
      resolvedMime = 'text/plain';
      resolvedName = `${origName}.txt`;
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}/export?mimeType=${encodeURIComponent(resolvedMime)}`;
    }

    const fileRes = await fetch(downloadUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: controller.signal,
    });
    if (!fileRes.ok) {
      throw new Error(`Google Drive API download failed (HTTP ${fileRes.status}).`);
    }
    const ab = await fileRes.arrayBuffer();
    const buffer = Buffer.from(ab);
    if (buffer.byteLength === 0) {
      throw new Error('The Google Drive file is empty.');
    }
    if (buffer.byteLength > MAX_UPLOAD_BYTES) {
      throw new Error('The Google Drive file exceeds the 18 MB limit.');
    }

    return {
      buffer,
      mimeType: fileRes.headers.get('content-type') || resolvedMime,
      fileName: resolvedName,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Google Drive download timed out after ${timeoutMs / 1000}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extracts readable text layers from digital PDFs in Node memory (zero AI, milliseconds).
 */
async function extractPdfTextFromBufferNode(buffer: Buffer): Promise<string> {
  try {
    const pdfjsLib = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
      getDocument: (params: Record<string, unknown>) => {
        promise: Promise<{
          numPages: number;
          getPage: (pageNum: number) => Promise<{
            getTextContent: () => Promise<{
              items: Array<{ str?: string; transform?: number[] }>;
            }>;
          }>;
        }>;
        destroy: () => Promise<void>;
      };
    };

    const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice();
    const loadingTask = pdfjsLib.getDocument({
      data,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    });
    const pdf = await loadingTask.promise;
    try {
      const maxPages = Math.min(pdf.numPages, 40);
      const pageTexts: string[] = [];

      for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const content = await page.getTextContent();
        const rows: Array<{ y: number; parts: Array<{ x: number; text: string }> }> = [];

        for (const item of content.items || []) {
          const str = (item.str || '').replace(/\s+/g, ' ');
          if (!str.trim()) continue;
          const x = Array.isArray(item.transform) ? item.transform[4] : 0;
          const y = Array.isArray(item.transform) ? item.transform[5] : 0;
          let row = rows.find((r) => Math.abs(r.y - y) <= 3.5);
          if (!row) {
            row = { y, parts: [] };
            rows.push(row);
          }
          row.parts.push({ x, text: str });
        }

        rows.sort((a, b) => b.y - a.y);
        const lines: string[] = [];
        for (const row of rows) {
          row.parts.sort((a, b) => a.x - b.x);
          let line = '';
          let prevX: number | null = null;
          for (const part of row.parts) {
            if (prevX !== null && part.x - prevX > 18 && !line.endsWith(' ')) {
              line += ' ';
            } else if (line && !line.endsWith(' ') && !part.text.startsWith(' ')) {
              line += ' ';
            }
            line += part.text;
            prevX = part.x + part.text.length * 4;
          }
          const trimmed = line.replace(/\s+/g, ' ').trim();
          if (trimmed) lines.push(trimmed);
        }
        if (lines.length > 0) pageTexts.push(lines.join('\n'));
      }

      return pageTexts.join('\n').trim();
    } finally {
      await loadingTask.destroy().catch(() => undefined);
    }
  } catch {
    return '';
  }
}

function bufferToArrayBufferCopy(buf: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return copy.buffer;
}

function detectFastDocumentKind(
  buffer: Buffer,
  fileName: string,
  mimeType: string
): 'docx' | 'pdf' | 'xlsx' | 'doc' | 'text' | 'image' | null {
  const lowerName = (fileName || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  const isPdfMagic =
    buffer.byteLength >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF';
  if (isPdfMagic || lowerName.endsWith('.pdf') || lowerMime.includes('application/pdf')) {
    return 'pdf';
  }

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
  if (isPngMagic || isJpegMagic || lowerMime.startsWith('image/')) {
    return 'image';
  }

  const isZip =
    buffer.byteLength >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;
  if (isZip) {
    const probe = buffer.subarray(0, Math.min(buffer.byteLength, 65536)).toString('latin1');
    if (
      probe.includes('word/') ||
      lowerName.endsWith('.docx') ||
      lowerMime.includes('wordprocessingml.document')
    ) {
      return 'docx';
    }
    if (
      probe.includes('xl/') ||
      lowerName.endsWith('.xlsx') ||
      lowerMime.includes('spreadsheetml')
    ) {
      return 'xlsx';
    }
    return lowerName.endsWith('.docx') ? 'docx' : 'xlsx';
  }

  const isOle =
    buffer.byteLength >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;
  if (isOle) {
    const probe = buffer.subarray(0, Math.min(buffer.byteLength, 131072)).toString('latin1');
    if (
      lowerName.endsWith('.doc') ||
      lowerMime === 'application/msword' ||
      probe.includes('WordDocument') ||
      probe.includes('W\x00o\x00r\x00d\x00D\x00o\x00c')
    ) {
      return 'doc';
    }
    return 'xlsx';
  }

  if (
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv') ||
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('excel') ||
    lowerMime === 'text/csv'
  ) {
    return 'xlsx';
  }
  if (lowerName.endsWith('.docx') || lowerMime.includes('wordprocessingml.document')) {
    return 'docx';
  }
  if (lowerName.endsWith('.doc') || lowerMime === 'application/msword') {
    return 'doc';
  }
  if (
    lowerName.endsWith('.txt') ||
    lowerName.endsWith('.md') ||
    lowerMime.startsWith('text/')
  ) {
    return 'text';
  }

  return 'text';
}

async function extractTextFastFromBuffer(
  buffer: Buffer,
  fileKind: 'docx' | 'pdf' | 'xlsx' | 'doc' | 'text',
  target: 'questionnaire' | 'tos' = 'questionnaire'
): Promise<string> {
  if (fileKind === 'docx') {
    const ab = bufferToArrayBufferCopy(buffer);
    try {
      const numbered = await extractDocxTextFromBuffer(ab);
      if (numbered && numbered.trim().length > 10) {
        return numbered.replace(/\r\n/g, '\n');
      }
    } catch {
      // Fall back to mammoth.extractRawText
    }
    const { value } = await mammoth.extractRawText({ buffer }).catch(() => ({ value: '' }));
    return value.replace(/\r\n/g, '\n').trim();
  }

  if (fileKind === 'pdf') {
    return (await extractPdfTextFromBufferNode(buffer)).replace(/\r\n/g, '\n');
  }

  if (fileKind === 'xlsx') {
    return extractSpreadsheetAsText(bufferToArrayBufferCopy(buffer), target);
  }

  if (fileKind === 'doc') {
    return extractReadableTextFromLegacyDoc(buffer);
  }

  const utf8 = buffer.toString('utf-8').replace(/\r\n/g, '\n').trim();
  if (/^<!doctype\s+html|^<html\b/i.test(utf8.slice(0, 500))) {
    return extractReadableTextFromGoogleHtml(utf8);
  }
  return utf8;
}

function extractReadableTextFromLegacyDoc(buffer: Buffer): string {
  // Legacy Word 97-2003 (.doc) stores text in either UTF-16LE or ASCII/Latin1 runs inside the OLE binary stream.
  const utf16Runs: string[] = [];
  const utf16Text = buffer.toString('utf16le');
  const uMatches = utf16Text.match(/[\x20-\x7E\r\n\t]{16,}/g);
  if (uMatches) {
    for (const seg of uMatches) {
      const clean = seg.replace(/\s+/g, ' ').trim();
      if (clean.length >= 16 && /[a-zA-Z]{3,}/.test(clean)) {
        utf16Runs.push(clean);
      }
    }
  }
  if (utf16Runs.join('\n').length >= 120) {
    return utf16Runs.join('\n').slice(0, 45000);
  }
  const latinText = buffer.toString('latin1');
  const lMatches = latinText.match(/[\x20-\x7E\r\n\t]{16,}/g) || [];
  return lMatches
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 16 && /[a-zA-Z]{3,}/.test(s) && !/^Root Entry|WordDocument|CompObj/i.test(s))
    .join('\n')
    .slice(0, 45000);
}

async function extractDocumentTextVerbatim(payload: {
  fileBase64?: string;
  mimeType?: string;
  fileName?: string;
  textContent?: string;
  googleUrl?: string;
  bearerToken?: string | null;
}): Promise<{
  extractedText: string;
  resolvedFileName: string;
  inlinePart?: { mimeType: string; data: string };
  embeddedImages?: Array<{ mimeType: string; data: string }>;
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
    if (payload.bearerToken) {
      try {
        const fetched = await fetchGoogleDriveWithBearerToken(
          payload.googleUrl,
          payload.bearerToken
        );
        buffer = fetched.buffer;
        mimeType = fetched.mimeType.toLowerCase();
        resolvedFileName = fetched.fileName;
      } catch {
        const fetched = await fetchValidatedGoogleFile(payload.googleUrl, 'text');
        buffer = fetched.buffer;
        mimeType = fetched.mimeType.toLowerCase();
        resolvedFileName = fetched.fileName;
      }
    } else {
      const fetched = await fetchValidatedGoogleFile(payload.googleUrl, 'text');
      buffer = fetched.buffer;
      mimeType = fetched.mimeType.toLowerCase();
      resolvedFileName = fetched.fileName;
    }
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
  const isOleBinary =
    buffer.byteLength >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  const zipSignatureProbe = isZipArchive
    ? buffer.subarray(0, Math.min(buffer.byteLength, 65536)).toString('latin1')
    : '';
  const oleSignatureProbe = isOleBinary
    ? buffer.subarray(0, Math.min(buffer.byteLength, 131072)).toString('latin1')
    : '';
  const oleLooksLikeWord =
    isOleBinary &&
    (lowerName.endsWith('.doc') ||
      mimeType === 'application/msword' ||
      oleSignatureProbe.includes('WordDocument') ||
      oleSignatureProbe.includes('W\x00o\x00r\x00d\x00D\x00o\x00c'));

  const looksLikeDocx =
    lowerName.endsWith('.docx') ||
    mimeType.includes('wordprocessingml.document') ||
    (isZipArchive && zipSignatureProbe.includes('word/'));
  const looksLikeXlsx =
    !oleLooksLikeWord &&
    (lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.xls') ||
      mimeType.includes('spreadsheetml') ||
      mimeType.includes('ms-excel') ||
      (isZipArchive && zipSignatureProbe.includes('xl/')) ||
      (isOleBinary && (lowerName.endsWith('.xls') || mimeType.includes('excel'))));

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

  // DOCX extraction preserving Word auto-numbered lists (1., 2., 3. / A., B., C., D.) + embedded images
  if (looksLikeDocx) {
    const ab = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength
    ) as ArrayBuffer;
    const embeddedRaw = await extractDocxEmbeddedImages(ab, 8).catch(() => []);
    const embeddedImages =
      embeddedRaw.length > 0
        ? embeddedRaw.map((img) => ({ mimeType: img.mimeType, data: img.data }))
        : undefined;

    try {
      const numberedText = await extractDocxTextFromBuffer(ab);
      if (numberedText && numberedText.length > 10) {
        return {
          extractedText: numberedText,
          resolvedFileName,
          embeddedImages,
        };
      }
    } catch {
      // Fall back to mammoth below
    }
    const { value } = await mammoth.extractRawText({ buffer }).catch(() => ({ value: '' }));
    return {
      extractedText: value.trim(),
      resolvedFileName,
      embeddedImages,
    };
  }

  // Legacy Word 97-2003 (.doc) verbatim text extraction (also catches Google Drive .doc files without extension)
  if (oleLooksLikeWord || (lowerName.endsWith('.doc') && !looksLikeDocx)) {
    const legacyText = extractReadableTextFromLegacyDoc(buffer);
    if (legacyText.length >= 10) {
      return {
        extractedText: legacyText,
        resolvedFileName,
      };
    }
  }

  // Image files (JPG/PNG) & scanned image-only PDFs route to strict verbatim OCR transcription fallback
  if (isPngMagic || isJpegMagic || mimeType.startsWith('image/')) {
    const resolvedImageMime = isPngMagic
      ? 'image/png'
      : isJpegMagic
      ? 'image/jpeg'
      : mimeType || 'image/jpeg';
    return {
      extractedText: '',
      resolvedFileName,
      inlinePart: {
        mimeType: resolvedImageMime,
        data: buffer.toString('base64'),
      },
    };
  }

  if (isPdfMagic || mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const pdfText = await extractPdfTextFromBufferNode(buffer);
    const hasSubstantivePdfText =
      pdfText.length >= 80 && (pdfText.match(/[A-Za-z]{2,}/g) || []).length >= 12;
    if (hasSubstantivePdfText) {
      return {
        extractedText: pdfText,
        resolvedFileName,
      };
    }
    return {
      extractedText: pdfText,
      resolvedFileName,
      inlinePart: {
        mimeType: 'application/pdf',
        data: buffer.toString('base64'),
      },
    };
  }

  // Plain text / HTML / CSV / Markdown
  const utf8Text = buffer.toString('utf-8').trim();
  if (
    mimeType.includes('text/html') ||
    /^<!doctype\s+html|^<html\b/i.test(utf8Text.slice(0, 500))
  ) {
    return {
      extractedText: extractReadableTextFromGoogleHtml(utf8Text),
      resolvedFileName,
    };
  }

  return {
    extractedText: utf8Text,
    resolvedFileName,
  };
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '25mb' }));
  app.use(express.text({ type: 'text/plain', limit: '25mb' }));

  // ==================== REAL-TIME WORKSPACE AUTO-SYNC ENGINE ====================
  // Use /tmp on Vercel serverless (project root is read-only); production records live in Firestore
  const RUNTIME_STORAGE_DIR = process.env.VERCEL ? '/tmp' : __dirname;
  const WORKSPACE_STATE_FILE = path.resolve(RUNTIME_STORAGE_DIR, '.sukod-workspace-state.json');
  const PUBLISHED_BASELINE_FILE = path.resolve(__dirname, 'data', 'published-workspace-baseline.json');
  const PORTAL_BANNER_FILE = path.resolve(RUNTIME_STORAGE_DIR, '.sukod-portal-banner.gif');
  const PORTAL_BANNER_META_FILE = path.resolve(RUNTIME_STORAGE_DIR, '.sukod-portal-banner.json');
  const PUBLISHED_BANNER_FILE = path.resolve(__dirname, 'public', 'sukod-portal-banner.gif');
  const PUBLISHED_BANNER_META_FILE = path.resolve(__dirname, 'public', 'sukod-portal-banner.json');
  const CAN_WRITE_PUBLISHED_BASELINE = !process.env.VERCEL && process.env.NODE_ENV !== 'production';
  const MAX_BANNER_BYTES = 15 * 1024 * 1024; // 15 MB GIF limit

  // Deployment & runtime version verification endpoint
  app.get('/api/system/version', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      app: 'PROJECT SUKOD',
      hosting: process.env.VERCEL
        ? 'Vercel'
        : process.env.K_SERVICE
        ? 'Google Cloud Run'
        : 'Google AI Studio',
      environment:
        process.env.VERCEL_ENV ||
        (process.env.NODE_ENV === 'production' ? 'production' : 'development'),
      branch:
        process.env.VERCEL_GIT_COMMIT_REF ||
        process.env.BRANCH_NAME ||
        process.env.GITHUB_REF_NAME ||
        'main',
      commitSha: (
        process.env.VERCEL_GIT_COMMIT_SHA ||
        process.env.COMMIT_SHA ||
        process.env.GITHUB_SHA ||
        ''
      ).slice(0, 7),
      timestamp: new Date().toISOString(),
    });
  });

  interface ServerPortalBannerConfig {
    url: string;
    sourceType: 'local' | 'google';
    sourceName: string;
    googleUrl?: string;
    altText?: string;
    width?: number;
    height?: number;
    bannerVersion?: string;
    chunkCount?: number;
    updatedAt: string;
  }

  interface StoredWorkspaceEnvelope {
    initialized: boolean;
    revision: number;
    updatedAt: string;
    updatedByClientId: string;
    fingerprint: string;
    baselineVersion?: string;
    payload: {
      schoolName?: string;
      schoolYear: string;
      portalBanner?: ServerPortalBannerConfig | null;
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

  function readWorkspaceEnvelopeFile(filePath: string): StoredWorkspaceEnvelope | null {
    try {
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf-8');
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
          baselineVersion:
            typeof parsed.baselineVersion === 'string' ? parsed.baselineVersion : undefined,
          payload: parsed.payload,
        };
      }
    } catch (err) {
      console.error('Could not load saved workspace snapshot:', err instanceof Error ? err.message : err);
    }
    return null;
  }

  function loadPersistedWorkspaceEnvelope(): StoredWorkspaceEnvelope {
    const runtimeEnv = readWorkspaceEnvelopeFile(WORKSPACE_STATE_FILE);
    const baselineEnv = readWorkspaceEnvelopeFile(PUBLISHED_BASELINE_FILE);

    if (runtimeEnv && baselineEnv) {
      const runtimeMs = Date.parse(runtimeEnv.updatedAt || '') || 0;
      const baselineMs = Date.parse(baselineEnv.updatedAt || '') || 0;
      return baselineMs > runtimeMs ? baselineEnv : runtimeEnv;
    }
    if (runtimeEnv) return runtimeEnv;
    if (baselineEnv) return baselineEnv;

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
      const serialized = JSON.stringify(envelope);
      const tmpFile = `${WORKSPACE_STATE_FILE}.tmp`;
      fs.writeFileSync(tmpFile, serialized, 'utf-8');
      fs.renameSync(tmpFile, WORKSPACE_STATE_FILE);

      // In Preview/dev mode, also keep data/published-workspace-baseline.json synchronized
      // so republishing to Live Published always carries 100% of the Preview data files.
      if (CAN_WRITE_PUBLISHED_BASELINE) {
        const baselineDir = path.dirname(PUBLISHED_BASELINE_FILE);
        if (!fs.existsSync(baselineDir)) {
          fs.mkdirSync(baselineDir, { recursive: true });
        }
        const tmpBaseline = `${PUBLISHED_BASELINE_FILE}.tmp`;
        fs.writeFileSync(tmpBaseline, serialized, 'utf-8');
        fs.renameSync(tmpBaseline, PUBLISHED_BASELINE_FILE);
      }
    } catch (err) {
      console.error('Failed to persist workspace snapshot:', err instanceof Error ? err.message : err);
    }
  }

  function sanitizePortalBanner(raw: unknown): ServerPortalBannerConfig | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const rawUrl = typeof obj.url === 'string' ? obj.url.trim().slice(0, 500) : '';
    if (!rawUrl) return null;
    // Allow only relative /api/banner/image URLs or https:// URLs
    if (!rawUrl.startsWith('/api/banner/image') && !/^https:\/\//i.test(rawUrl)) {
      return null;
    }
    return {
      url: rawUrl,
      sourceType: obj.sourceType === 'google' ? 'google' : 'local',
      sourceName:
        typeof obj.sourceName === 'string' && obj.sourceName.trim()
          ? obj.sourceName.trim().slice(0, 200)
          : 'portal-banner.gif',
      googleUrl:
        typeof obj.googleUrl === 'string' && obj.googleUrl.trim()
          ? obj.googleUrl.trim().slice(0, 500)
          : undefined,
      altText:
        typeof obj.altText === 'string' && obj.altText.trim()
          ? obj.altText.trim().slice(0, 200)
          : undefined,
      width:
        typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width > 0
          ? Math.min(10000, Math.round(obj.width))
          : 2210,
      height:
        typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height > 0
          ? Math.min(10000, Math.round(obj.height))
          : 315,
      bannerVersion:
        typeof obj.bannerVersion === 'string' && obj.bannerVersion.trim()
          ? obj.bannerVersion.trim().slice(0, 64)
          : undefined,
      chunkCount:
        typeof obj.chunkCount === 'number' && Number.isFinite(obj.chunkCount) && obj.chunkCount > 0
          ? Math.min(80, Math.round(obj.chunkCount))
          : undefined,
      updatedAt:
        typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
          ? obj.updatedAt.trim().slice(0, 64)
          : new Date().toISOString(),
    };
  }

  function loadPersistedBannerMeta(): ServerPortalBannerConfig | null {
    const candidates: Array<{ metaPath: string; gifPath: string }> = [
      { metaPath: PORTAL_BANNER_META_FILE, gifPath: PORTAL_BANNER_FILE },
      { metaPath: PUBLISHED_BANNER_META_FILE, gifPath: PUBLISHED_BANNER_FILE },
    ];
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate.metaPath)) {
          const raw = fs.readFileSync(candidate.metaPath, 'utf-8');
          const parsed = sanitizePortalBanner(JSON.parse(raw));
          if (parsed && (fs.existsSync(candidate.gifPath) || parsed.googleUrl)) {
            return parsed;
          }
        }
      } catch (err) {
        console.error('Could not load saved banner metadata:', err instanceof Error ? err.message : err);
      }
    }
    return null;
  }

  function savePersistedBannerMeta(meta: ServerPortalBannerConfig | null): void {
    try {
      if (!meta) {
        if (fs.existsSync(PORTAL_BANNER_META_FILE)) fs.unlinkSync(PORTAL_BANNER_META_FILE);
        if (fs.existsSync(PORTAL_BANNER_FILE)) fs.unlinkSync(PORTAL_BANNER_FILE);
        if (CAN_WRITE_PUBLISHED_BASELINE) {
          if (fs.existsSync(PUBLISHED_BANNER_META_FILE)) fs.unlinkSync(PUBLISHED_BANNER_META_FILE);
          if (fs.existsSync(PUBLISHED_BANNER_FILE)) fs.unlinkSync(PUBLISHED_BANNER_FILE);
        }
        return;
      }
      const serialized = JSON.stringify(meta);
      const tmpMeta = `${PORTAL_BANNER_META_FILE}.tmp`;
      fs.writeFileSync(tmpMeta, serialized, 'utf-8');
      fs.renameSync(tmpMeta, PORTAL_BANNER_META_FILE);
      if (CAN_WRITE_PUBLISHED_BASELINE) {
        const pubDir = path.dirname(PUBLISHED_BANNER_META_FILE);
        if (!fs.existsSync(pubDir)) fs.mkdirSync(pubDir, { recursive: true });
        const tmpPubMeta = `${PUBLISHED_BANNER_META_FILE}.tmp`;
        fs.writeFileSync(tmpPubMeta, serialized, 'utf-8');
        fs.renameSync(tmpPubMeta, PUBLISHED_BANNER_META_FILE);
      }
    } catch (err) {
      console.error('Failed to persist banner metadata:', err instanceof Error ? err.message : err);
    }
  }

  function savePersistedBannerGif(buffer: Buffer): void {
    const tmpGif = `${PORTAL_BANNER_FILE}.tmp`;
    fs.writeFileSync(tmpGif, buffer);
    fs.renameSync(tmpGif, PORTAL_BANNER_FILE);
    if (CAN_WRITE_PUBLISHED_BASELINE) {
      try {
        const pubDir = path.dirname(PUBLISHED_BANNER_FILE);
        if (!fs.existsSync(pubDir)) fs.mkdirSync(pubDir, { recursive: true });
        const tmpPubGif = `${PUBLISHED_BANNER_FILE}.tmp`;
        fs.writeFileSync(tmpPubGif, buffer);
        fs.renameSync(tmpPubGif, PUBLISHED_BANNER_FILE);
      } catch {
        // Non-blocking mirror
      }
    }
  }

  function validateGifBuffer(buffer: Buffer): { width: number; height: number } {
    if (buffer.byteLength < 14) {
      throw new Error('The uploaded file is too small to be a valid GIF image.');
    }
    if (buffer.byteLength > MAX_BANNER_BYTES) {
      throw new Error('Banner GIF exceeds the 15 MB file size limit.');
    }
    const header = buffer.subarray(0, 6).toString('ascii');
    if (header !== 'GIF87a' && header !== 'GIF89a') {
      throw new Error('Only GIF format (.gif) banners are supported. Please upload a valid .gif file.');
    }
    const width = buffer.readUInt16LE(6);
    const height = buffer.readUInt16LE(8);
    if (width <= 0 || height <= 0) {
      throw new Error('Could not read valid pixel dimensions from the GIF banner.');
    }
    return { width, height };
  }

  function isBlockedPrivateHostname(hostname: string): boolean {
    const h = hostname.toLowerCase().trim();
    if (
      h === 'localhost' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h === '[::1]' ||
      h.endsWith('.local') ||
      h.endsWith('.internal')
    ) {
      return true;
    }
    // Block IPv4 private/loopback/link-local ranges
    const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (
        a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return true;
      }
    }
    return false;
  }

  async function downloadGifFromGoogleOrHttpsLink(
    rawUrl: string,
    bearerToken: string | null
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const normalized = normalizeGoogleInputUrl(rawUrl);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(normalized);
    } catch {
      throw new Error('Please paste a valid Google Drive share link or direct HTTPS .gif URL.');
    }

    if (parsedUrl.protocol !== 'https:') {
      throw new Error('Only secure HTTPS Google links are allowed.');
    }
    if (isBlockedPrivateHostname(parsedUrl.hostname)) {
      throw new Error('Private or local network URLs are not allowed.');
    }

    const host = parsedUrl.hostname.toLowerCase();
    const isGoogleDriveHost =
      ALLOWED_GOOGLE_HOSTS.has(host) ||
      host.endsWith('.googleusercontent.com') ||
      host === 'drive.google.com';

    if (isGoogleDriveHost && !host.endsWith('.googleusercontent.com')) {
      if (bearerToken) {
        try {
          const fetched = await fetchGoogleDriveWithBearerToken(normalized, bearerToken);
          return { buffer: fetched.buffer, fileName: fetched.fileName };
        } catch {
          // Fall through to public Google link download
        }
      }
      const fetched = await fetchValidatedGoogleFile(normalized, 'raw');
      return { buffer: fetched.buffer, fileName: fetched.fileName };
    }

    // Direct Googleusercontent / HTTPS GIF URL (e.g. lh3.googleusercontent.com or direct .gif link)
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(normalized, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'image/gif,image/*;q=0.9,*/*;q=0.5',
        },
      });
      if (!response.ok) {
        throw new Error(`Could not download GIF from the link (HTTP ${response.status}).`);
      }
      const finalHost = new URL(response.url || normalized).hostname;
      if (isBlockedPrivateHostname(finalHost)) {
        throw new Error('Blocked redirect to a private host.');
      }
      const ab = await response.arrayBuffer();
      if (ab.byteLength > MAX_BANNER_BYTES) {
        throw new Error('Banner GIF exceeds the 15 MB file size limit.');
      }
      const urlBaseName = decodeURIComponent(parsedUrl.pathname.split('/').pop() || 'google-banner.gif');
      return {
        buffer: Buffer.from(ab),
        fileName: urlBaseName.toLowerCase().endsWith('.gif') ? urlBaseName : `${urlBaseName}.gif`,
      };
    } finally {
      clearTimeout(timer);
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
    const hasBannerField = 'portalBanner' in obj;
    const cleanBanner = hasBannerField
      ? obj.portalBanner === null
        ? null
        : sanitizePortalBanner(obj.portalBanner)
      : loadPersistedBannerMeta();
    return {
      schoolName: cleanSchoolName,
      schoolYear: obj.schoolYear.trim(),
      portalBanner: cleanBanner,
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
      baselineVersion: CAN_WRITE_PUBLISHED_BASELINE
        ? `preview-sync-${Date.now()}`
        : liveWorkspaceEnvelope.baselineVersion,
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

  function pruneAutoVanishedExamsOnServer(): void {
    if (!liveWorkspaceEnvelope.initialized || !liveWorkspaceEnvelope.payload) return;
    const schedulesArr = Array.isArray(liveWorkspaceEnvelope.payload.schedules)
      ? (liveWorkspaceEnvelope.payload.schedules as ExamScheduleConfig[])
      : [];
    const packagesArr = Array.isArray(liveWorkspaceEnvelope.payload.examPackages)
      ? (liveWorkspaceEnvelope.payload.examPackages as SubjectExamPackage[])
      : [];
    const cleanup = applyAutoVanishCleanup(schedulesArr, packagesArr, Date.now());
    if (!cleanup.changed) return;

    const nextPayload = {
      ...liveWorkspaceEnvelope.payload,
      schedules: cleanup.nextSchedules,
      examPackages: cleanup.nextExamPackages,
    };
    const nextFp = crypto
      .createHash('sha256')
      .update(JSON.stringify(nextPayload))
      .digest('hex');
    const nowIso = new Date().toISOString();
    liveWorkspaceEnvelope = {
      ...liveWorkspaceEnvelope,
      revision: liveWorkspaceEnvelope.revision + 1,
      updatedAt: nowIso,
      updatedByClientId: 'auto-vanish-scheduler',
      fingerprint: nextFp,
      baselineVersion: CAN_WRITE_PUBLISHED_BASELINE
        ? `preview-sync-${Date.now()}`
        : liveWorkspaceEnvelope.baselineVersion,
      payload: nextPayload,
    };
    saveWorkspaceEnvelopeToDisk(liveWorkspaceEnvelope);
  }

  pruneAutoVanishedExamsOnServer();

  // Live Google Cloud Firestore overlay for GET /api/workspace/state:
  // Keeps Preview and Live Published unified on the same live Google Cloud Firestore database
  // for School Name, School Year, GIF Banner, Questionnaires, TOS, and Published Schedules.
  let lastPublicCloudOverlayAt = 0;
  let inFlightCloudOverlay: Promise<void> | null = null;

  function decodeFsValue(val: Record<string, unknown> | undefined): unknown {
    if (!val || typeof val !== 'object') return undefined;
    if ('nullValue' in val) return null;
    if ('booleanValue' in val) return Boolean(val.booleanValue);
    if ('stringValue' in val) return String(val.stringValue);
    if ('integerValue' in val) return Number(val.integerValue);
    if ('doubleValue' in val) return Number(val.doubleValue);
    if ('timestampValue' in val) return String(val.timestampValue);
    if ('arrayValue' in val) {
      const arr = (val.arrayValue as { values?: Array<Record<string, unknown>> })?.values;
      return Array.isArray(arr) ? arr.map((item) => decodeFsValue(item)) : [];
    }
    if ('mapValue' in val) {
      const fields =
        (val.mapValue as { fields?: Record<string, Record<string, unknown>> })?.fields || {};
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) {
        out[k] = decodeFsValue(v);
      }
      return out;
    }
    return undefined;
  }

  function decodeFsDocFields(
    fields: Record<string, Record<string, unknown>> | undefined
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (!fields || typeof fields !== 'object') return out;
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFsValue(v);
    }
    return out;
  }

  async function syncPublicCloudOverlayToServer(): Promise<void> {
    if (!liveWorkspaceEnvelope.initialized || !liveWorkspaceEnvelope.payload) return;
    if (Date.now() - lastPublicCloudOverlayAt < 10_000) return;
    if (inFlightCloudOverlay) {
      await inFlightCloudOverlay;
      return;
    }

    inFlightCloudOverlay = (async () => {
      try {
        const cfg = loadFirebaseAppletConfig();
        if (!cfg) return;
        const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          cfg.projectId
        )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;
        const runQueryUrl = `${base}:runQuery?key=${encodeURIComponent(cfg.apiKey)}`;

        const [configResp, pkgResp, schedResp] = await Promise.all([
          fetch(`${base}/portal_config/main?key=${encodeURIComponent(cfg.apiKey)}`).catch(() => null),
          fetch(runQueryUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              structuredQuery: {
                from: [{ collectionId: 'exam_packages' }],
                where: {
                  fieldFilter: {
                    field: { fieldPath: 'workspaceId' },
                    op: 'EQUAL',
                    value: { stringValue: 'sukod-bnhs-main' },
                  },
                },
                limit: 250,
              },
            }),
          }).catch(() => null),
          fetch(runQueryUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              structuredQuery: {
                from: [{ collectionId: 'schedules' }],
                where: {
                  compositeFilter: {
                    op: 'AND',
                    filters: [
                      {
                        fieldFilter: {
                          field: { fieldPath: 'workspaceId' },
                          op: 'EQUAL',
                          value: { stringValue: 'sukod-bnhs-main' },
                        },
                      },
                      {
                        fieldFilter: {
                          field: { fieldPath: 'assignedStudentLrns' },
                          op: 'EQUAL',
                          value: { arrayValue: {} },
                        },
                      },
                    ],
                  },
                },
                limit: 250,
              },
            }),
          }).catch(() => null),
        ]);

        let latestCloudMs = 0;
        const trackUpdateTime = (iso: unknown) => {
          if (typeof iso === 'string') {
            const ms = Date.parse(iso);
            if (Number.isFinite(ms) && ms > latestCloudMs) latestCloudMs = ms;
          }
        };

        let nextSchoolName = liveWorkspaceEnvelope.payload!.schoolName;
        let nextSchoolYear = liveWorkspaceEnvelope.payload!.schoolYear;
        let nextBanner = liveWorkspaceEnvelope.payload!.portalBanner;
        let hasCloudConfig = false;

        if (configResp && configResp.ok) {
          const cfgDoc = (await configResp.json()) as {
            updateTime?: string;
            fields?: Record<string, Record<string, unknown>>;
          };
          trackUpdateTime(cfgDoc.updateTime);
          const f = decodeFsDocFields(cfgDoc.fields);
          if (typeof f.schoolName === 'string' && f.schoolName.trim()) {
            nextSchoolName = f.schoolName.trim();
            hasCloudConfig = true;
          }
          if (typeof f.schoolYear === 'string' && f.schoolYear.trim()) {
            nextSchoolYear = f.schoolYear.trim();
            hasCloudConfig = true;
          }
          if (typeof f.bannerUrl === 'string') {
            hasCloudConfig = true;
            nextBanner = f.bannerUrl.trim()
              ? sanitizePortalBanner({
                  url: f.bannerUrl,
                  sourceType: f.bannerSourceType,
                  sourceName: f.bannerSourceName,
                  googleUrl: f.bannerGoogleUrl,
                  altText: f.bannerAltText,
                  width: f.bannerWidth,
                  height: f.bannerHeight,
                  bannerVersion: f.bannerVersion,
                  chunkCount: f.bannerChunkCount,
                  updatedAt: f.bannerUpdatedAt,
                })
              : null;
          }
        }

        let cloudPackages: SubjectExamPackage[] | null = null;
        if (pkgResp && pkgResp.ok) {
          const rows = (await pkgResp.json()) as Array<{
            document?: { updateTime?: string; fields?: Record<string, Record<string, unknown>> };
          }>;
          if (Array.isArray(rows)) {
            const parsedPkgs: SubjectExamPackage[] = [];
            for (const row of rows) {
              if (!row.document?.fields) continue;
              trackUpdateTime(row.document.updateTime);
              const d = decodeFsDocFields(row.document.fields);
              parsedPkgs.push({
                id: String(d.id || ''),
                subjectHeader: String(d.subjectHeader || ''),
                subject: String(d.subject || ''),
                department: d.department === 'SHS' ? 'SHS' : 'JHS',
                gradeLevel: String(d.gradeLevel || 'Grade 7'),
                shsCategory: d.shsCategory as SubjectExamPackage['shsCategory'],
                term: (d.term as SubjectExamPackage['term']) || 'Term 1',
                targetItemCount:
                  typeof d.targetItemCount === 'number' ? d.targetItemCount : undefined,
                examTitle: typeof d.examTitle === 'string' ? d.examTitle : undefined,
                examInstructions:
                  typeof d.examInstructions === 'string' ? d.examInstructions : undefined,
                tosEntries: Array.isArray(d.tosEntries)
                  ? (d.tosEntries as SubjectExamPackage['tosEntries'])
                  : [],
                tosSourceName:
                  typeof d.tosSourceName === 'string' ? d.tosSourceName : undefined,
                questions: Array.isArray(d.questions)
                  ? (d.questions as SubjectExamPackage['questions'])
                  : [],
                questionnaireSourceName:
                  typeof d.questionnaireSourceName === 'string'
                    ? d.questionnaireSourceName
                    : undefined,
                sourceFingerprint:
                  typeof d.sourceFingerprint === 'string' ? d.sourceFingerprint : undefined,
                tosSourceFingerprint:
                  typeof d.tosSourceFingerprint === 'string'
                    ? d.tosSourceFingerprint
                    : undefined,
                importMetadata:
                  d.importMetadata && typeof d.importMetadata === 'object'
                    ? (d.importMetadata as SubjectExamPackage['importMetadata'])
                    : undefined,
                updatedAt: String(d.updatedAtStr || new Date().toISOString()),
              });
            }
            if (parsedPkgs.length > 0) cloudPackages = parsedPkgs;
          }
        }

        let cloudPublicSchedules: ExamScheduleConfig[] | null = null;
        if (schedResp && schedResp.ok) {
          const rows = (await schedResp.json()) as Array<{
            document?: { updateTime?: string; fields?: Record<string, Record<string, unknown>> };
          }>;
          if (Array.isArray(rows)) {
            const parsedScheds: ExamScheduleConfig[] = [];
            for (const row of rows) {
              if (!row.document?.fields) continue;
              trackUpdateTime(row.document.updateTime);
              const d = decodeFsDocFields(row.document.fields);
              parsedScheds.push({
                id: String(d.id || ''),
                sectionAssessmentId: String(d.sectionAssessmentId || ''),
                subjectHeader: String(d.subjectHeader || ''),
                subject: String(d.subject || ''),
                section: String(d.section || ''),
                department: d.department === 'SHS' ? 'SHS' : 'JHS',
                gradeLevel: String(d.gradeLevel || 'Grade 7'),
                shsCategory: d.shsCategory as ExamScheduleConfig['shsCategory'],
                term: (d.term as ExamScheduleConfig['term']) || 'Term 1',
                startDateTime: String(d.startDateTime || ''),
                endDateTime: String(d.endDateTime || ''),
                totalTimeLimitMinutes: Number(d.totalTimeLimitMinutes) || 60,
                perQuestionTimeLimitMinutes: Number(d.perQuestionTimeLimitMinutes) || 0,
                passingScorePct: Number(d.passingScorePct) || 75,
                allowRetake: Boolean(d.allowRetake),
                retakeDateTime:
                  typeof d.retakeDateTime === 'string' ? d.retakeDateTime : undefined,
                randomizeQuestions: Boolean(d.randomizeQuestions),
                assignedStudentLrns: Array.isArray(d.assignedStudentLrns)
                  ? (d.assignedStudentLrns as string[])
                  : [],
                isActive: Boolean(d.isActive),
                autoVanishEnabled: Boolean(d.autoVanishEnabled),
                autoVanishAmount:
                  typeof d.autoVanishAmount === 'number' ? d.autoVanishAmount : undefined,
                autoVanishUnit:
                  d.autoVanishUnit === 'days' ||
                  d.autoVanishUnit === 'weeks' ||
                  d.autoVanishUnit === 'months' ||
                  d.autoVanishUnit === 'years'
                    ? d.autoVanishUnit
                    : undefined,
                autoVanishTime:
                  typeof d.autoVanishTime === 'string' ? d.autoVanishTime : undefined,
                autoVanishAt: typeof d.autoVanishAt === 'string' ? d.autoVanishAt : undefined,
              });
            }
            cloudPublicSchedules = parsedScheds;
          }
        }

        lastPublicCloudOverlayAt = Date.now();
        const envelopeMs = Date.parse(liveWorkspaceEnvelope.updatedAt || '') || 0;
        if (!hasCloudConfig && !cloudPackages && cloudPublicSchedules === null) return;
        if (latestCloudMs <= envelopeMs) return;

        const currentPayload = liveWorkspaceEnvelope.payload!;
        const existingTargetedSchedules = (
          Array.isArray(currentPayload.schedules)
            ? (currentPayload.schedules as ExamScheduleConfig[])
            : []
        ).filter((s) => Array.isArray(s.assignedStudentLrns) && s.assignedStudentLrns.length > 0);

        const mergedSchedules =
          cloudPublicSchedules !== null
            ? [...cloudPublicSchedules, ...existingTargetedSchedules]
            : (currentPayload.schedules as ExamScheduleConfig[]);
        const mergedPackages =
          cloudPackages !== null
            ? cloudPackages
            : (currentPayload.examPackages as SubjectExamPackage[]);

        const cleaned = applyAutoVanishCleanup(mergedSchedules, mergedPackages, Date.now());
        const nextPayload = {
          ...currentPayload,
          schoolName: nextSchoolName,
          schoolYear: nextSchoolYear,
          portalBanner: nextBanner,
          examPackages: cleaned.nextExamPackages,
          schedules: cleaned.nextSchedules,
        };
        const nextFp = crypto
          .createHash('sha256')
          .update(JSON.stringify(nextPayload))
          .digest('hex');

        if (nextFp === liveWorkspaceEnvelope.fingerprint) return;

        liveWorkspaceEnvelope = {
          ...liveWorkspaceEnvelope,
          revision: liveWorkspaceEnvelope.revision + 1,
          updatedAt: new Date(latestCloudMs).toISOString(),
          updatedByClientId: 'firestore-cloud-bridge',
          fingerprint: nextFp,
          payload: nextPayload,
        };
        saveWorkspaceEnvelopeToDisk(liveWorkspaceEnvelope);
      } catch {
        lastPublicCloudOverlayAt = Date.now();
      } finally {
        inFlightCloudOverlay = null;
      }
    })();

    await inFlightCloudOverlay;
  }

  app.get('/api/workspace/state', async (_req: Request, res: Response) => {
    await syncPublicCloudOverlayToServer();
    pruneAutoVanishedExamsOnServer();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      initialized: liveWorkspaceEnvelope.initialized,
      revision: liveWorkspaceEnvelope.revision,
      updatedAt: liveWorkspaceEnvelope.updatedAt,
      updatedByClientId: liveWorkspaceEnvelope.updatedByClientId,
      fingerprint: liveWorkspaceEnvelope.fingerprint,
      baselineVersion: liveWorkspaceEnvelope.baselineVersion || '',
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

  // ==================== PORTAL GIF BANNER ROUTES (2210 × 315 px) ====================
  // In-memory cache for Firestore-hydrated banner so Live Published serves the Preview banner
  // immediately even when ephemeral container disk has no local .sukod-portal-banner.gif
  let cachedCloudBannerMeta: { fetchedAt: number; banner: ServerPortalBannerConfig | null } | null = null;
  let cachedCloudBannerGif: { version: string; buffer: Buffer } | null = null;

  function invalidateCloudBannerCache() {
    cachedCloudBannerMeta = null;
    cachedCloudBannerGif = null;
  }

  function loadFirebaseAppletConfig(): {
    projectId: string;
    firestoreDatabaseId: string;
    apiKey: string;
  } | null {
    try {
      const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
      if (!fs.existsSync(cfgPath)) return null;
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
        apiKey?: string;
      };
      if (!raw.projectId || !raw.apiKey) return null;
      return {
        projectId: raw.projectId,
        firestoreDatabaseId: raw.firestoreDatabaseId || '(default)',
        apiKey: raw.apiKey,
      };
    } catch {
      return null;
    }
  }

  async function fetchCloudBannerMetaFromFirestore(
    forceRefresh = false
  ): Promise<ServerPortalBannerConfig | null> {
    if (
      !forceRefresh &&
      cachedCloudBannerMeta &&
      Date.now() - cachedCloudBannerMeta.fetchedAt < 15_000
    ) {
      return cachedCloudBannerMeta.banner;
    }
    const cfg = loadFirebaseAppletConfig();
    if (!cfg) return null;
    try {
      const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        cfg.projectId
      )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;
      const resp = await fetch(`${base}/portal_config/main?key=${encodeURIComponent(cfg.apiKey)}`);
      if (!resp.ok) {
        cachedCloudBannerMeta = { fetchedAt: Date.now(), banner: null };
        return null;
      }
      const docJson = (await resp.json()) as {
        fields?: Record<string, { stringValue?: string; integerValue?: string; doubleValue?: number }>;
      };
      const f = docJson.fields || {};
      const str = (k: string) => (typeof f[k]?.stringValue === 'string' ? f[k].stringValue!.trim() : '');
      const num = (k: string, fallback: number) => {
        const raw = f[k]?.integerValue ?? f[k]?.doubleValue;
        const parsed = Number(raw);
        return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback;
      };
      const bannerUrl = str('bannerUrl');
      if (!bannerUrl) {
        cachedCloudBannerMeta = { fetchedAt: Date.now(), banner: null };
        return null;
      }
      const banner: ServerPortalBannerConfig = {
        url: bannerUrl,
        sourceType: str('bannerSourceType') === 'google' ? 'google' : 'local',
        sourceName: str('bannerSourceName') || 'portal-banner.gif',
        googleUrl: str('bannerGoogleUrl') || undefined,
        altText: str('bannerAltText') || undefined,
        width: num('bannerWidth', 2210),
        height: num('bannerHeight', 315),
        bannerVersion: str('bannerVersion') || undefined,
        chunkCount: num('bannerChunkCount', 0) || undefined,
        updatedAt: str('bannerUpdatedAt') || new Date().toISOString(),
      };
      cachedCloudBannerMeta = { fetchedAt: Date.now(), banner };
      return banner;
    } catch {
      return cachedCloudBannerMeta?.banner ?? null;
    }
  }

  async function fetchCloudBannerGifFromFirestore(
    banner: ServerPortalBannerConfig
  ): Promise<Buffer | null> {
    if (!banner.bannerVersion || !banner.chunkCount || banner.chunkCount <= 0) {
      return null;
    }
    if (
      cachedCloudBannerGif &&
      cachedCloudBannerGif.version === banner.bannerVersion &&
      cachedCloudBannerGif.buffer.length > 0
    ) {
      return cachedCloudBannerGif.buffer;
    }
    const cfg = loadFirebaseAppletConfig();
    if (!cfg) return null;
    try {
      const cleanVer = banner.bannerVersion.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
      const count = Math.min(80, Math.max(1, Math.round(banner.chunkCount)));
      const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        cfg.projectId
      )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;
      const chunkResults = await Promise.all(
        Array.from({ length: count }, async (_, idx) => {
          const docId = `banner_${cleanVer}_${idx}`;
          const resp = await fetch(
            `${base}/portal_banner_chunks/${encodeURIComponent(docId)}?key=${encodeURIComponent(
              cfg.apiKey
            )}`
          );
          if (!resp.ok) return null;
          const j = (await resp.json()) as {
            fields?: { chunkData?: { stringValue?: string } };
          };
          return j.fields?.chunkData?.stringValue || null;
        })
      );
      if (chunkResults.some((part) => !part)) return null;
      const gifBuf = Buffer.from(chunkResults.join(''), 'base64');
      validateGifBuffer(gifBuf);
      cachedCloudBannerGif = { version: banner.bannerVersion, buffer: gifBuf };
      try {
        savePersistedBannerGif(gifBuf);
        savePersistedBannerMeta(banner);
      } catch {
        // Ignore read-only disk environments
      }
      return gifBuf;
    } catch {
      return null;
    }
  }

  app.get('/api/banner/meta', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const localMeta = loadPersistedBannerMeta();
    if (localMeta) {
      res.json({ banner: localMeta });
      return;
    }
    const cloudMeta = await fetchCloudBannerMetaFromFirestore(false);
    res.json({ banner: cloudMeta });
  });

  app.get('/api/banner/image', async (req: Request, res: Response) => {
    try {
      const requestedVersion = typeof req.query.v === 'string' ? req.query.v.trim() : '';
      const localMeta = loadPersistedBannerMeta();
      const localMatchesRequest =
        fs.existsSync(PORTAL_BANNER_FILE) &&
        (!requestedVersion ||
          Boolean(localMeta?.url?.includes(`v=${requestedVersion}`)) ||
          Boolean(localMeta?.bannerVersion?.includes(requestedVersion)));

      if (localMatchesRequest) {
        const gifBuffer = fs.readFileSync(PORTAL_BANNER_FILE);
        res.setHeader('Content-Type', 'image/gif');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(gifBuffer);
        return;
      }

      // Hydrate active GIF banner directly from Firestore chunks (Preview -> Live Published sync)
      const cloudMeta = await fetchCloudBannerMetaFromFirestore(Boolean(requestedVersion));
      if (cloudMeta) {
        const cloudBuf = await fetchCloudBannerGifFromFirestore(cloudMeta);
        if (cloudBuf) {
          res.setHeader('Content-Type', 'image/gif');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(cloudBuf);
          return;
        }
      }

      const fallbackMeta = cloudMeta || localMeta;
      if (fallbackMeta?.googleUrl) {
        try {
          const downloaded = await downloadGifFromGoogleOrHttpsLink(fallbackMeta.googleUrl, null);
          validateGifBuffer(downloaded.buffer);
          savePersistedBannerGif(downloaded.buffer);
          res.setHeader('Content-Type', 'image/gif');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(downloaded.buffer);
          return;
        } catch {
          // Fall through to local file or 404
        }
      }

      if (fs.existsSync(PORTAL_BANNER_FILE)) {
        const gifBuffer = fs.readFileSync(PORTAL_BANNER_FILE);
        res.setHeader('Content-Type', 'image/gif');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(gifBuffer);
        return;
      }

      if (fs.existsSync(PUBLISHED_BANNER_FILE)) {
        const gifBuffer = fs.readFileSync(PUBLISHED_BANNER_FILE);
        res.setHeader('Content-Type', 'image/gif');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(gifBuffer);
        return;
      }

      res.status(404).json({ error: 'Portal banner image not found.' });
    } catch {
      res.status(500).json({ error: 'Failed to serve portal banner.' });
    }
  });

  app.post('/api/banner/upload', (req: Request, res: Response) => {
    try {
      const { fileBase64, fileName, altText } = (req.body || {}) as {
        fileBase64?: unknown;
        fileName?: unknown;
        altText?: unknown;
      };
      if (typeof fileBase64 !== 'string' || !fileBase64.trim()) {
        res.status(400).json({ error: 'Please select a .gif file to upload.' });
        return;
      }
      const cleanedBase64 = fileBase64.replace(/^data:image\/gif;base64,/i, '').trim();
      const buffer = Buffer.from(cleanedBase64, 'base64');
      const { width, height } = validateGifBuffer(buffer);
      savePersistedBannerGif(buffer);

      const nowIso = new Date().toISOString();
      const cleanName =
        typeof fileName === 'string' && fileName.trim()
          ? fileName.trim().slice(0, 200)
          : 'portal-banner.gif';
      const cleanAlt =
        typeof altText === 'string' && altText.trim()
          ? altText.trim().slice(0, 200)
          : undefined;

      const versionStamp = Date.now();
      const bannerVersion = `bv_${versionStamp}`;
      const chunkCount = Math.ceil(cleanedBase64.length / 200_000);
      const banner: ServerPortalBannerConfig = {
        url: `/api/banner/image?v=${versionStamp}`,
        sourceType: 'local',
        sourceName: cleanName.toLowerCase().endsWith('.gif') ? cleanName : `${cleanName}.gif`,
        altText: cleanAlt,
        width,
        height,
        bannerVersion,
        chunkCount: chunkCount <= 80 ? chunkCount : undefined,
        updatedAt: nowIso,
      };
      savePersistedBannerMeta(banner);
      invalidateCloudBannerCache();
      res.json({ banner, bannerBase64: cleanedBase64 });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to upload GIF banner.',
      });
    }
  });

  app.post('/api/banner/from-google-link', async (req: Request, res: Response) => {
    try {
      const { googleUrl, altText } = (req.body || {}) as {
        googleUrl?: unknown;
        altText?: unknown;
      };
      if (typeof googleUrl !== 'string' || !googleUrl.trim()) {
        res.status(400).json({ error: 'Please paste a Google Drive or Google image GIF link.' });
        return;
      }
      const bearerToken = extractBearerTokenFromReq(req);
      const { buffer, fileName } = await downloadGifFromGoogleOrHttpsLink(
        googleUrl.trim(),
        bearerToken
      );
      const { width, height } = validateGifBuffer(buffer);
      savePersistedBannerGif(buffer);

      const nowIso = new Date().toISOString();
      const cleanAlt =
        typeof altText === 'string' && altText.trim()
          ? altText.trim().slice(0, 200)
          : undefined;
      const base64Data = buffer.toString('base64');
      const versionStamp = Date.now();
      const bannerVersion = `bv_${versionStamp}`;
      const chunkCount = Math.ceil(base64Data.length / 200_000);

      const banner: ServerPortalBannerConfig = {
        url: `/api/banner/image?v=${versionStamp}`,
        sourceType: 'google',
        sourceName: fileName.slice(0, 200),
        googleUrl: googleUrl.trim().slice(0, 500),
        altText: cleanAlt,
        width,
        height,
        bannerVersion,
        chunkCount: chunkCount <= 80 ? chunkCount : undefined,
        updatedAt: nowIso,
      };
      savePersistedBannerMeta(banner);
      invalidateCloudBannerCache();
      res.json({ banner, bannerBase64: base64Data });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to load GIF banner from Google link.',
      });
    }
  });

  app.patch('/api/banner', async (req: Request, res: Response) => {
    try {
      const existing = loadPersistedBannerMeta() || (await fetchCloudBannerMetaFromFirestore(false));
      if (!existing) {
        res.status(404).json({ error: 'No active portal banner found to edit.' });
        return;
      }
      const { altText, sourceName } = (req.body || {}) as {
        altText?: unknown;
        sourceName?: unknown;
      };
      const updated: ServerPortalBannerConfig = {
        ...existing,
        altText:
          typeof altText === 'string' ? altText.trim().slice(0, 200) || undefined : existing.altText,
        sourceName:
          typeof sourceName === 'string' && sourceName.trim()
            ? sourceName.trim().slice(0, 200)
            : existing.sourceName,
        updatedAt: new Date().toISOString(),
      };
      savePersistedBannerMeta(updated);
      invalidateCloudBannerCache();
      res.json({ banner: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update banner settings.',
      });
    }
  });

  app.delete('/api/banner', (_req: Request, res: Response) => {
    savePersistedBannerMeta(null);
    invalidateCloudBannerCache();
    res.json({ ok: true });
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

  // 1. Fetch any Google Docs / Sheets / Slides / Drive file via server (uses OAuth Bearer token via Drive API v3 when connected, or public share fallback)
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
      const bearerToken = extractBearerTokenFromReq(req);
      if (bearerToken) {
        try {
          const authFetched = await fetchGoogleDriveWithBearerToken(googleUrl, bearerToken);
          res.json({
            fileBase64: authFetched.buffer.toString('base64'),
            mimeType: authFetched.mimeType,
            fileName: authFetched.fileName,
            via: 'drive_oauth',
          });
          return;
        } catch {
          // Fall through to public link fetch if token lacked access to a public file
        }
      }
      const mode: 'excel' | 'text' | 'raw' =
        preferFormat === 'text' || preferFormat === 'raw' ? preferFormat : 'excel';
      const fetched = await fetchValidatedGoogleFile(googleUrl, mode);
      res.json({
        fileBase64: fetched.buffer.toString('base64'),
        mimeType: fetched.mimeType,
        fileName: fetched.fileName,
        via: 'public_link',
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
    hasher.update('v2|');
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

  // 2. Parse uploaded Test Questionnaire (Hybrid: Deterministic Verbatim FIRST -> Strict Scanned OCR Fallback ONLY for images/scanned PDFs)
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
        message:
          Array.isArray(inlineImages) && inlineImages.length > 0
            ? `Running strict verbatim OCR on scanned pages${pageRangeLabel ? ` (${pageRangeLabel})` : ''}...`
            : googleUrl
            ? 'Downloading original questionnaire from Google link...'
            : 'Reading original questionnaire document verbatim...',
      });
    }

    try {
      const cacheKey = buildExtractionCacheKey({
        kind: 'questionnaire',
        googleUrl,
        fileBase64,
        textContent,
        inlineImages,
        pageRangeLabel,
      });
      const cached = getCachedServerExtraction(cacheKey);
      if (cached) {
        if (wantStream) {
          sendSse({ type: 'done', ...cached, fromCache: true });
          res.end();
        } else {
          res.json({ ...cached, fromCache: true });
        }
        return;
      }

      // Path A: Scanned PDF page raster chunks (from browser PDF renderer)
      if (Array.isArray(inlineImages) && inlineImages.length > 0) {
        const ocrParts = inlineImages
          .slice(0, 8)
          .filter((img) => img && typeof img.data === 'string' && img.data.length > 0)
          .map((img) => ({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: img.data,
            },
          }));
        if (ocrParts.length === 0) {
          throw new Error('No valid scanned page images were provided.');
        }
        sendSse({
          type: 'status',
          stage: 'extracting_questions',
          message: `Transcribing scanned questionnaire verbatim${
            pageRangeLabel ? ` (${pageRangeLabel})` : ''
          }...`,
        });
        const ocrResult = await runVerbatimOcrQuestionnaire({
          parts: ocrParts,
          pageRangeLabel,
          subjectHeader,
        });
        const donePayload = {
          fileName: fileName || 'Scanned_Questionnaire.pdf',
          questions: ocrResult.questions,
          examTitle: ocrResult.examTitle,
          examInstructions: ocrResult.examInstructions,
          rawExtractedText: ocrResult.rawTranscript,
          mode: 'ocr_vision',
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

      // Path B: Deterministic Verbatim Extraction FIRST (with automatic embedded-image OCR & verbatim fallback)
      const bearerToken = extractBearerTokenFromReq(req);
      const prepared = await extractDocumentTextVerbatim({
        fileBase64,
        mimeType,
        fileName,
        textContent,
        googleUrl,
        bearerToken,
      });

      const tosHint = (tosEntries || []).map((t, i) => ({
        id: `tos-hint-${i}`,
        competencyCode: t.competencyCode || '',
        competency: t.competency,
        itemNumbers: t.itemNumbers,
        cognitiveLevel: 'Understanding',
      }));

      const rawText = (prepared.extractedText || '').trim();
      const splitDoc = rawText ? splitIntegratedExamDocument(rawText) : null;
      const headerMeta = rawText
        ? extractExamHeaderMetadata(splitDoc?.questionnaireText || rawText)
        : { examTitle: '', examInstructions: '' };

      const hasSubstantiveText =
        rawText.length >= 80 && (rawText.match(/[A-Za-z]{2,}/g) || []).length >= 12;

      // 1. Instant structured deterministic extraction (isolates Questionnaire + applies Answer Key, excludes TOS)
      let exactQuestions = rawText
        ? parseQuestionnaireTextLocally(rawText, tosHint, {
            allowUnnumberedFallback: false,
          })
        : [];
      let resolvedMode: 'verbatim' | 'ocr_vision' = 'verbatim';
      let resolvedTitle = headerMeta.examTitle;
      let resolvedInstructions = headerMeta.examInstructions;
      let resolvedTranscript = rawText;

      // 2. Screenshot-only DOCX (no substantive text) -> OCR embedded images verbatim
      if (
        exactQuestions.length === 0 &&
        !hasSubstantiveText &&
        prepared.embeddedImages &&
        prepared.embeddedImages.length > 0
      ) {
        try {
          sendSse({
            type: 'status',
            stage: 'extracting_questions',
            message: 'Reading embedded questionnaire images verbatim...',
          });
          const ocrResult = await runVerbatimOcrQuestionnaire({
            parts: prepared.embeddedImages.map((img) => ({ inlineData: img })),
            subjectHeader,
          });
          if (ocrResult.questions.length > 0) {
            exactQuestions = ocrResult.questions;
            resolvedMode = 'ocr_vision';
            if (!resolvedTitle && ocrResult.examTitle) resolvedTitle = ocrResult.examTitle;
            if (!resolvedInstructions && ocrResult.examInstructions) {
              resolvedInstructions = ocrResult.examInstructions;
            }
            if (ocrResult.rawTranscript) resolvedTranscript = ocrResult.rawTranscript;
          }
        } catch {
          // Continue to text fallbacks below if OCR is unavailable
        }
      }

      // 3. Scanned image (JPG/PNG) or PDF sent as binary -> Strict Verbatim OCR transcription
      if (exactQuestions.length === 0 && prepared.inlinePart) {
        sendSse({
          type: 'status',
          stage: 'extracting_questions',
          message: 'Scanned document detected — running strict verbatim OCR transcription...',
        });
        const ocrResult = await runVerbatimOcrQuestionnaire({
          parts: [{ inlineData: prepared.inlinePart }],
          subjectHeader,
        });
        if (ocrResult.questions.length > 0) {
          exactQuestions = ocrResult.questions;
          resolvedMode = 'ocr_vision';
          if (!resolvedTitle && ocrResult.examTitle) resolvedTitle = ocrResult.examTitle;
          if (!resolvedInstructions && ocrResult.examInstructions) {
            resolvedInstructions = ocrResult.examInstructions;
          }
          if (ocrResult.rawTranscript) resolvedTranscript = ocrResult.rawTranscript;
        }
      }

      // 4. Instant deterministic verbatim fallback (zero slow LLM wait on readable text documents)
      if (exactQuestions.length === 0 && rawText) {
        exactQuestions = parseQuestionnaireTextLocally(rawText, tosHint, {
          allowUnnumberedFallback: true,
        });
      }

      if (exactQuestions.length > 0) {
        const donePayload = {
          fileName: prepared.resolvedFileName,
          questions: exactQuestions,
          examTitle: resolvedTitle,
          examInstructions: resolvedInstructions,
          rawExtractedText: resolvedTranscript.slice(0, 30000),
          mode: resolvedMode,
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

      throw new Error(
        'That file appears to be empty or unreadable. Please check that the document contains text or clear scanned pages.'
      );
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

  // 3. Parse uploaded Table of Specifications (TOS) (Deterministic FIRST -> Strict Scanned OCR Fallback)
  app.post('/api/parse-tos', async (req: Request, res: Response) => {
    const {
      fileBase64,
      mimeType,
      fileName,
      textContent,
      googleUrl,
      subjectHeader,
      inlineImages,
      stream: wantStream,
    } = req.body as {
      fileBase64?: string;
      mimeType?: string;
      fileName?: string;
      textContent?: string;
      googleUrl?: string;
      subjectHeader?: string;
      inlineImages?: Array<{ mimeType: string; data: string }>;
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
          : 'Reading uploaded TOS document verbatim...',
      });
    }

    try {
      const cacheKey = buildExtractionCacheKey({
        kind: 'tos',
        googleUrl,
        fileBase64,
        textContent,
        inlineImages,
      });
      const cached = getCachedServerExtraction(cacheKey);
      if (cached) {
        if (wantStream) {
          sendSse({ type: 'done', ...cached, fromCache: true });
          res.end();
        } else {
          res.json({ ...cached, fromCache: true });
        }
        return;
      }

      if (Array.isArray(inlineImages) && inlineImages.length > 0) {
        const ocrParts = inlineImages
          .slice(0, 8)
          .filter((img) => img && typeof img.data === 'string' && img.data.length > 0)
          .map((img) => ({
            inlineData: {
              mimeType: img.mimeType || 'image/jpeg',
              data: img.data,
            },
          }));
        const entries = await runVerbatimOcrTos({ parts: ocrParts, subjectHeader });
        if (entries.length === 0) {
          throw new Error('Could not detect TOS rows from the scanned pages.');
        }
        const donePayload = {
          fileName: fileName || 'Scanned_TOS.pdf',
          entries,
          mode: 'ocr_vision',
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

      const bearerToken = extractBearerTokenFromReq(req);
      const prepared = await extractDocumentTextVerbatim({
        fileBase64,
        mimeType,
        fileName,
        textContent,
        googleUrl,
        bearerToken,
      });

      const rawTosText = (prepared.extractedText || '').trim();
      const hasSubstantiveTosText =
        rawTosText.length >= 80 && (rawTosText.match(/[A-Za-z]{2,}/g) || []).length >= 12;

      // 1. Instant deterministic TOS extraction (automatically isolates ONLY the TOS section from integrated docs)
      let exactEntries = rawTosText
        ? parseTOSTextLocally(rawTosText, { allowFallback: false })
        : [];
      let tosMode: 'verbatim' | 'ocr_vision' = 'verbatim';

      // 2. Screenshot-only DOCX -> Verbatim OCR on embedded images
      if (
        exactEntries.length === 0 &&
        !hasSubstantiveTosText &&
        prepared.embeddedImages &&
        prepared.embeddedImages.length > 0
      ) {
        try {
          sendSse({
            type: 'status',
            stage: 'extracting_tos',
            message: 'Reading embedded TOS image verbatim...',
          });
          const ocrEntries = await runVerbatimOcrTos({
            parts: prepared.embeddedImages.slice(0, 4).map((img) => ({ inlineData: img })),
            subjectHeader,
          });
          if (ocrEntries.length > 0) {
            exactEntries = ocrEntries;
            tosMode = 'ocr_vision';
          }
        } catch {
          // Continue to deterministic fallback below
        }
      }

      // 3. Scanned image or PDF binary -> Verbatim OCR
      if (exactEntries.length === 0 && prepared.inlinePart) {
        sendSse({
          type: 'status',
          stage: 'extracting_tos',
          message: 'Scanned TOS detected — running strict verbatim OCR table extraction...',
        });
        const ocrEntries = await runVerbatimOcrTos({
          parts: [{ inlineData: prepared.inlinePart }],
          subjectHeader,
        });
        if (ocrEntries.length > 0) {
          exactEntries = ocrEntries;
          tosMode = 'ocr_vision';
        }
      }

      // 4. Guaranteed instant TOS fallback on readable text (extracts ONLY TOS without blocking errors)
      if (exactEntries.length === 0 && rawTosText) {
        exactEntries = parseTOSTextLocally(rawTosText, { allowFallback: true });
      }

      if (exactEntries.length > 0) {
        const donePayload = {
          fileName: prepared.resolvedFileName,
          entries: exactEntries,
          mode: tosMode,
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

      throw new Error(
        'That file appears to be empty or unreadable. Please check that the document contains text or clear scanned pages.'
      );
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

  // 4. Unified Zero-AI Fast Questionnaire + TOS Extractor (multipart/form-data OR Google Drive link)
  // Pure in-memory Buffer (zero disk I/O), parallel Questionnaire + TOS parsing, exact Question #1 verbatim parity.
  const FAST_EXTRACT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB per file
  const fastUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: FAST_EXTRACT_MAX_BYTES,
      files: 2,
      fields: 12,
    },
  });

  const handleFastMultipart = (req: Request, res: Response, next: NextFunction) => {
    const ct = (req.headers['content-type'] || '').toLowerCase();
    if (!ct.includes('multipart/form-data')) {
      next();
      return;
    }
    fastUpload.fields([
      { name: 'questionnaire', maxCount: 1 },
      { name: 'tos', maxCount: 1 },
    ])(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: 'Uploaded file exceeds the 10 MB limit.',
          });
          return;
        }
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid multipart file upload.',
        });
        return;
      }
      next();
    });
  };

  async function resolveDriveFileFast(
    rawUrl: string,
    preferFormat: 'excel' | 'raw',
    bearerToken: string | null
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    const effectiveToken =
      bearerToken || (process.env.GOOGLE_DRIVE_ACCESS_TOKEN || '').trim() || null;

    if (effectiveToken) {
      try {
        return await fetchGoogleDriveWithBearerToken(rawUrl, effectiveToken);
      } catch {
        // Fall through to validated public Google Drive / Docs / Sheets download
      }
    }
    return fetchValidatedGoogleFile(rawUrl, preferFormat);
  }

  app.post('/api/extract-questionnaire', handleFastMultipart, async (req: Request, res: Response) => {
    const startMs = performance.now();

    try {
      const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const qUploaded = filesMap.questionnaire?.[0];
      const tosUploaded = filesMap.tos?.[0];
      const bodyObj = (req.body || {}) as Record<string, unknown>;
      const driveUrl = typeof bodyObj.driveUrl === 'string' ? bodyObj.driveUrl.trim() : '';
      const tosDriveUrl =
        typeof bodyObj.tosDriveUrl === 'string' ? bodyObj.tosDriveUrl.trim() : '';
      const bearerToken = extractBearerTokenFromReq(req);

      if (!qUploaded && !driveUrl) {
        res.status(400).json({
          error: "Provide either a 'questionnaire' file upload or a 'driveUrl' Google Drive link.",
        });
        return;
      }

      // Resolve Questionnaire bytes and optional TOS bytes in parallel for maximum speed
      const resolveQuestionnaireInput = async (): Promise<{
        buffer: Buffer;
        fileName: string;
        mimeType: string;
        source: 'upload' | 'google_drive';
      }> => {
        if (qUploaded) {
          if (qUploaded.size === 0 || qUploaded.size > FAST_EXTRACT_MAX_BYTES) {
            throw new Error('Questionnaire file must be non-empty and 10 MB or smaller.');
          }
          return {
            buffer: qUploaded.buffer,
            fileName: qUploaded.originalname || 'questionnaire',
            mimeType: qUploaded.mimetype || '',
            source: 'upload',
          };
        }
        const fetched = await resolveDriveFileFast(driveUrl, 'raw', bearerToken);
        if (fetched.buffer.byteLength > FAST_EXTRACT_MAX_BYTES) {
          throw new Error('Google Drive questionnaire file exceeds the 10 MB limit.');
        }
        return {
          buffer: fetched.buffer,
          fileName: fetched.fileName,
          mimeType: fetched.mimeType,
          source: 'google_drive',
        };
      };

      const resolveTosInput = async (): Promise<{
        entries: TOSEntry[];
        tosSource: 'upload' | 'google_drive' | null;
        tosFileName: string | null;
      }> => {
        if (tosUploaded && tosUploaded.size > 0) {
          if (tosUploaded.size > FAST_EXTRACT_MAX_BYTES) {
            throw new Error('TOS file must be 10 MB or smaller.');
          }
          const kind = detectFastDocumentKind(
            tosUploaded.buffer,
            tosUploaded.originalname,
            tosUploaded.mimetype
          );
          if (!kind || kind === 'image') {
            throw new Error(
              'Unsupported TOS format for fast zero-AI extraction. Use .xlsx, .xls, .csv, .docx, .pdf, or .txt.'
            );
          }
          let entries: TOSEntry[] = [];
          if (kind === 'xlsx') {
            entries = parseTOSSpreadsheetBuffer(bufferToArrayBufferCopy(tosUploaded.buffer));
          }
          if (entries.length === 0) {
            const tosText = await extractTextFastFromBuffer(tosUploaded.buffer, kind, 'tos');
            if (tosText.trim()) {
              entries = parseTOSTextLocally(tosText, { allowFallback: true });
            }
          }
          return {
            entries,
            tosSource: 'upload',
            tosFileName: tosUploaded.originalname || 'TOS',
          };
        }

        if (tosDriveUrl) {
          const fetched = await resolveDriveFileFast(tosDriveUrl, 'excel', bearerToken);
          if (fetched.buffer.byteLength > FAST_EXTRACT_MAX_BYTES) {
            throw new Error('TOS Google Drive file exceeds the 10 MB limit.');
          }
          const kind = detectFastDocumentKind(fetched.buffer, fetched.fileName, fetched.mimeType);
          if (!kind || kind === 'image') {
            throw new Error(
              'Unsupported TOS file type from Google Drive. Use Google Sheets, .xlsx, .csv, .docx, or text-based .pdf.'
            );
          }
          let entries: TOSEntry[] = [];
          if (kind === 'xlsx') {
            entries = parseTOSSpreadsheetBuffer(bufferToArrayBufferCopy(fetched.buffer));
          }
          if (entries.length === 0) {
            const tosText = await extractTextFastFromBuffer(fetched.buffer, kind, 'tos');
            if (tosText.trim()) {
              entries = parseTOSTextLocally(tosText, { allowFallback: true });
            }
          }
          return {
            entries,
            tosSource: 'google_drive',
            tosFileName: fetched.fileName,
          };
        }

        return { entries: [], tosSource: null, tosFileName: null };
      };

      const [qInput, tosResolved] = await Promise.all([
        resolveQuestionnaireInput(),
        resolveTosInput(),
      ]);

      const qKind = detectFastDocumentKind(qInput.buffer, qInput.fileName, qInput.mimeType);
      if (!qKind || qKind === 'image') {
        res.status(422).json({
          error:
            'Image-only file detected. Upload an editable .docx, text-based .pdf, .xlsx, .csv, or .txt file for instant zero-AI extraction.',
          needsOcr: true,
        });
        return;
      }

      let rawQuestions: ExamQuestion[] = [];
      let embeddedTosEntries: TOSEntry[] = [];
      let rawText = '';

      if (qKind === 'xlsx') {
        const ab = bufferToArrayBufferCopy(qInput.buffer);
        rawQuestions = parseQuestionnaireSpreadsheetBuffer(ab);
        if (tosResolved.entries.length === 0) {
          embeddedTosEntries = parseTOSSpreadsheetBuffer(ab);
        }
        if (rawQuestions.length === 0) {
          rawText = extractSpreadsheetAsText(ab, 'questionnaire');
        }
      } else {
        rawText = await extractTextFastFromBuffer(qInput.buffer, qKind, 'questionnaire');
      }

      let examTitle = '';
      let examInstructions = '';
      if (rawText.trim()) {
        const splitDoc = splitIntegratedExamDocument(rawText);
        const headerMeta = extractExamHeaderMetadata(splitDoc.questionnaireText || rawText);
        examTitle = headerMeta.examTitle;
        examInstructions = headerMeta.examInstructions;

        if (tosResolved.entries.length === 0 && splitDoc.hasTosSection) {
          embeddedTosEntries = parseTOSTextLocally(splitDoc.tosText, { allowFallback: false });
        }

        const effectiveTosHint =
          tosResolved.entries.length > 0 ? tosResolved.entries : embeddedTosEntries;

        if (rawQuestions.length === 0) {
          rawQuestions = parseQuestionnaireTextLocally(rawText, effectiveTosHint, {
            allowUnnumberedFallback: false,
          });
        }
        if (rawQuestions.length === 0 && rawText.trim().length >= 20) {
          rawQuestions = parseQuestionnaireTextLocally(rawText, effectiveTosHint, {
            allowUnnumberedFallback: true,
          });
        }
      }

      if (rawQuestions.length === 0) {
        res.status(422).json({
          error:
            'No readable text layer found in that file. If uploading a scanned PDF, verify it contains selectable text or let SUKOD run scanned OCR fallback.',
          needsOcr: qKind === 'pdf',
        });
        return;
      }

      const finalTosEntries =
        tosResolved.entries.length > 0 ? tosResolved.entries : embeddedTosEntries;
      const finalTosSource =
        tosResolved.tosSource ?? (embeddedTosEntries.length > 0 ? 'integrated' : null);
      const finalTosFileName =
        tosResolved.tosFileName ??
        (embeddedTosEntries.length > 0 ? `${qInput.fileName} (Integrated TOS)` : null);

      const aligned = alignQuestionsWithTOS(rawQuestions, finalTosEntries);
      const sortedQuestions = [...aligned.alignedQuestions].sort(
        (a, b) => (a.originalQuestionNumber ?? a.itemNumber) - (b.originalQuestionNumber ?? b.itemNumber)
      );

      const answerKey: Record<number, 'A' | 'B' | 'C' | 'D'> = {};
      for (const q of sortedQuestions) {
        if (q.answerVerified) {
          answerKey[q.originalQuestionNumber ?? q.itemNumber] = q.correctAnswer;
        }
      }

      const totalPoints = Number(
        sortedQuestions
          .reduce((sum, q) => sum + (typeof q.points === 'number' && Number.isFinite(q.points) ? q.points : 1), 0)
          .toFixed(2)
      );
      const elapsedMs = Math.max(1, Math.round(performance.now() - startMs));

      res.status(200).json({
        source: qInput.source,
        tosSource: finalTosSource,
        fileName: qInput.fileName,
        fileType: qKind,
        tosFileName: finalTosFileName,
        examTitle,
        examInstructions,
        rawExtractedText: rawText.slice(0, 30000),
        questionCount: sortedQuestions.length,
        totalPoints,
        questions: sortedQuestions,
        tosEntries: finalTosEntries,
        answerKey,
        elapsedMs,
        mode: 'deterministic',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to extract questionnaire and TOS.';
      res.status(422).json({ error: message });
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

  return app;
}

async function startStandaloneServer() {
  const app = createApiApp();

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

if (!process.env.VERCEL) {
  startStandaloneServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

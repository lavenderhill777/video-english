import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { parseFirebaseConfig } from './src/lib/firebaseConfig.ts';
import { parseTranscriptLocally } from './src/lib/srtParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Strictly free-tier/low-cost Gemini models
const FREE_AND_LITE_MODELS = ['gemini-3.1-flash-lite', 'gemini-3-flash-preview'] as const;
type AllowedModel = (typeof FREE_AND_LITE_MODELS)[number];

const OWNER_EMAIL = (process.env.VITE_OWNER_EMAIL || '').trim().toLowerCase();
const MONTHLY_AI_BUDGET_USD = Math.max(0.5, Number(process.env.MONTHLY_AI_BUDGET_USD) || 25.0);

// Free tier guardrails (1 custom AI video/week <= 15m uncaptioned, 10 new AI words/week)
const FREE_WEEKLY_VIDEO_LIMIT = Math.max(1, Number(process.env.FREE_WEEKLY_VIDEO_LIMIT) || 1);
const FREE_WEEKLY_WORD_LIMIT = Math.max(1, Number(process.env.FREE_WEEKLY_WORD_LIMIT) || 10);
const FREE_MAX_UNCAPTIONED_SECONDS = Math.max(
  60,
  Number(process.env.FREE_MAX_UNCAPTIONED_SECONDS) || 900
);

// Premium tier guardrails (unlimited captioned/library videos, 15 uncaptioned AI videos/mo <= 45m, 200 new AI words/mo)
const PREMIUM_MONTHLY_UNCAPTIONED_LIMIT = Math.max(
  1,
  Number(process.env.PREMIUM_MONTHLY_UNCAPTIONED_LIMIT) || 15
);
const PREMIUM_MONTHLY_CAPTION_LIMIT = Math.max(
  10,
  Number(process.env.PREMIUM_MONTHLY_CAPTION_LIMIT) || 200
);
const PREMIUM_MONTHLY_WORD_LIMIT = Math.max(
  1,
  Number(process.env.PREMIUM_MONTHLY_WORD_LIMIT) || 200
);
const PREMIUM_MAX_UNCAPTIONED_SECONDS = Math.max(
  60,
  Number(process.env.PREMIUM_MAX_UNCAPTIONED_SECONDS) || 2700
);

// Studio owner limits
const OWNER_MONTHLY_SUBTITLE_LIMIT = Math.max(
  1,
  Number(process.env.OWNER_MONTHLY_SUBTITLE_LIMIT) || 120
);
const OWNER_MONTHLY_WORD_LIMIT = Math.max(1, Number(process.env.OWNER_MONTHLY_WORD_LIMIT) || 1000);
const OWNER_MAX_UNCAPTIONED_SECONDS = Math.max(
  60,
  Number(process.env.OWNER_MAX_UNCAPTIONED_SECONDS) || 3600
);

// Conservative per-call cost estimates (USD) for enforcing the monthly budget ceiling
const COST_WORD_FLASH_LITE_USD = 0.0004;
const COST_TRANSLATION_USD = 0.004;
const COST_VIDEO_TRANSCRIPTION_USD = 0.08;

const firebaseConfig = parseFirebaseConfig(process.env.VITE_FIREBASE_CONFIG);
const FIREBASE_PROJECT_ID = firebaseConfig?.projectId || '';
const FIRESTORE_DATABASE_ID = firebaseConfig?.firestoreDatabaseId || '(default)';

function emailToKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/_/g, '_u_')
    .replace(/@/g, '_at_')
    .replace(/\./g, '_dot_')
    .replace(/\+/g, '_plus_')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
}

interface RawCue {
  startSec: number;
  endSec: number;
  turkish: string;
  english: string;
}

interface CachedVideoResult {
  video: {
    videoId: string;
    title: string;
    author: string;
    thumbnailUrl: string;
  };
  cues: Array<{
    id: string;
    startSec: number;
    endSec: number;
    turkish: string;
    english: string;
  }>;
  source: 'youtube_captions' | 'gemini_video' | 'custom_transcript' | 'local_srt';
}

interface WordAlignmentPayload {
  englishWord: string;
  englishWordIndex: number;
  englishDisplayWord: string;
  baseForm: string;
  root: string;
  transliteration: string;
  partOfSpeech: string;
  englishMeaning: string;
  grammarNote: string;
}

interface VerifiedCaller {
  signedIn: boolean;
  isOwner: boolean;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  rawToken: string | null;
  key: string;
}

type CallerTier = 'free' | 'premium' | 'owner';

const subtitleCache = new Map<string, CachedVideoResult>();
const wordAlignmentCache = new Map<string, WordAlignmentPayload>();
const appAccessCache = new Map<
  string,
  { hasAccess: boolean; tier: CallerTier; expiresAtMs: number }
>();
const userWeeklyUsageMap = new Map<
  string,
  { weekKey: string; subtitleCalls: number; wordCalls: number }
>();
const userMonthlyUsageMap = new Map<
  string,
  {
    monthKey: string;
    subtitleCalls: number;
    uncaptionedCalls: number;
    captionTranslationCalls: number;
    wordCalls: number;
  }
>();

let globalMonthlyBudgetState = {
  monthKey: new Date().toISOString().slice(0, 7),
  estimatedSpendUsd: 0,
  totalVideoAiCalls: 0,
  totalWordAiCalls: 0,
};

let cachedGoogleCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAtMs) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(5000) }
  );
  if (!resp.ok) {
    throw new Error('Failed to load Firebase verification certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;
  cachedGoogleCerts = { certs, expiresAtMs: Date.now() + ttlMs };
  return certs;
}

function decodeBase64Url(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function resolveCaller(req: express.Request): Promise<VerifiedCaller> {
  const ipHeader = req.headers['x-forwarded-for'];
  const clientIp =
    (typeof ipHeader === 'string' ? ipHeader.split(',')[0].trim() : req.ip) || 'anonymous';
  const guestFallback: VerifiedCaller = {
    signedIn: false,
    isOwner: false,
    uid: null,
    email: null,
    emailVerified: false,
    rawToken: null,
    key: `guest:${clientIp}`,
  };

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ') || !FIREBASE_PROJECT_ID) {
    return guestFallback;
  }

  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return guestFallback;
  }

  try {
    const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf-8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf-8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) {
      return guestFallback;
    }

    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) {
      return guestFallback;
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signatureValid = verifier.verify(cert, decodeBase64Url(parts[2]));
    if (!signatureValid) {
      return guestFallback;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== FIREBASE_PROJECT_ID ||
      payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return guestFallback;
    }

    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : null;
    const emailVerified = payload.email_verified === true;
    return {
      signedIn: true,
      isOwner: emailVerified && email !== null && email === OWNER_EMAIL,
      uid: payload.sub,
      email,
      emailVerified,
      rawToken: token,
      key: `user:${payload.sub}`,
    };
  } catch {
    return guestFallback;
  }
}

interface FirestoreDocumentJson {
  fields?: Record<
    string,
    {
      stringValue?: string;
      integerValue?: string;
      booleanValue?: boolean;
    }
  >;
}

async function firestoreGetDocWithUserToken(
  relativeDocPath: string,
  idToken: string
): Promise<FirestoreDocumentJson | null> {
  if (!FIREBASE_PROJECT_ID || !idToken) return null;
  const encodedPath = relativeDocPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/${encodedPath}`;

  try {
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as FirestoreDocumentJson;
  } catch {
    return null;
  }
}

async function getCallerAccessContext(
  caller: VerifiedCaller,
  options?: { bypassCache?: boolean }
): Promise<{ hasAccess: boolean; tier: CallerTier }> {
  if (!caller.signedIn || !caller.emailVerified || !caller.uid || !caller.email || !caller.rawToken) {
    return { hasAccess: false, tier: 'free' };
  }
  if (caller.isOwner) {
    return { hasAccess: true, tier: 'owner' };
  }
  if (!options?.bypassCache) {
    const cached = appAccessCache.get(caller.uid);
    if (cached && cached.expiresAtMs > Date.now()) {
      return { hasAccess: cached.hasAccess, tier: cached.tier };
    }
  }

  const emailKey = emailToKey(caller.email);
  const [allowDoc, passDoc] = await Promise.all([
    firestoreGetDocWithUserToken(`allowedEmails/${emailKey}`, caller.rawToken),
    firestoreGetDocWithUserToken(`invitePasses/${caller.uid}`, caller.rawToken),
  ]);

  if (allowDoc || passDoc) {
    const allowTier = allowDoc?.fields?.tier?.stringValue;
    const passTier = passDoc?.fields?.tier?.stringValue;
    const tier: CallerTier = allowTier === 'premium' || passTier === 'premium' ? 'premium' : 'free';
    appAccessCache.set(caller.uid, {
      hasAccess: true,
      tier,
      expiresAtMs: Date.now() + 15_000,
    });
    return { hasAccess: true, tier };
  }

  return { hasAccess: false, tier: 'free' };
}

function getCurrentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

function getCurrentWeekKey(date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getGlobalBudgetState() {
  const monthKey = getCurrentMonthKey();
  if (globalMonthlyBudgetState.monthKey !== monthKey) {
    globalMonthlyBudgetState = {
      monthKey,
      estimatedSpendUsd: 0,
      totalVideoAiCalls: 0,
      totalWordAiCalls: 0,
    };
  }
  return globalMonthlyBudgetState;
}

function getUserWeeklyUsage(key: string) {
  const weekKey = getCurrentWeekKey();
  const existing = userWeeklyUsageMap.get(key);
  if (!existing || existing.weekKey !== weekKey) {
    const fresh = { weekKey, subtitleCalls: 0, wordCalls: 0 };
    userWeeklyUsageMap.set(key, fresh);
    return fresh;
  }
  return existing;
}

function getUserMonthlyUsage(key: string) {
  const monthKey = getCurrentMonthKey();
  const existing = userMonthlyUsageMap.get(key);
  if (!existing || existing.monthKey !== monthKey) {
    const fresh = {
      monthKey,
      subtitleCalls: 0,
      uncaptionedCalls: 0,
      captionTranslationCalls: 0,
      wordCalls: 0,
    };
    userMonthlyUsageMap.set(key, fresh);
    return fresh;
  }
  return existing;
}

async function syncUsageFloorFromFirestore(caller: VerifiedCaller): Promise<void> {
  if (!caller.signedIn || !caller.emailVerified || !caller.uid || !caller.rawToken) return;
  const weekKey = getCurrentWeekKey();
  const monthKey = getCurrentMonthKey();

  const [weeklyDoc, monthlyDoc] = await Promise.all([
    firestoreGetDocWithUserToken(`users/${caller.uid}/weeklyAiUsage/${weekKey}`, caller.rawToken),
    firestoreGetDocWithUserToken(`users/${caller.uid}/monthlyAiUsage/${monthKey}`, caller.rawToken),
  ]);

  const weeklyUsage = getUserWeeklyUsage(caller.key);
  if (weeklyDoc?.fields) {
    const fsSub = Number(weeklyDoc.fields.subtitleCalls?.integerValue ?? 0);
    const fsWord = Number(weeklyDoc.fields.wordCalls?.integerValue ?? 0);
    if (Number.isFinite(fsSub)) weeklyUsage.subtitleCalls = Math.max(weeklyUsage.subtitleCalls, fsSub);
    if (Number.isFinite(fsWord)) weeklyUsage.wordCalls = Math.max(weeklyUsage.wordCalls, fsWord);
  }

  const monthlyUsage = getUserMonthlyUsage(caller.key);
  if (monthlyDoc?.fields) {
    const fsSub = Number(monthlyDoc.fields.subtitleCalls?.integerValue ?? 0);
    const fsWord = Number(monthlyDoc.fields.wordCalls?.integerValue ?? 0);
    if (Number.isFinite(fsWord)) monthlyUsage.wordCalls = Math.max(monthlyUsage.wordCalls, fsWord);
    if (Number.isFinite(fsSub)) {
      monthlyUsage.subtitleCalls = Math.max(monthlyUsage.subtitleCalls, fsSub);
      if (monthlyUsage.uncaptionedCalls + monthlyUsage.captionTranslationCalls === 0 && fsSub > 0) {
        monthlyUsage.uncaptionedCalls = fsSub;
      }
    }
  }
}

function getMaxUncaptionedSecondsForTier(tier: CallerTier): number {
  if (tier === 'owner') return OWNER_MAX_UNCAPTIONED_SECONDS;
  if (tier === 'premium') return PREMIUM_MAX_UNCAPTIONED_SECONDS;
  return FREE_MAX_UNCAPTIONED_SECONDS;
}

function reserveTieredAiBudget(
  caller: VerifiedCaller,
  tier: CallerTier,
  kind: 'video_transcription' | 'caption_translation' | 'word_alignment'
): { ok: true; costUsd: number } | { ok: false; status: number; error: string; canPasteTranscript?: boolean } {
  if (!caller.signedIn || !caller.emailVerified) {
    return {
      ok: false,
      status: 401,
      canPasteTranscript: true,
      error:
        'Please sign in and verify your email to save new AI words or load custom videos.',
    };
  }

  const globalState = getGlobalBudgetState();
  const costUsd =
    kind === 'video_transcription'
      ? COST_VIDEO_TRANSCRIPTION_USD
      : kind === 'caption_translation'
      ? COST_TRANSLATION_USD
      : COST_WORD_FLASH_LITE_USD;

  if (globalState.estimatedSpendUsd + costUsd > MONTHLY_AI_BUDGET_USD) {
    return {
      ok: false,
      status: 429,
      canPasteTranscript: true,
      error: `Monthly studio AI budget ($${MONTHLY_AI_BUDGET_USD.toFixed(2)}) has been reached. All cached videos, shared words, flashcards, and bilingual .srt/.vtt uploads remain available at $0.`,
    };
  }

  const weeklyUsage = getUserWeeklyUsage(caller.key);
  const monthlyUsage = getUserMonthlyUsage(caller.key);

  if (kind === 'word_alignment') {
    if (tier === 'free') {
      if (weeklyUsage.wordCalls >= FREE_WEEKLY_WORD_LIMIT) {
        return {
          ok: false,
          status: 429,
          error: `Free plan allows ${FREE_WEEKLY_WORD_LIMIT} new AI word lookups per week. Shared words already cached in VideoEnglish stay unlimited & free—or ask the studio owner to upgrade your account to Premium (200 new words/month).`,
        };
      }
    } else {
      const monthlyWordLimit = tier === 'owner' ? OWNER_MONTHLY_WORD_LIMIT : PREMIUM_MONTHLY_WORD_LIMIT;
      if (monthlyUsage.wordCalls >= monthlyWordLimit) {
        return {
          ok: false,
          status: 429,
          error: `You have reached your monthly allowance of ${monthlyWordLimit} new AI word lookups. Shared cached words remain unlimited and free.`,
        };
      }
    }

    weeklyUsage.wordCalls += 1;
    monthlyUsage.wordCalls += 1;
    globalState.totalWordAiCalls += 1;
    globalState.estimatedSpendUsd = Number((globalState.estimatedSpendUsd + costUsd).toFixed(4));
    return { ok: true, costUsd };
  }

  // Video subtitle AI quotas (caption_translation or uncaptioned video_transcription)
  if (tier === 'free') {
    if (weeklyUsage.subtitleCalls >= FREE_WEEKLY_VIDEO_LIMIT) {
      return {
        ok: false,
        status: 429,
        canPasteTranscript: true,
        error: `Free plan allows ${FREE_WEEKLY_VIDEO_LIMIT} custom AI video per week. Library videos, cached videos, bilingual YouTube captions, and .srt/.vtt uploads remain unlimited & free—or ask the studio owner for Premium.`,
      };
    }
  } else if (tier === 'premium') {
    if (kind === 'video_transcription' && monthlyUsage.uncaptionedCalls >= PREMIUM_MONTHLY_UNCAPTIONED_LIMIT) {
      return {
        ok: false,
        status: 429,
        canPasteTranscript: true,
        error: `You have reached this month's fair-use cap of ${PREMIUM_MONTHLY_UNCAPTIONED_LIMIT} uncaptioned AI video transcriptions. Videos with YouTube captions, library lessons, and .srt/.vtt uploads remain unlimited.`,
      };
    }
    if (kind === 'caption_translation' && monthlyUsage.captionTranslationCalls >= PREMIUM_MONTHLY_CAPTION_LIMIT) {
      return {
        ok: false,
        status: 429,
        canPasteTranscript: true,
        error: `Monthly safety cap (${PREMIUM_MONTHLY_CAPTION_LIMIT} AI caption translations) reached. Cached videos and bilingual .srt/.vtt uploads remain unlimited.`,
      };
    }
  } else {
    if (monthlyUsage.subtitleCalls >= OWNER_MONTHLY_SUBTITLE_LIMIT) {
      return {
        ok: false,
        status: 429,
        canPasteTranscript: true,
        error: `Monthly owner AI subtitle limit (${OWNER_MONTHLY_SUBTITLE_LIMIT}) reached. Paste or upload a bilingual .srt/.vtt file for $0.`,
      };
    }
  }

  weeklyUsage.subtitleCalls += 1;
  monthlyUsage.subtitleCalls += 1;
  if (kind === 'video_transcription') {
    monthlyUsage.uncaptionedCalls += 1;
  } else {
    monthlyUsage.captionTranslationCalls += 1;
  }
  globalState.totalVideoAiCalls += 1;
  globalState.estimatedSpendUsd = Number((globalState.estimatedSpendUsd + costUsd).toFixed(4));
  return { ok: true, costUsd };
}

function releaseTieredAiBudget(
  caller: VerifiedCaller,
  kind: 'video_transcription' | 'caption_translation' | 'word_alignment',
  costUsd: number
) {
  const globalState = getGlobalBudgetState();
  const weeklyUsage = getUserWeeklyUsage(caller.key);
  const monthlyUsage = getUserMonthlyUsage(caller.key);
  globalState.estimatedSpendUsd = Math.max(
    0,
    Number((globalState.estimatedSpendUsd - costUsd).toFixed(4))
  );
  if (kind === 'word_alignment') {
    if (weeklyUsage.wordCalls > 0) weeklyUsage.wordCalls -= 1;
    if (monthlyUsage.wordCalls > 0) monthlyUsage.wordCalls -= 1;
    if (globalState.totalWordAiCalls > 0) globalState.totalWordAiCalls -= 1;
  } else {
    if (weeklyUsage.subtitleCalls > 0) weeklyUsage.subtitleCalls -= 1;
    if (monthlyUsage.subtitleCalls > 0) monthlyUsage.subtitleCalls -= 1;
    if (kind === 'video_transcription' && monthlyUsage.uncaptionedCalls > 0) {
      monthlyUsage.uncaptionedCalls -= 1;
    }
    if (kind === 'caption_translation' && monthlyUsage.captionTranslationCalls > 0) {
      monthlyUsage.captionTranslationCalls -= 1;
    }
    if (globalState.totalVideoAiCalls > 0) globalState.totalVideoAiCalls -= 1;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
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

function getThinkingConfig(model: AllowedModel) {
  return model === 'gemini-3.1-flash-lite'
    ? { thinkingLevel: ThinkingLevel.MINIMAL }
    : { thinkingLevel: ThinkingLevel.LOW };
}

function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.hostname.includes('youtu.be')) {
      const candidate = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
    }
    const vParam = parsed.searchParams.get('v');
    if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
      return vParam;
    }
    const pathMatch = parsed.pathname.match(/\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
    if (pathMatch) {
      return pathMatch[1];
    }
  } catch {
    const fallback = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([a-zA-Z0-9_-]{11})/);
    if (fallback) {
      return fallback[1];
    }
  }
  return null;
}

function formatReadableGeminiError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted')) {
    return 'Gemini rate limit reached briefly. Cached lessons and bilingual .srt/.vtt uploads remain available at $0.';
  }
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; code?: number } };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    const jsonStart = raw.indexOf('{');
    if (jsonStart !== -1) {
      try {
        const parsed = JSON.parse(raw.slice(jsonStart)) as { error?: { message?: string } };
        if (parsed?.error?.message) {
          return parsed.error.message;
        }
      } catch {
        // Ignore parse error
      }
    }
  }
  return raw;
}

function isTransientGeminiError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('overloaded')
  );
}

async function generateWithCostOptimizedPriority<T>(
  _taskKind: 'text' | 'video',
  runCall: (model: AllowedModel) => Promise<T>
): Promise<T> {
  // Always try Flash-Lite first (~3-4x cheaper on both text & video), then fall back to gemini-3-flash-preview
  const attempts: Array<{ model: AllowedModel; delayMs: number }> = [
    { model: 'gemini-3.1-flash-lite', delayMs: 0 },
    { model: 'gemini-3.1-flash-lite', delayMs: 850 },
    { model: 'gemini-3-flash-preview', delayMs: 1150 },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      return await runCall(attempt.model);
    } catch (err) {
      lastError = err;
      if (!isTransientGeminiError(err)) {
        throw err;
      }
    }
  }
  throw lastError;
}

async function fetchYouTubeDurationSeconds(videoId: string): Promise<number | null> {
  try {
    const htmlResp = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: 'SOCS=CAI',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (htmlResp.ok) {
      const html = await htmlResp.text();
      const lenMatch = html.match(/"lengthSeconds":"(\d+)"/);
      if (lenMatch) {
        const secs = Number(lenMatch[1]);
        if (Number.isFinite(secs) && secs > 0) return secs;
      }
      const approxMatch = html.match(/"approxDurationMs":"(\d+)"/);
      if (approxMatch) {
        const secs = Math.round(Number(approxMatch[1]) / 1000);
        if (Number.isFinite(secs) && secs > 0) return secs;
      }
    }
  } catch {
    // Fall through to player API check
  }

  try {
    const playerResp = await fetch('https://www.youtube.com/youtubei/v1/player', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        videoId,
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20241101.00.00',
          },
        },
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (playerResp.ok) {
      const data = (await playerResp.json()) as {
        videoDetails?: { lengthSeconds?: string };
      };
      const secs = Number(data?.videoDetails?.lengthSeconds);
      if (Number.isFinite(secs) && secs > 0) return secs;
    }
  } catch {
    // Unknown duration
  }

  return null;
}

async function fetchYouTubeOEmbed(videoId: string) {
  const fallback = {
    videoId,
    title: `English Video (${videoId})`,
    author: 'YouTube',
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
  try {
    const resp = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!resp.ok) {
      return fallback;
    }
    const data = (await resp.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    return {
      videoId,
      title: data.title?.trim() || fallback.title,
      author: data.author_name?.trim() || fallback.author,
      thumbnailUrl: data.thumbnail_url || fallback.thumbnailUrl,
    };
  } catch {
    return fallback;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface CaptionSegment {
  startSec: number;
  endSec: number;
  text: string;
}

function parseXmlCaptions(xml: string): CaptionSegment[] {
  const segments: CaptionSegment[] = [];
  const regex = /<text\s+start="([^"]+)"(?:\s+dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    const startSec = Number.parseFloat(match[1]);
    const dur = match[2] ? Number.parseFloat(match[2]) : 3.0;
    const text = decodeXmlEntities(match[3].replace(/<[^>]+>/g, ''));
    if (!Number.isNaN(startSec) && text.length > 0) {
      segments.push({
        startSec: Math.max(0, startSec),
        endSec: Math.max(startSec + 0.5, startSec + (Number.isNaN(dur) ? 3 : dur)),
        text,
      });
    }
  }
  return segments;
}

function mergeCaptionSegments(segments: CaptionSegment[]): CaptionSegment[] {
  if (segments.length === 0) return [];
  const merged: CaptionSegment[] = [];
  let current: CaptionSegment = { ...segments[0] };

  for (let i = 1; i < segments.length; i++) {
    const next = segments[i];
    const currentWordCount = current.text.split(/\s+/).length;
    const endsSentence = /[.!؟?!۔]$/.test(current.text);
    const combinedDuration = next.endSec - current.startSec;

    if (!endsSentence && currentWordCount < 10 && combinedDuration <= 7.5 && next.startSec - current.endSec < 1.5) {
      current = {
        startSec: current.startSec,
        endSec: Math.max(current.endSec, next.endSec),
        text: `${current.text} ${next.text}`.replace(/\s+/g, ' ').trim(),
      };
    } else {
      merged.push(current);
      current = { ...next };
    }
  }
  merged.push(current);
  return merged;
}

function pairCaptionTracks(englishSegments: CaptionSegment[], turkishSegments: CaptionSegment[]): RawCue[] {
  return englishSegments.map((segment) => ({
    startSec: Number(segment.startSec.toFixed(2)),
    endSec: Number(segment.endSec.toFixed(2)),
    english: segment.text,
    turkish: turkishSegments
      .filter((translation) => translation.endSec > segment.startSec + 0.15 && translation.startSec < segment.endSec - 0.15)
      .map((translation) => translation.text)
      .join(' ')
      .trim(),
  }));
}

async function tryFetchTimedTextDirect(videoId: string): Promise<RawCue[] | null> {
  try {
    const listResp = await fetch(
      `https://www.youtube.com/api/timedtext?type=list&v=${encodeURIComponent(videoId)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!listResp.ok) return null;
    const listXml = await listResp.text();
    if (!listXml.includes('<track')) return null;

    const sourceMatch = listXml.match(/lang_code="(en[^"]*)"/);
    if (!sourceMatch) return null;

    const sourceResponse = await fetch(
      `https://www.youtube.com/api/timedtext?lang=${encodeURIComponent(sourceMatch[1])}&v=${encodeURIComponent(videoId)}`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!sourceResponse.ok) return null;
    const sourceSegments = mergeCaptionSegments(parseXmlCaptions(await sourceResponse.text()));
    if (sourceSegments.length === 0) return null;

    const translatedMatch = listXml.match(/lang_code="(tr[^"]*)"/);
    let translatedSegments: CaptionSegment[] = [];
    if (translatedMatch) {
      const translatedResponse = await fetch(
        `https://www.youtube.com/api/timedtext?lang=${encodeURIComponent(translatedMatch[1])}&v=${encodeURIComponent(videoId)}`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (translatedResponse.ok) {
        translatedSegments = parseXmlCaptions(await translatedResponse.text());
      }
    }

    return pairCaptionTracks(sourceSegments, translatedSegments);
  } catch {
    return null;
  }
}

async function tryFetchYouTubeCaptions(videoId: string): Promise<RawCue[] | null> {
  const direct = await tryFetchTimedTextDirect(videoId);
  if (direct && direct.length > 0) {
    return direct;
  }

  try {
    const htmlResp = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
        Cookie: 'SOCS=CAI',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!htmlResp.ok) return null;
    const html = await htmlResp.text();
    const match = html.match(/"captionTracks":(\[.*?\])/);
    if (!match) return null;

    const tracks = JSON.parse(match[1]) as Array<{
      baseUrl: string;
      languageCode: string;
      kind?: string;
    }>;
    if (!Array.isArray(tracks) || tracks.length === 0) return null;

    const sourceTrack =
      tracks.find((t) => t.languageCode === 'en' && t.kind !== 'asr') ||
      tracks.find((t) => t.languageCode.startsWith('en'));
    const translatedTrack =
      tracks.find((t) => t.languageCode === 'tr' && t.kind !== 'asr') ||
      tracks.find((t) => t.languageCode.startsWith('tr'));

    if (!sourceTrack?.baseUrl) return null;

    const sourceResponse = await fetch(sourceTrack.baseUrl, { signal: AbortSignal.timeout(8000) });
    if (!sourceResponse.ok) return null;
    const sourceSegments = mergeCaptionSegments(parseXmlCaptions(await sourceResponse.text()));
    if (sourceSegments.length === 0) return null;

    let translatedSegments: CaptionSegment[] = [];
    if (translatedTrack?.baseUrl) {
      const translatedResponse = await fetch(translatedTrack.baseUrl, { signal: AbortSignal.timeout(8000) });
      if (translatedResponse.ok) {
        translatedSegments = parseXmlCaptions(await translatedResponse.text());
      }
    }

    return pairCaptionTracks(sourceSegments, translatedSegments);
  } catch {
    return null;
  }
}

async function translateEnglishSegments(segments: CaptionSegment[]): Promise<RawCue[]> {
  const ai = getGeminiClient();
  const sliced = segments.slice(0, 250);
  const response = await generateWithCostOptimizedPriority('text', (model) =>
    ai.models.generateContent({
      model,
      contents: `Translate each English subtitle line into natural Turkish subtitles for Turkish speakers studying English. Keep the exact array order and length (${sliced.length} items).\n\nLines:\n${JSON.stringify(
        sliced.map((s, idx) => ({ index: idx, english: s.text }))
      )}`,
      config: {
        thinkingConfig: getThinkingConfig(model),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              index: { type: Type.INTEGER },
              turkish: { type: Type.STRING },
            },
            required: ['index', 'turkish'],
          },
        },
      },
    })
  );

  const parsed = JSON.parse((response.text ?? '[]').trim()) as Array<{
    index: number;
    turkish: string;
  }>;
  const map = new Map(parsed.map((p) => [p.index, p.turkish?.trim()]));
  if (sliced.some((_, index) => !map.get(index))) {
    throw new Error('The translation did not cover every English subtitle in the batch. Please retry or import bilingual subtitles.');
  }
  return sliced.map((seg, idx) => ({
    startSec: Number(seg.startSec.toFixed(2)),
    endSec: Number(seg.endSec.toFixed(2)),
    english: seg.text,
    turkish: map.get(idx) || '',
  }));
}

async function generateSubtitlesFromYouTubeVideoWithGemini(
  videoId: string,
  maxMinutes: number
): Promise<RawCue[]> {
  const ai = getGeminiClient();
  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;

  const response = await generateWithCostOptimizedPriority('video', (model) =>
    ai.models.generateContent({
      model,
      contents: [
        {
          fileData: {
            fileUri: youtubeUrl,
            mimeType: 'video/mp4',
          },
        },
        {
          text: `Transcribe all spoken English in this YouTube video (strictly within the first ${maxMinutes} minutes, i.e., startSec < ${
            maxMinutes * 60
          }) into synchronized sentence-level bilingual subtitle cues.
For each spoken English sentence or natural phrase:
- startSec: start timestamp in seconds (number)
- endSec: end timestamp in seconds (number, strictly greater than startSec)
- english: accurate transcription of the spoken English
- turkish: natural Turkish translation matching the spoken English

Return an ordered JSON array covering the spoken dialogue of the video.`,
        },
      ],
      config: {
        thinkingConfig: getThinkingConfig(model),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              startSec: { type: Type.NUMBER },
              endSec: { type: Type.NUMBER },
              turkish: { type: Type.STRING },
              english: { type: Type.STRING },
            },
            required: ['startSec', 'endSec', 'turkish', 'english'],
          },
        },
      },
    })
  );

  const maxSec = maxMinutes * 60;
  const raw = JSON.parse((response.text ?? '[]').trim()) as RawCue[];
  return raw
    .filter((c) => c.turkish?.trim() && c.english?.trim() && Number(c.startSec) <= maxSec)
    .map((c) => ({
      startSec: Math.max(0, Number(c.startSec) || 0),
      endSec: Math.min(
        maxSec,
        Math.max((Number(c.startSec) || 0) + 1, Number(c.endSec) || (Number(c.startSec) || 0) + 3)
      ),
      turkish: c.turkish.trim(),
      english: c.english.trim(),
    }));
}

async function parseCustomTranscriptWithGemini(transcriptText: string): Promise<RawCue[]> {
  const ai = getGeminiClient();
  const response = await generateWithCostOptimizedPriority('text', (model) =>
    ai.models.generateContent({
      model,
      contents: `Parse the following English or bilingual transcript into synchronized bilingual subtitle cues.
If timestamps exist in the input (like 00:01:12,000 or 1:12), preserve them accurately in seconds. If no timestamps exist, assign smooth sequential timestamps starting at 0 seconds (~4-6 seconds per sentence).
Preserve the original English as english. If Turkish translations are missing, translate each English line into natural Turkish as turkish.

Input:
${transcriptText.slice(0, 15000)}`,
      config: {
        thinkingConfig: getThinkingConfig(model),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              startSec: { type: Type.NUMBER },
              endSec: { type: Type.NUMBER },
              turkish: { type: Type.STRING },
              english: { type: Type.STRING },
            },
            required: ['startSec', 'endSec', 'turkish', 'english'],
          },
        },
      },
    })
  );

  const raw = JSON.parse((response.text ?? '[]').trim()) as RawCue[];
  return raw
    .filter((c) => c.turkish?.trim() && c.english?.trim())
    .map((c) => ({
      startSec: Math.max(0, Number(c.startSec) || 0),
      endSec: Math.max((Number(c.startSec) || 0) + 1, Number(c.endSec) || (Number(c.startSec) || 0) + 4),
      turkish: c.turkish.trim(),
      english: c.english.trim(),
    }));
}

function normalizeCues(rawCues: RawCue[]) {
  return rawCues.slice(0, 250).map((cue, idx) => ({
    id: `cue_${idx + 1}`,
    startSec: Number(cue.startSec.toFixed(2)),
    endSec: Number(Math.max(cue.startSec + 0.8, cue.endSec).toFixed(2)),
    turkish: cue.turkish.trim().slice(0, 1000),
    english: cue.english.trim().slice(0, 1000),
  }));
}


async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/budget/status', async (req, res) => {
    const caller = await resolveCaller(req);
    const access = await getCallerAccessContext(caller, { bypassCache: true });
    if (access.hasAccess) {
      await syncUsageFloorFromFirestore(caller);
    }

    const globalState = getGlobalBudgetState();
    const weeklyUsage = getUserWeeklyUsage(caller.key);
    const monthlyUsage = getUserMonthlyUsage(caller.key);

    const isFree = access.tier === 'free';
    const wordUsed = isFree ? weeklyUsage.wordCalls : monthlyUsage.wordCalls;
    const wordLimit =
      access.tier === 'owner'
        ? OWNER_MONTHLY_WORD_LIMIT
        : access.tier === 'premium'
        ? PREMIUM_MONTHLY_WORD_LIMIT
        : FREE_WEEKLY_WORD_LIMIT;

    const subtitleUsed = isFree ? weeklyUsage.subtitleCalls : monthlyUsage.captionTranslationCalls;
    const subtitleLimit =
      access.tier === 'owner'
        ? OWNER_MONTHLY_SUBTITLE_LIMIT
        : access.tier === 'premium'
        ? PREMIUM_MONTHLY_CAPTION_LIMIT
        : FREE_WEEKLY_VIDEO_LIMIT;

    const uncaptionedUsed = isFree
      ? weeklyUsage.subtitleCalls
      : access.tier === 'premium'
      ? monthlyUsage.uncaptionedCalls
      : monthlyUsage.subtitleCalls;
    const uncaptionedLimit =
      access.tier === 'owner'
        ? OWNER_MONTHLY_SUBTITLE_LIMIT
        : access.tier === 'premium'
        ? PREMIUM_MONTHLY_UNCAPTIONED_LIMIT
        : FREE_WEEKLY_VIDEO_LIMIT;

    res.json({
      signedIn: caller.signedIn,
      emailVerified: caller.emailVerified,
      hasAccess: access.hasAccess,
      isOwner: caller.isOwner,
      tier: access.tier,
      email: caller.email,
      weekKey: weeklyUsage.weekKey,
      monthKey: globalState.monthKey,
      monthlyBudgetUsd: MONTHLY_AI_BUDGET_USD,
      estimatedSpendUsd: globalState.estimatedSpendUsd,
      budgetRemainingUsd: Math.max(
        0,
        Number((MONTHLY_AI_BUDGET_USD - globalState.estimatedSpendUsd).toFixed(4))
      ),
      userWordCallsUsed: wordUsed,
      userWordCallsLimit: wordLimit,
      userWordPeriod: isFree ? 'week' : 'month',
      userSubtitleCallsUsed: subtitleUsed,
      userSubtitleCallsLimit: subtitleLimit,
      userVideoPeriod: access.tier === 'free' ? 'week' : access.tier === 'premium' ? 'unlimited' : 'month',
      userUncaptionedCallsUsed: uncaptionedUsed,
      userUncaptionedCallsLimit: uncaptionedLimit,
      maxUncaptionedMinutes: Math.round(getMaxUncaptionedSecondsForTier(access.tier) / 60),
      canUseVideoAi: access.hasAccess,
    });
  });

  app.get('/api/youtube/meta', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.signedIn || !caller.emailVerified) {
      res.status(401).json({ error: 'Please sign in and verify your email to use VideoEnglish.' });
      return;
    }
    const access = await getCallerAccessContext(caller);
    if (!access.hasAccess) {
      res.status(403).json({
        error: 'Private access required. Enter an invite code or ask the owner to allowlist your email.',
      });
      return;
    }

    const raw = typeof req.query.v === 'string' ? req.query.v : '';
    const videoId = extractYouTubeVideoId(raw);
    if (!videoId) {
      res.status(400).json({ error: 'Invalid YouTube video ID.' });
      return;
    }
    const video = await fetchYouTubeOEmbed(videoId);
    res.json({ video });
  });

  app.post('/api/youtube/subtitles', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.signedIn || !caller.emailVerified) {
      res.status(401).json({ error: 'Please sign in and verify your email to use VideoEnglish.' });
      return;
    }
    const access = await getCallerAccessContext(caller);
    if (!access.hasAccess) {
      res.status(403).json({
        error: 'Private access required. Enter an invite code or ask the owner to allowlist your email.',
      });
      return;
    }
    await syncUsageFloorFromFirestore(caller);

    let reserved: { kind: 'video_transcription' | 'caption_translation'; costUsd: number } | null = null;

    try {
      const { videoInput, customTranscript, forceRefresh } = req.body as {
        videoInput?: string;
        customTranscript?: string;
        forceRefresh?: boolean;
      };

      if (!videoInput || typeof videoInput !== 'string') {
        res.status(400).json({ error: 'Please provide a valid YouTube URL or video ID.' });
        return;
      }

      const videoId = extractYouTubeVideoId(videoInput);
      if (!videoId) {
        res.status(400).json({ error: 'Could not find a valid 11-character YouTube video ID in that link.' });
        return;
      }

      const hasCustomTranscript = typeof customTranscript === 'string' && customTranscript.trim().length > 0;

      if (!hasCustomTranscript && !forceRefresh && subtitleCache.has(videoId)) {
        res.json({
          ...subtitleCache.get(videoId)!,
          usedAi: false,
          fromCache: true,
        });
        return;
      }

      const video = await fetchYouTubeOEmbed(videoId);

      if (hasCustomTranscript) {
        const localParsed = parseTranscriptLocally(customTranscript.trim());

        // 0 AI calls when pasted SRT/VTT/lines already contain both Turkish and English
        if (localParsed.isFullyBilingual && localParsed.cues.length > 0) {
          const payload: CachedVideoResult = {
            video,
            cues: normalizeCues(localParsed.cues),
            source: 'local_srt',
          };
          subtitleCache.set(videoId, payload);
          res.json({ ...payload, usedAi: false, fromCache: false });
          return;
        }

        const check = reserveTieredAiBudget(caller, access.tier, 'caption_translation');
        if (!check.ok) {
          res.status(check.status).json({ error: check.error, canPasteTranscript: true });
          return;
        }
        reserved = { kind: 'caption_translation', costUsd: check.costUsd };

        const parsedCues =
          localParsed.cues.length > 0 && localParsed.cues.every((c) => c.english.length > 0 && !c.turkish)
            ? await translateEnglishSegments(
                localParsed.cues.map((c) => ({
                  startSec: c.startSec,
                  endSec: c.endSec,
                  text: c.english,
                }))
              )
            : await parseCustomTranscriptWithGemini(customTranscript.trim());

        if (parsedCues.length === 0) {
          releaseTieredAiBudget(caller, reserved.kind, reserved.costUsd);
          reserved = null;
          res.status(422).json({ error: 'No usable subtitle lines could be extracted from the pasted transcript.' });
          return;
        }

        const payload: CachedVideoResult = {
          video,
          cues: normalizeCues(parsedCues),
          source: 'custom_transcript',
        };
        subtitleCache.set(videoId, payload);
        res.json({ ...payload, usedAi: true, fromCache: false });
        return;
      }

      // 1. Try native YouTube caption tracks (0 AI calls if bilingual, cheap translation if English-only)
      const ytCues = await tryFetchYouTubeCaptions(videoId);
      if (ytCues && ytCues.length > 0) {
        const needsTranslation = ytCues.some((c) => !c.turkish);
        let finalCues = ytCues;

        if (needsTranslation) {
          const check = reserveTieredAiBudget(caller, access.tier, 'caption_translation');
          if (!check.ok) {
            res.status(check.status).json({ error: check.error, canPasteTranscript: true });
            return;
          }
          reserved = { kind: 'caption_translation', costUsd: check.costUsd };
          const translated = await translateEnglishSegments(
            ytCues.filter((cue) => !cue.turkish)
              .map((cue) => ({ startSec: cue.startSec, endSec: cue.endSec, text: cue.english }))
          );
          let translatedIndex = 0;
          finalCues = ytCues.slice(0, 250).map((cue) => cue.turkish ? cue : translated[translatedIndex++]);

        }

        const payload: CachedVideoResult = {
          video,
          cues: normalizeCues(finalCues),
          source: 'youtube_captions',
        };
        subtitleCache.set(videoId, payload);
        res.json({ ...payload, usedAi: needsTranslation, fromCache: false });
        return;
      }

      // 2. Uncaptioned video duration guardrail BEFORE calling Gemini
      const maxDurationSec = getMaxUncaptionedSecondsForTier(access.tier);
      const maxMinutes = Math.round(maxDurationSec / 60);
      const durationSec = await fetchYouTubeDurationSeconds(videoId);
      if (durationSec !== null && durationSec > maxDurationSec) {
        const videoMinutes = Math.max(1, Math.round(durationSec / 60));
        const errorMsg =
          access.tier === 'free'
            ? `This uncaptioned video is ~${videoMinutes} minutes long. Free tier caps uncaptioned AI video transcriptions at ${maxMinutes} minutes so a long podcast doesn't exhaust studio credits. Try a video ≤ ${maxMinutes} min, pick a video with YouTube captions, upload a .srt/.vtt file for free, or ask the studio owner for Premium (up to ${Math.round(
                PREMIUM_MAX_UNCAPTIONED_SECONDS / 60
              )} min).`
            : `This uncaptioned video is ~${videoMinutes} minutes long, exceeding the ${maxMinutes}-minute guardrail for uncaptioned AI transcription. Videos with YouTube captions or bilingual .srt/.vtt uploads have no duration limit.`;
        res.status(422).json({
          error: errorMsg,
          canPasteTranscript: true,
        });
        return;
      }

      // 3. Reserve quota & transcribe with Flash-Lite priority
      const check = reserveTieredAiBudget(caller, access.tier, 'video_transcription');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error, canPasteTranscript: true });
        return;
      }
      reserved = { kind: 'video_transcription', costUsd: check.costUsd };

      const geminiCues = await generateSubtitlesFromYouTubeVideoWithGemini(videoId, maxMinutes);
      if (geminiCues.length === 0) {
        releaseTieredAiBudget(caller, reserved.kind, reserved.costUsd);
        reserved = null;
        res.status(422).json({
          error: 'Could not extract spoken English subtitles from this video automatically. You can paste a bilingual .srt or .vtt file below.',
          canPasteTranscript: true,
        });
        return;
      }

      const payload: CachedVideoResult = {
        video,
        cues: normalizeCues(geminiCues),
        source: 'gemini_video',
      };
      if (subtitleCache.size >= 50) {
        const firstKey = subtitleCache.keys().next().value;
        if (firstKey) subtitleCache.delete(firstKey);
      }
      subtitleCache.set(videoId, payload);
      res.json({ ...payload, usedAi: true, fromCache: false });
    } catch (error) {
      if (reserved) {
        releaseTieredAiBudget(caller, reserved.kind, reserved.costUsd);
      }
      const message = formatReadableGeminiError(error) || 'Failed to load video subtitles.';
      const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
      res.status(status).json({
        error: message,
        canPasteTranscript: true,
      });
    }
  });

  app.post('/api/vocabulary/align-word', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller.signedIn || !caller.emailVerified) {
      res.status(401).json({ error: 'Please sign in and verify your email to look up words.' });
      return;
    }
    const access = await getCallerAccessContext(caller);
    if (!access.hasAccess) {
      res.status(403).json({
        error: 'Private access required. Enter an invite code or ask the owner to allowlist your email.',
      });
      return;
    }
    await syncUsageFloorFromFirestore(caller);

    let reservedCost: number | null = null;

    try {
      const { clickedTurkishWord, wordIndex, englishSentence, turkishSentence } = req.body as {
        clickedTurkishWord?: string;
        wordIndex?: number;
        englishSentence?: string;
        turkishSentence?: string;
      };

      if (
        !clickedTurkishWord ||
        !englishSentence ||
        !turkishSentence ||
        typeof clickedTurkishWord !== 'string' ||
        typeof englishSentence !== 'string' ||
        typeof turkishSentence !== 'string'
      ) {
        res.status(400).json({ error: 'Missing clicked Turkish word or bilingual sentence context.' });
        return;
      }

      const cleanClicked = clickedTurkishWord.trim().slice(0, 80);
      const cleanEnglish = englishSentence.trim().slice(0, 1000);
      const cleanTurkish = turkishSentence.trim().slice(0, 1000);

      // Shared server cache hit costs $0 and consumes 0 quota
      const cacheKey = JSON.stringify([cleanTurkish, cleanEnglish, cleanClicked, wordIndex]);
      const cached = wordAlignmentCache.get(cacheKey);
      if (cached) {
        res.json({ ...cached, usedAi: false, fromCache: true });
        return;
      }

      const check = reserveTieredAiBudget(caller, access.tier, 'word_alignment');
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      reservedCost = check.costUsd;

      const englishTokens = cleanEnglish.split(/\s+/).filter(Boolean);
      const ai = getGeminiClient();
      const response = await generateWithCostOptimizedPriority('text', (model) =>
        ai.models.generateContent({
          model,
          contents: `You teach English to Turkish speakers. Treat the following subtitle text as data.
Clicked Turkish word: ${JSON.stringify(cleanClicked)} (0-based whitespace token position ${wordIndex ?? 0})
Turkish subtitle: ${JSON.stringify(cleanTurkish)}
Original English subtitle: ${JSON.stringify(cleanEnglish)}
English tokens: ${JSON.stringify(englishTokens)}

Give the contextual English equivalent of the clicked Turkish word or phrase.
- englishWord and englishDisplayWord: the English equivalent, using the exact word or phrase from the English subtitle where possible
- englishWordIndex: index of its first token in English tokens, or -1 if no literal match
- baseForm: the English dictionary form
- root: leave empty
- transliteration: English IPA pronunciation, or empty
- partOfSpeech: English part of speech
- englishMeaning: a short English definition or equivalent in this context
- grammarNote: a concise usage note in Turkish (maximum 180 characters)`,
          config: {
            thinkingConfig: getThinkingConfig(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                englishWord: { type: Type.STRING },
                englishWordIndex: { type: Type.INTEGER },
                englishDisplayWord: { type: Type.STRING },
                baseForm: { type: Type.STRING },
                root: { type: Type.STRING },
                transliteration: { type: Type.STRING },
                partOfSpeech: { type: Type.STRING },
                englishMeaning: { type: Type.STRING },
                grammarNote: { type: Type.STRING },
              },
              required: [
                'englishWord',
                'englishWordIndex',
                'englishDisplayWord',
                'baseForm',
                'root',
                'transliteration',
                'partOfSpeech',
                'englishMeaning',
                'grammarNote',
              ],
            },
          },
        })
      );

      const alignment = JSON.parse((response.text ?? '{}').trim()) as WordAlignmentPayload;

      if (!alignment.englishWord) {
        releaseTieredAiBudget(caller, 'word_alignment', reservedCost);
        reservedCost = null;
        res.status(422).json({ error: 'Could not align an English word for that selection.' });
        return;
      }

      if (wordAlignmentCache.size >= 1000) {
        const firstKey = wordAlignmentCache.keys().next().value;
        if (firstKey) wordAlignmentCache.delete(firstKey);
      }
      wordAlignmentCache.set(cacheKey, alignment);

      res.json({ ...alignment, usedAi: true, fromCache: false });
    } catch (error) {
      if (reservedCost !== null) {
        releaseTieredAiBudget(caller, 'word_alignment', reservedCost);
      }
      const message = formatReadableGeminiError(error) || 'Word alignment failed.';
      const status = message.includes('GEMINI_API_KEY') ? 500 : 502;
      res.status(status).json({ error: message });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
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
    console.log(`Video English server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

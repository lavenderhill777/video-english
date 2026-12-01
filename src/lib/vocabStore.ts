import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  AllowedEmailEntry,
  CuratedVideo,
  InviteConfig,
  InvitePassEntry,
  MasteryLevel,
  PlanTier,
  SubtitleCue,
  SubtitleLoadResult,
  SubtitleSource,
  VideoHistoryItem,
  VideoLevel,
  VideoMeta,
  VocabCard,
  WordAlignmentResult,
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

export const OWNER_EMAIL = (import.meta.env.VITE_OWNER_EMAIL || '').trim().toLowerCase();

const GUEST_STORAGE_KEY = 'video_english_guest_vocab_v1';
const SUBTITLE_CACHE_STORAGE_KEY = 'video_english_subtitle_cache_v1';
const WORD_CACHE_STORAGE_KEY = 'video_english_word_cache_v1';

// Blueprint maxLength & pattern constraints (mirrored from firebase-blueprint.json)
const MAX_ID_LEN = 128;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function sanitizeId(raw: string, fallbackPrefix = 'card'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, MAX_ID_LEN);
  if (cleaned.length > 0 && SAFE_ID_REGEX.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}_${Date.now()}`;
}

function clampStr(value: string | undefined | null, maxLen: number, fallback = ''): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return fallback.slice(0, maxLen);
  return trimmed.slice(0, maxLen);
}

export function loadGuestVocab(): VocabCard[] {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VocabCard[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveGuestVocab(cards: VocabCard[]): void {
  try {
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(cards));
  } catch {
    // Ignore storage quota errors in guest fallback
  }
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: sanitizeId(user.uid, 'user'),
        displayName: clampStr(user.displayName, 120, 'English Learner'),
        email: clampStr(user.email, 200, ''),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: clampStr(user.displayName, 120, 'English Learner'),
        email: clampStr(user.email, 200, ''),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeVocabCards(
  userId: string,
  onData: (cards: VocabCard[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${userId}/vocabCards`;
  const q = query(collection(db, 'users', userId, 'vocabCards'), where('ownerId', '==', userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: VocabCard[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId ?? userId),
            englishWord: String(data.englishWord ?? ''),
            englishDisplayWord: String(data.englishDisplayWord ?? ''),
            baseForm: String(data.baseForm ?? ''),
            root: String(data.root ?? ''),
            transliteration: String(data.transliteration ?? ''),
            partOfSpeech: String(data.partOfSpeech ?? ''),
            englishMeaning: String(data.englishMeaning ?? ''),
            clickedTurkishWord: String(data.clickedTurkishWord ?? ''),
            grammarNote: String(data.grammarNote ?? ''),
            turkishSentence: String(data.turkishSentence ?? ''),
            englishSentence: String(data.englishSentence ?? ''),
            videoId: String(data.videoId ?? ''),
            videoTitle: String(data.videoTitle ?? ''),
            timestampSec: Number(data.timestampSec ?? 0),
            masteryLevel: (data.masteryLevel as MasteryLevel) ?? 'new',
            reviewCount: Number(data.reviewCount ?? 0),
            correctCount: Number(data.correctCount ?? 0),
            nextReviewAtMs:
              data.nextReviewAt instanceof Timestamp ? data.nextReviewAt.toMillis() : Date.now(),
            createdAtMs:
              data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now(),
            updatedAtMs:
              data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : Date.now(),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export function subscribeVideoHistory(
  userId: string,
  onData: (items: VideoHistoryItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${userId}/videoHistory`;
  const q = query(collection(db, 'users', userId, 'videoHistory'), where('ownerId', '==', userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: VideoHistoryItem[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            videoId: d.id,
            ownerId: String(data.ownerId ?? userId),
            title: String(data.title ?? ''),
            author: String(data.author ?? ''),
            thumbnailUrl: String(data.thumbnailUrl ?? ''),
            lastTimestampSec: Number(data.lastTimestampSec ?? 0),
            savedWordCount: Number(data.savedWordCount ?? 0),
            createdAtMs:
              data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now(),
            updatedAtMs:
              data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : Date.now(),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export function buildCardId(videoId: string, englishWord: string, timestampSec: number): string {
  const timeBucket = Math.round(timestampSec * 10);
  // Deterministic ASCII-safe hash for English word so ID matches ^[a-zA-Z0-9_-]+$
  let hash = 0;
  for (let i = 0; i < englishWord.length; i++) {
    hash = (hash * 31 + englishWord.charCodeAt(i)) >>> 0;
  }
  return sanitizeId(`w_${videoId}_${timeBucket}_${hash.toString(36)}`);
}

export async function createVocabCardInFirestore(
  user: User,
  params: {
    alignment: WordAlignmentResult;
    clickedTurkishWord: string;
    turkishSentence: string;
    englishSentence: string;
    video: VideoMeta;
    timestampSec: number;
  }
): Promise<VocabCard> {
  await ensureUserProfile(user);
  const cardId = buildCardId(
    params.video.videoId,
    params.alignment.englishWord,
    params.timestampSec
  );
  const path = `users/${user.uid}/vocabCards/${cardId}`;
  const nowMs = Date.now();
  const safeTimestamp = Math.max(0, Math.min(86400, Number(params.timestampSec) || 0));

  const payload = {
    id: cardId,
    ownerId: user.uid,
    englishWord: clampStr(params.alignment.englishWord, 120, 'word'),
    englishDisplayWord: clampStr(
      params.alignment.englishDisplayWord,
      160,
      clampStr(params.alignment.englishWord, 160, 'word')
    ),
    baseForm: clampStr(params.alignment.baseForm, 120, ''),
    root: clampStr(params.alignment.root, 40, ''),
    transliteration: clampStr(params.alignment.transliteration, 160, ''),
    partOfSpeech: clampStr(params.alignment.partOfSpeech, 40, 'Word'),
    englishMeaning: clampStr(params.alignment.englishMeaning, 200, params.clickedTurkishWord),
    clickedTurkishWord: clampStr(params.clickedTurkishWord, 80, 'word'),
    grammarNote: clampStr(params.alignment.grammarNote, 300, ''),
    turkishSentence: clampStr(params.turkishSentence, 1000, params.alignment.englishWord),
    englishSentence: clampStr(params.englishSentence, 1000, params.clickedTurkishWord),
    videoId: sanitizeId(params.video.videoId, 'vid').slice(0, 32),
    videoTitle: clampStr(params.video.title, 240, 'English Video'),
    timestampSec: Number(safeTimestamp.toFixed(2)),
    masteryLevel: 'new' as MasteryLevel,
    reviewCount: 0,
    correctCount: 0,
    nextReviewAt: Timestamp.fromMillis(nowMs),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', user.uid, 'vocabCards', cardId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    ...payload,
    nextReviewAtMs: nowMs,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
}

export async function recordVocabReviewInFirestore(
  userId: string,
  card: VocabCard,
  wasCorrect: boolean
): Promise<void> {
  const path = `users/${userId}/vocabCards/${card.id}`;
  const reviewCount = Math.round(card.reviewCount + 1);
  const correctCount = Math.round(card.correctCount + (wasCorrect ? 1 : 0));

  let nextMastery: MasteryLevel = 'learning';
  let intervalHours = 12;
  if (!wasCorrect) {
    nextMastery = 'learning';
    intervalHours = 1;
  } else if (correctCount >= 3) {
    nextMastery = 'mastered';
    intervalHours = 72;
  } else {
    nextMastery = 'learning';
    intervalHours = 24;
  }

  const nextReviewAt = Timestamp.fromMillis(Date.now() + intervalHours * 3600 * 1000);

  try {
    await updateDoc(doc(db, 'users', userId, 'vocabCards', card.id), {
      masteryLevel: nextMastery,
      reviewCount,
      correctCount,
      nextReviewAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateVocabDetailsInFirestore(
  userId: string,
  cardId: string,
  updates: { englishMeaning: string; grammarNote: string; englishDisplayWord: string }
): Promise<void> {
  const path = `users/${userId}/vocabCards/${cardId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'vocabCards', cardId), {
      englishMeaning: clampStr(updates.englishMeaning, 200, 'meaning'),
      grammarNote: clampStr(updates.grammarNote, 300, ''),
      englishDisplayWord: clampStr(updates.englishDisplayWord, 160, 'word'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVocabCardInFirestore(userId: string, cardId: string): Promise<void> {
  const path = `users/${userId}/vocabCards/${cardId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'vocabCards', cardId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertVideoHistoryInFirestore(
  user: User,
  video: VideoMeta,
  lastTimestampSec: number,
  savedWordCount: number
): Promise<void> {
  await ensureUserProfile(user);
  const safeVideoId = sanitizeId(video.videoId, 'vid').slice(0, 32);
  const path = `users/${user.uid}/videoHistory/${safeVideoId}`;
  const ref = doc(db, 'users', user.uid, 'videoHistory', safeVideoId);

  try {
    const snap = await getDoc(ref);
    const common = {
      title: clampStr(video.title, 240, 'English Video'),
      author: clampStr(video.author, 120, 'YouTube'),
      thumbnailUrl: clampStr(video.thumbnailUrl, 400, ''),
      lastTimestampSec: Math.max(0, Math.min(86400, Number(lastTimestampSec) || 0)),
      savedWordCount: Math.max(0, Math.min(10000, Math.round(savedWordCount))),
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        videoId: safeVideoId,
        ownerId: user.uid,
        ...common,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, common);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function migrateGuestCardsToFirestore(
  user: User,
  guestCards: VocabCard[]
): Promise<number> {
  if (guestCards.length === 0) return 0;
  await ensureUserProfile(user);
  let migrated = 0;

  for (const card of guestCards) {
    const safeId = sanitizeId(card.id);
    const path = `users/${user.uid}/vocabCards/${safeId}`;
    const ref = doc(db, 'users', user.uid, 'vocabCards', safeId);
    try {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          id: safeId,
          ownerId: user.uid,
          englishWord: clampStr(card.englishWord, 120, 'word'),
          englishDisplayWord: clampStr(card.englishDisplayWord, 160, card.englishWord || 'word'),
          baseForm: clampStr(card.baseForm, 120, ''),
          root: clampStr(card.root, 40, ''),
          transliteration: clampStr(card.transliteration, 160, ''),
          partOfSpeech: clampStr(card.partOfSpeech, 40, 'Word'),
          englishMeaning: clampStr(card.englishMeaning, 200, card.clickedTurkishWord || 'word'),
          clickedTurkishWord: clampStr(card.clickedTurkishWord, 80, 'word'),
          grammarNote: clampStr(card.grammarNote, 300, ''),
          turkishSentence: clampStr(card.turkishSentence, 1000, card.englishWord || 'word'),
          englishSentence: clampStr(card.englishSentence, 1000, card.clickedTurkishWord || 'word'),
          videoId: sanitizeId(card.videoId, 'vid').slice(0, 32),
          videoTitle: clampStr(card.videoTitle, 240, 'English Video'),
          timestampSec: Math.max(0, Math.min(86400, Number(card.timestampSec) || 0)),
          masteryLevel: card.masteryLevel || 'new',
          reviewCount: Math.max(0, Math.round(card.reviewCount || 0)),
          correctCount: Math.max(0, Math.round(card.correctCount || 0)),
          nextReviewAt: Timestamp.fromMillis(card.nextReviewAtMs || Date.now()),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        migrated++;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  saveGuestVocab([]);
  return migrated;
}

export function getTodayUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadLocalSubtitleCacheMap(): Record<string, SubtitleLoadResult> {
  try {
    const raw = localStorage.getItem(SUBTITLE_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SubtitleLoadResult>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalSubtitleCacheEntry(videoId: string, result: SubtitleLoadResult): void {
  try {
    const map = loadLocalSubtitleCacheMap();
    const keys = Object.keys(map);
    if (!map[videoId] && keys.length >= 15) {
      delete map[keys[0]];
    }
    map[videoId] = {
      video: result.video,
      cues: result.cues.slice(0, 250),
      source: result.source,
    };
    localStorage.setItem(SUBTITLE_CACHE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota limits
  }
}

const REMOVED_STARTER_IDS = new Set(['tYccqcD6cBo', 'Xn1gHPb5pJg', 'vlxRenrPhsI']);

export function listLocalCachedVideos(): VideoMeta[] {
  const map = loadLocalSubtitleCacheMap();
  return Object.values(map)
    .filter(
      (entry) =>
        entry?.video?.videoId &&
        !REMOVED_STARTER_IDS.has(entry.video.videoId) &&
        Array.isArray(entry.cues) &&
        entry.cues.length > 0
    )
    .map((entry) => entry.video);
}

export async function getCachedVideoSubtitles(
  user: User | null,
  videoId: string
): Promise<SubtitleLoadResult | null> {
  const safeId = sanitizeId(videoId, 'vid').slice(0, 32);
  const localMap = loadLocalSubtitleCacheMap();
  const localHit = localMap[safeId];
  if (localHit && Array.isArray(localHit.cues) && localHit.cues.length > 0) {
    return {
      ...localHit,
      fromCache: true,
      usedAi: false,
    };
  }

  if (!user) return null;

  const path = `videoSubtitleCache/${safeId}`;
  try {
    const snap = await getDoc(doc(db, 'videoSubtitleCache', safeId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const rawCues = Array.isArray(data.cues) ? data.cues : [];
    const cues: SubtitleCue[] = rawCues
      .map((c: Record<string, unknown>, idx: number) => ({
        id: String(c.id ?? `cue_${idx + 1}`).slice(0, 32),
        startSec: Number(c.startSec ?? 0),
        endSec: Number(c.endSec ?? 0),
        turkish: String(c.turkish ?? ''),
        english: String(c.english ?? ''),
      }))
      .filter((c) => c.turkish.length > 0 && c.english.length > 0);

    if (cues.length === 0) return null;

    const result: SubtitleLoadResult = {
      video: {
        videoId: String(data.videoId ?? safeId),
        title: String(data.title ?? `English Video (${safeId})`),
        author: String(data.author ?? 'YouTube'),
        thumbnailUrl: String(data.thumbnailUrl ?? `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`),
      },
      cues,
      source: (data.source as SubtitleSource) || 'gemini_video',
      fromCache: true,
      usedAi: false,
    };

    saveLocalSubtitleCacheEntry(safeId, result);
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCachedVideoSubtitles(
  user: User | null,
  result: SubtitleLoadResult
): Promise<void> {
  const safeId = sanitizeId(result.video.videoId, 'vid').slice(0, 32);
  const sanitizedCues = result.cues
    .slice(0, 250)
    .map((c, idx) => ({
      id: sanitizeId(c.id || `cue_${idx + 1}`, 'cue').slice(0, 32),
      startSec: Math.max(0, Math.min(86400, Number(c.startSec) || 0)),
      endSec: Math.max(0, Math.min(86400, Number(c.endSec) || 0)),
      turkish: clampStr(c.turkish, 1000, ''),
      english: clampStr(c.english, 1000, ''),
    }))
    .filter((c) => c.turkish.length > 0 && c.english.length > 0);

  if (sanitizedCues.length === 0) return;

  saveLocalSubtitleCacheEntry(safeId, {
    video: result.video,
    cues: sanitizedCues,
    source: result.source,
  });

  if (!user || !user.emailVerified) return;

  const path = `videoSubtitleCache/${safeId}`;
  const ref = doc(db, 'videoSubtitleCache', safeId);

  try {
    const snap = await getDoc(ref);
    const common = {
      title: clampStr(result.video.title, 240, `English Video (${safeId})`),
      author: clampStr(result.video.author, 120, 'YouTube'),
      thumbnailUrl: clampStr(result.video.thumbnailUrl, 400, ''),
      source: result.source,
      cues: sanitizedCues,
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        videoId: safeId,
        cachedByUid: user.uid,
        ...common,
        createdAt: serverTimestamp(),
      });
    } else if (snap.data().cachedByUid === user.uid) {
      await updateDoc(ref, common);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function buildWordCacheKey(turkishSentence: string, englishSentence: string, wordIndex: number, clickedTurkishWord: string): string {
  const input = JSON.stringify([turkishSentence, englishSentence, wordIndex, clickedTurkishWord]);
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ code, 2246822519) >>> 0;
  }
  return sanitizeId(`wac_${h1.toString(36)}_${h2.toString(36)}`, 'wac');
}

function loadLocalWordCacheMap(): Record<string, WordAlignmentResult> {
  try {
    const raw = localStorage.getItem(WORD_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, WordAlignmentResult>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLocalWordCacheEntry(cacheKey: string, alignment: WordAlignmentResult): void {
  try {
    const map = loadLocalWordCacheMap();
    const keys = Object.keys(map);
    if (!map[cacheKey] && keys.length >= 200) {
      delete map[keys[0]];
    }
    map[cacheKey] = alignment;
    localStorage.setItem(WORD_CACHE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota limits
  }
}

export async function getCachedWordAlignment(
  user: User | null,
  turkishSentence: string,
  englishSentence: string,
  wordIndex: number,
  clickedTurkishWord: string
): Promise<WordAlignmentResult | null> {
  const cacheKey = buildWordCacheKey(turkishSentence, englishSentence, wordIndex, clickedTurkishWord);
  const localMap = loadLocalWordCacheMap();
  if (localMap[cacheKey]) {
    return { ...localMap[cacheKey], fromCache: true, usedAi: false };
  }

  if (!user) return null;

  const path = `wordAlignmentCache/${cacheKey}`;
  try {
    const snap = await getDoc(doc(db, 'wordAlignmentCache', cacheKey));
    if (!snap.exists()) return null;
    const data = snap.data();
    const result: WordAlignmentResult = {
      englishWord: String(data.englishWord ?? ''),
      englishWordIndex: Number(data.englishWordIndex ?? -1),
      englishDisplayWord: String(data.englishDisplayWord ?? ''),
      baseForm: String(data.baseForm ?? ''),
      root: String(data.root ?? ''),
      transliteration: String(data.transliteration ?? ''),
      partOfSpeech: String(data.partOfSpeech ?? 'Word'),
      englishMeaning: String(data.englishMeaning ?? clickedTurkishWord),
      grammarNote: String(data.grammarNote ?? ''),
      fromCache: true,
      usedAi: false,
    };
    if (!result.englishWord) return null;
    saveLocalWordCacheEntry(cacheKey, result);
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCachedWordAlignment(
  user: User | null,
  turkishSentence: string,
  englishSentence: string,
  wordIndex: number,
  clickedTurkishWord: string,
  alignment: WordAlignmentResult
): Promise<void> {
  const cacheKey = buildWordCacheKey(turkishSentence, englishSentence, wordIndex, clickedTurkishWord);
  saveLocalWordCacheEntry(cacheKey, alignment);

  if (!user || !user.emailVerified) return;

  const path = `wordAlignmentCache/${cacheKey}`;
  const ref = doc(db, 'wordAlignmentCache', cacheKey);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const safeWord = clampStr(alignment.englishWord, 120, 'word');
      await setDoc(ref, {
        cacheKey,
        cachedByUid: user.uid,
        clickedTurkishWord: clampStr(clickedTurkishWord, 80, 'word'),
        englishWord: safeWord,
        englishWordIndex: Math.max(-1, Math.min(500, Math.round(Number(alignment.englishWordIndex) || 0))),
        englishDisplayWord: clampStr(alignment.englishDisplayWord, 160, safeWord),
        baseForm: clampStr(alignment.baseForm, 120, ''),
        root: clampStr(alignment.root, 40, ''),
        transliteration: clampStr(alignment.transliteration, 160, ''),
        partOfSpeech: clampStr(alignment.partOfSpeech, 40, 'Word'),
        englishMeaning: clampStr(alignment.englishMeaning, 200, clickedTurkishWord),
        grammarNote: clampStr(alignment.grammarNote, 300, ''),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getDailyAiUsage(
  userId: string
): Promise<{ dateKey: string; subtitleCalls: number; wordCalls: number }> {
  const dateKey = getTodayUtcDateKey();
  const path = `users/${userId}/aiUsage/${dateKey}`;
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'aiUsage', dateKey));
    if (!snap.exists()) {
      return { dateKey, subtitleCalls: 0, wordCalls: 0 };
    }
    const data = snap.data();
    return {
      dateKey,
      subtitleCalls: Number(data.subtitleCalls ?? 0),
      wordCalls: Number(data.wordCalls ?? 0),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function incrementDailyAiUsage(
  user: User,
  kind: 'subtitle' | 'word'
): Promise<{ dateKey: string; subtitleCalls: number; wordCalls: number }> {
  await ensureUserProfile(user);
  const dateKey = getTodayUtcDateKey();
  const path = `users/${user.uid}/aiUsage/${dateKey}`;
  const ref = doc(db, 'users', user.uid, 'aiUsage', dateKey);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const subtitleCalls = kind === 'subtitle' ? 1 : 0;
      const wordCalls = kind === 'word' ? 1 : 0;
      await setDoc(ref, {
        dateKey,
        ownerId: user.uid,
        subtitleCalls,
        wordCalls,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { dateKey, subtitleCalls, wordCalls };
    }

    const prev = snap.data();
    const subtitleCalls = Math.min(100, Number(prev.subtitleCalls ?? 0) + (kind === 'subtitle' ? 1 : 0));
    const wordCalls = Math.min(500, Number(prev.wordCalls ?? 0) + (kind === 'word' ? 1 : 0));
    await updateDoc(ref, {
      subtitleCalls,
      wordCalls,
      updatedAt: serverTimestamp(),
    });
    return { dateKey, subtitleCalls, wordCalls };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function getCurrentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

export function getCurrentWeekKey(date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export async function getWeeklyAiUsage(
  userId: string
): Promise<{ weekKey: string; subtitleCalls: number; wordCalls: number }> {
  const weekKey = getCurrentWeekKey();
  const path = `users/${userId}/weeklyAiUsage/${weekKey}`;
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'weeklyAiUsage', weekKey));
    if (!snap.exists()) {
      return { weekKey, subtitleCalls: 0, wordCalls: 0 };
    }
    const data = snap.data();
    return {
      weekKey,
      subtitleCalls: Number(data.subtitleCalls ?? 0),
      wordCalls: Number(data.wordCalls ?? 0),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function incrementWeeklyAiUsage(
  user: User,
  kind: 'subtitle' | 'word'
): Promise<{ weekKey: string; subtitleCalls: number; wordCalls: number }> {
  await ensureUserProfile(user);
  const weekKey = getCurrentWeekKey();
  const path = `users/${user.uid}/weeklyAiUsage/${weekKey}`;
  const ref = doc(db, 'users', user.uid, 'weeklyAiUsage', weekKey);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const subtitleCalls = kind === 'subtitle' ? 1 : 0;
      const wordCalls = kind === 'word' ? 1 : 0;
      await setDoc(ref, {
        weekKey,
        ownerId: user.uid,
        subtitleCalls,
        wordCalls,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { weekKey, subtitleCalls, wordCalls };
    }

    const prev = snap.data();
    const subtitleCalls = Math.min(100, Number(prev.subtitleCalls ?? 0) + (kind === 'subtitle' ? 1 : 0));
    const wordCalls = Math.min(1000, Number(prev.wordCalls ?? 0) + (kind === 'word' ? 1 : 0));
    await updateDoc(ref, {
      subtitleCalls,
      wordCalls,
      updatedAt: serverTimestamp(),
    });
    return { weekKey, subtitleCalls, wordCalls };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getMonthlyAiUsage(
  userId: string
): Promise<{ monthKey: string; subtitleCalls: number; wordCalls: number }> {
  const monthKey = getCurrentMonthKey();
  const path = `users/${userId}/monthlyAiUsage/${monthKey}`;
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'monthlyAiUsage', monthKey));
    if (!snap.exists()) {
      return { monthKey, subtitleCalls: 0, wordCalls: 0 };
    }
    const data = snap.data();
    return {
      monthKey,
      subtitleCalls: Number(data.subtitleCalls ?? 0),
      wordCalls: Number(data.wordCalls ?? 0),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function incrementMonthlyAiUsage(
  user: User,
  kind: 'subtitle' | 'word'
): Promise<{ monthKey: string; subtitleCalls: number; wordCalls: number }> {
  await ensureUserProfile(user);
  const monthKey = getCurrentMonthKey();
  const path = `users/${user.uid}/monthlyAiUsage/${monthKey}`;
  const ref = doc(db, 'users', user.uid, 'monthlyAiUsage', monthKey);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const subtitleCalls = kind === 'subtitle' ? 1 : 0;
      const wordCalls = kind === 'word' ? 1 : 0;
      await setDoc(ref, {
        monthKey,
        ownerId: user.uid,
        subtitleCalls,
        wordCalls,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { monthKey, subtitleCalls, wordCalls };
    }

    const prev = snap.data();
    const subtitleCalls = Math.min(500, Number(prev.subtitleCalls ?? 0) + (kind === 'subtitle' ? 1 : 0));
    const wordCalls = Math.min(5000, Number(prev.wordCalls ?? 0) + (kind === 'word' ? 1 : 0));
    await updateDoc(ref, {
      subtitleCalls,
      wordCalls,
      updatedAt: serverTimestamp(),
    });
    return { monthKey, subtitleCalls, wordCalls };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function normalizeVideoLevel(rawLevel?: string): VideoLevel {
  return (rawLevel ?? '').toLowerCase().includes('intermediate') ? 'Intermediate' : 'Beginner';
}

export function subscribeCuratedVideos(
  onData: (videos: CuratedVideo[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'curatedVideos';
  const q = query(collection(db, 'curatedVideos'), where('isPublished', '==', true));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: Array<{ video: CuratedVideo; createdAtMs: number }> = snapshot.docs.map((d) => {
        const data = d.data();
        const level = normalizeVideoLevel(String(data.level ?? 'Beginner'));
        return {
          video: {
            videoId: d.id,
            title: String(data.title ?? ''),
            turkishTitle: String(data.turkishTitle ?? ''),
            channel: String(data.channel ?? 'YouTube'),
            level,
            durationLabel: String(data.durationLabel ?? 'Lesson'),
            topic: String(data.topic ?? 'English'),
            thumbnailUrl: String(data.thumbnailUrl ?? `https://i.ytimg.com/vi/${d.id}/hqdefault.jpg`),
            isPublished: Boolean(data.isPublished ?? true),
            isBuiltIn: false,
          },
          createdAtMs: data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : 0,
        };
      });
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items.map((i) => i.video));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function publishCuratedVideoInFirestore(
  user: User,
  video: VideoMeta,
  level: VideoLevel = 'Beginner',
  topic = 'Shared Lesson'
): Promise<void> {
  const safeId = sanitizeId(video.videoId, 'vid').slice(0, 32);
  const path = `curatedVideos/${safeId}`;
  const ref = doc(db, 'curatedVideos', safeId);

  try {
    const snap = await getDoc(ref);
    const common = {
      title: clampStr(video.title, 240, `English Video (${safeId})`),
      turkishTitle: clampStr(video.title, 240, ''),
      channel: clampStr(video.author, 120, 'YouTube'),
      topic: clampStr(topic, 80, 'Shared Lesson'),
      level: normalizeVideoLevel(level),
      durationLabel: 'Cached',
      thumbnailUrl: clampStr(video.thumbnailUrl, 400, `https://i.ytimg.com/vi/${safeId}/hqdefault.jpg`),
      isPublished: true,
      updatedAt: serverTimestamp(),
    };

    if (!snap.exists()) {
      await setDoc(ref, {
        videoId: safeId,
        addedByUid: user.uid,
        ...common,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, common);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateCuratedVideoLevelInFirestore(
  videoId: string,
  level: VideoLevel
): Promise<void> {
  const safeId = sanitizeId(videoId, 'vid').slice(0, 32);
  const path = `curatedVideos/${safeId}`;
  try {
    await updateDoc(doc(db, 'curatedVideos', safeId), {
      level: normalizeVideoLevel(level),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeCuratedVideoInFirestore(videoId: string): Promise<void> {
  const safeId = sanitizeId(videoId, 'vid').slice(0, 32);
  const path = `curatedVideos/${safeId}`;
  try {
    await deleteDoc(doc(db, 'curatedVideos', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function emailToKey(email: string): string {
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

export async function checkUserAppAccess(
  user: User
): Promise<{ allowed: boolean; via: 'owner' | 'allowlist' | 'invite' | 'none'; tier: 'free' | 'premium' | 'owner' }> {
  if (!user.emailVerified || !user.email) {
    return { allowed: false, via: 'none', tier: 'free' };
  }
  const normalizedEmail = user.email.trim().toLowerCase();
  if (normalizedEmail === OWNER_EMAIL) {
    return { allowed: true, via: 'owner', tier: 'owner' };
  }

  const emailKey = emailToKey(normalizedEmail);
  const allowPath = `allowedEmails/${emailKey}`;
  let allowTier: PlanTier | null = null;
  try {
    const allowSnap = await getDoc(doc(db, 'allowedEmails', emailKey));
    if (allowSnap.exists()) {
      allowTier = allowSnap.data().tier === 'premium' ? 'premium' : 'free';
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, allowPath);
  }

  const passPath = `invitePasses/${user.uid}`;
  let passTier: PlanTier | null = null;
  try {
    const passSnap = await getDoc(doc(db, 'invitePasses', user.uid));
    if (passSnap.exists()) {
      passTier = passSnap.data().tier === 'premium' ? 'premium' : 'free';
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, passPath);
  }

  if (allowTier !== null || passTier !== null) {
    const tier: PlanTier = allowTier === 'premium' || passTier === 'premium' ? 'premium' : 'free';
    return { allowed: true, via: allowTier !== null ? 'allowlist' : 'invite', tier };
  }

  return { allowed: false, via: 'none', tier: 'free' };
}

export async function redeemInviteCode(user: User, rawCode: string): Promise<void> {
  const cleanCode = rawCode.trim();
  if (cleanCode.length < 4 || cleanCode.length > 64 || !SAFE_ID_REGEX.test(cleanCode)) {
    throw new Error(
      'Invite codes are 4-64 characters using letters, numbers, hyphens, or underscores.'
    );
  }
  const path = `invitePasses/${user.uid}`;
  try {
    await setDoc(doc(db, 'invitePasses', user.uid), {
      uid: sanitizeId(user.uid, 'user'),
      email: clampStr((user.email || '').toLowerCase(), 200, 'user@example.com'),
      inviteCode: cleanCode,
      tier: 'free',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeAllowedEmails(
  ownerUid: string,
  onData: (entries: AllowedEmailEntry[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'allowedEmails';
  const q = query(collection(db, 'allowedEmails'), where('addedByUid', '==', ownerUid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: AllowedEmailEntry[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            emailKey: d.id,
            email: String(data.email ?? ''),
            note: String(data.note ?? ''),
            tier: (data.tier === 'premium' ? 'premium' : 'free') as PlanTier,
            addedByUid: String(data.addedByUid ?? ''),
            createdAtMs: data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : 0,
            updatedAtMs: data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : 0,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function addAllowedEmails(
  ownerUser: User,
  rawEmailsText: string,
  note = '',
  tier: PlanTier = 'free'
): Promise<{ added: string[]; invalid: string[] }> {
  const tokens = rawEmailsText
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const unique = Array.from(new Set(tokens));
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const added: string[] = [];
  const invalid: string[] = [];
  const cleanNote = clampStr(note, 120, '');
  const safeTier: PlanTier = tier === 'premium' ? 'premium' : 'free';

  for (const email of unique) {
    if (!emailPattern.test(email) || email.length < 3 || email.length > 200) {
      invalid.push(email);
      continue;
    }
    const emailKey = emailToKey(email);
    const path = `allowedEmails/${emailKey}`;
    const ref = doc(db, 'allowedEmails', emailKey);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          emailKey,
          email,
          addedByUid: ownerUser.uid,
          note: cleanNote,
          tier: safeTier,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          note: cleanNote || String(snap.data().note ?? ''),
          tier: safeTier,
          updatedAt: serverTimestamp(),
        });
      }
      added.push(email);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return { added, invalid };
}

export async function updateAllowedEmailTier(emailKey: string, tier: PlanTier): Promise<void> {
  const safeKey = sanitizeId(emailKey, 'email');
  const safeTier: PlanTier = tier === 'premium' ? 'premium' : 'free';
  const path = `allowedEmails/${safeKey}`;
  try {
    await updateDoc(doc(db, 'allowedEmails', safeKey), {
      tier: safeTier,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeAllowedEmail(emailKey: string): Promise<void> {
  const safeKey = sanitizeId(emailKey, 'email');
  const path = `allowedEmails/${safeKey}`;
  try {
    await deleteDoc(doc(db, 'allowedEmails', safeKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getInviteConfig(): Promise<InviteConfig | null> {
  const path = 'accessConfig/invite';
  try {
    const snap = await getDoc(doc(db, 'accessConfig', 'invite'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      id: 'invite',
      enabled: Boolean(data.enabled),
      code: String(data.code ?? ''),
      maxRedemptions: Number(data.maxRedemptions ?? 100),
      updatedByUid: String(data.updatedByUid ?? ''),
      createdAtMs: data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : 0,
      updatedAtMs: data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : 0,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveInviteConfig(
  ownerUser: User,
  params: { enabled: boolean; code: string; maxRedemptions?: number }
): Promise<InviteConfig> {
  const cleanCode = params.code.trim();
  if (cleanCode.length < 4 || cleanCode.length > 64 || !SAFE_ID_REGEX.test(cleanCode)) {
    throw new Error(
      'Invite code must be 4-64 characters using only letters, numbers, hyphens, or underscores.'
    );
  }
  const safeMax = Math.max(1, Math.min(1000, Math.round(params.maxRedemptions ?? 100)));
  const path = 'accessConfig/invite';
  const ref = doc(db, 'accessConfig', 'invite');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: 'invite',
        enabled: params.enabled,
        code: cleanCode,
        maxRedemptions: safeMax,
        updatedByUid: ownerUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        enabled: params.enabled,
        code: cleanCode,
        maxRedemptions: safeMax,
        updatedByUid: ownerUser.uid,
        updatedAt: serverTimestamp(),
      });
    }
    const now = Date.now();
    return {
      id: 'invite',
      enabled: params.enabled,
      code: cleanCode,
      maxRedemptions: safeMax,
      updatedByUid: ownerUser.uid,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeInvitePasses(
  onData: (passes: InvitePassEntry[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'invitePasses';
  const q = collection(db, 'invitePasses');
  return onSnapshot(
    q,
    (snapshot) => {
      const items: InvitePassEntry[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid ?? d.id),
            email: String(data.email ?? ''),
            inviteCode: String(data.inviteCode ?? ''),
            tier: (data.tier === 'premium' ? 'premium' : 'free') as PlanTier,
            createdAtMs: data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : 0,
            updatedAtMs: data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : 0,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

export async function updateInvitePassTier(uid: string, tier: PlanTier): Promise<void> {
  const safeUid = sanitizeId(uid, 'user');
  const safeTier: PlanTier = tier === 'premium' ? 'premium' : 'free';
  const path = `invitePasses/${safeUid}`;
  try {
    await updateDoc(doc(db, 'invitePasses', safeUid), {
      tier: safeTier,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeInvitePass(uid: string): Promise<void> {
  const safeUid = sanitizeId(uid, 'user');
  const path = `invitePasses/${safeUid}`;
  try {
    await deleteDoc(doc(db, 'invitePasses', safeUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

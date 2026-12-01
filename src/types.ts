export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  turkish: string;
  english: string;
}

export interface VideoMeta {
  videoId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
}

export type SubtitleSource =
  | 'youtube_captions'
  | 'gemini_video'
  | 'custom_transcript'
  | 'local_srt';

export interface SubtitleLoadResult {
  video: VideoMeta;
  cues: SubtitleCue[];
  source: SubtitleSource;
  usedAi?: boolean;
  fromCache?: boolean;
}

export interface WordAlignmentResult {
  englishWord: string;
  englishWordIndex: number;
  englishDisplayWord: string;
  baseForm: string;
  root: string;
  transliteration: string;
  partOfSpeech: string;
  englishMeaning: string;
  grammarNote: string;
  usedAi?: boolean;
  fromCache?: boolean;
}

export type PlanTier = 'free' | 'premium';

export interface BudgetStatus {
  signedIn: boolean;
  emailVerified?: boolean;
  hasAccess?: boolean;
  isOwner: boolean;
  tier: 'free' | 'premium' | 'owner';
  email: string | null;
  weekKey?: string;
  monthKey: string;
  monthlyBudgetUsd: number;
  estimatedSpendUsd: number;
  budgetRemainingUsd: number;
  userWordCallsUsed: number;
  userWordCallsLimit: number;
  userWordPeriod: 'week' | 'month';
  userSubtitleCallsUsed: number;
  userSubtitleCallsLimit: number;
  userVideoPeriod: 'week' | 'month' | 'unlimited';
  userUncaptionedCallsUsed: number;
  userUncaptionedCallsLimit: number;
  maxUncaptionedMinutes: number;
  canUseVideoAi: boolean;
}

export interface AllowedEmailEntry {
  emailKey: string;
  email: string;
  note: string;
  tier: PlanTier;
  addedByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface InviteConfig {
  id: string;
  enabled: boolean;
  code: string;
  maxRedemptions: number;
  updatedByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface InvitePassEntry {
  uid: string;
  email: string;
  inviteCode: string;
  tier: PlanTier;
  createdAtMs: number;
  updatedAtMs?: number;
}

export type MasteryLevel = 'new' | 'learning' | 'mastered';

export interface VocabCard {
  id: string;
  ownerId: string;
  englishWord: string;
  englishDisplayWord: string;
  baseForm: string;
  root: string;
  transliteration: string;
  partOfSpeech: string;
  englishMeaning: string;
  clickedTurkishWord: string;
  grammarNote: string;
  turkishSentence: string;
  englishSentence: string;
  videoId: string;
  videoTitle: string;
  timestampSec: number;
  masteryLevel: MasteryLevel;
  reviewCount: number;
  correctCount: number;
  nextReviewAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface VideoHistoryItem {
  videoId: string;
  ownerId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  lastTimestampSec: number;
  savedWordCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export type VideoLevel = 'Beginner' | 'Intermediate';

export interface CuratedVideo {
  videoId: string;
  title: string;
  turkishTitle: string;
  channel: string;
  level: string;
  durationLabel: string;
  topic: string;
  thumbnailUrl?: string;
  isPublished?: boolean;
  isBuiltIn?: boolean;
}

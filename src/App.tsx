import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { CURATED_ENGLISH_VIDEOS } from './data/curatedVideos';
import { auth } from './lib/firebase';
import { parseTranscriptLocally } from './lib/srtParser';
import {
  buildCardId,
  checkUserAppAccess,
  createVocabCardInFirestore,
  deleteVocabCardInFirestore,
  ensureUserProfile,
  getCachedVideoSubtitles,
  getCachedWordAlignment,
  getMonthlyAiUsage,
  getWeeklyAiUsage,
  incrementMonthlyAiUsage,
  incrementWeeklyAiUsage,
  listLocalCachedVideos,
  loadGuestVocab,
  migrateGuestCardsToFirestore,
  OWNER_EMAIL,
  publishCuratedVideoInFirestore,
  recordVocabReviewInFirestore,
  removeCuratedVideoInFirestore,
  saveCachedVideoSubtitles,
  saveCachedWordAlignment,
  saveGuestVocab,
  subscribeAllowedEmails,
  subscribeCuratedVideos,
  subscribeInvitePasses,
  subscribeVideoHistory,
  subscribeVocabCards,
  updateCuratedVideoLevelInFirestore,
  updateVocabDetailsInFirestore,
  upsertVideoHistoryInFirestore,
} from './lib/vocabStore';
import type {
  AllowedEmailEntry,
  BudgetStatus,
  CuratedVideo,
  InvitePassEntry,
  MasteryLevel,
  SubtitleCue,
  SubtitleLoadResult,
  VideoHistoryItem,
  VideoLevel,
  VideoMeta,
  VocabCard,
  WordAlignmentResult,
} from './types';
import { AccessGate } from './components/AccessGate';
import { CapturedWordPanel } from './components/CapturedWordPanel';
import { PracticeDeck } from './components/PracticeDeck';
import { VideoLibrary } from './components/VideoLibrary';
import { VocabularyVault } from './components/VocabularyVault';
import { YouTubeStage } from './components/YouTubeStage';

type AppTab = 'watch' | 'vault' | 'practice' | 'library';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('watch');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [hasAppAccess, setHasAppAccess] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [emailVerifiedFlag, setEmailVerifiedFlag] = useState(false);
  const [initialInviteCode] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get('invite')?.trim() || '';
    } catch {
      return '';
    }
  });

  const [cards, setCards] = useState<VocabCard[]>(() => loadGuestVocab());
  const [videoHistory, setVideoHistory] = useState<VideoHistoryItem[]>([]);
  const [cachedVideos, setCachedVideos] = useState<VideoMeta[]>(() => listLocalCachedVideos());
  const [sharedCuratedVideos, setSharedCuratedVideos] = useState<CuratedVideo[]>([]);
  const [allowedEmails, setAllowedEmails] = useState<AllowedEmailEntry[]>([]);
  const [invitePasses, setInvitePasses] = useState<InvitePassEntry[]>([]);
  const [librarySyncError, setLibrarySyncError] = useState<string | null>(null);
  const [budgetStatus, setBudgetStatus] = useState<BudgetStatus | null>(null);
  const [publishingToLibrary, setPublishingToLibrary] = useState(false);
  const [practiceFilter, setPracticeFilter] = useState<'all' | MasteryLevel>('all');

  // Video & subtitle state
  const [videoInput, setVideoInput] = useState('');
  const [loadingVideo, setLoadingVideo] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canPasteTranscript, setCanPasteTranscript] = useState(false);
  const [subtitleData, setSubtitleData] = useState<SubtitleLoadResult | null>(null);
  const [seekRequest, setSeekRequest] = useState<{
    videoId: string;
    sec: number;
    nonce: number;
  } | null>(null);

  // Word click & alignment state
  const [aligningWordKey, setAligningWordKey] = useState<string | null>(null);
  const [aligningWordText, setAligningWordText] = useState<string | null>(null);
  const [alignmentError, setAlignmentError] = useState<string | null>(null);
  const [activeCard, setActiveCard] = useState<VocabCard | null>(null);
  const [highlightedEnglish, setHighlightedEnglish] = useState<{
    cueId: string;
    wordIndex: number;
    englishWord: string;
  } | null>(null);
  const [clickedWordKeys, setClickedWordKeys] = useState<Set<string>>(() => new Set());
  const lastSavedHistoryTimeRef = useRef<number>(0);
  const subtitleAbortRef = useRef<AbortController | null>(null);
  const cardsRef = useRef<VocabCard[]>(cards);
  cardsRef.current = cards;

  const mergedCuratedVideos = useMemo<CuratedVideo[]>(() => {
    const builtInIds = new Set(CURATED_ENGLISH_VIDEOS.map((v) => v.videoId));
    const builtIns = CURATED_ENGLISH_VIDEOS.map((v) => ({
      ...v,
      isBuiltIn: true,
      isPublished: true,
    }));
    const extras = sharedCuratedVideos.filter((v) => !builtInIds.has(v.videoId));
    return [...builtIns, ...extras];
  }, [sharedCuratedVideos]);

  const mergedCuratedRef = useRef<CuratedVideo[]>(mergedCuratedVideos);
  mergedCuratedRef.current = mergedCuratedVideos;

  const refreshBudgetStatus = useCallback(
    async (activeUser: User | null, userHasAccess: boolean) => {
      try {
        const headers: Record<string, string> = {};
        if (activeUser) {
          const token = await activeUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }
        const resp = await fetch('/api/budget/status', { headers });
        if (!resp.ok) return;
        const serverStatus = (await resp.json()) as BudgetStatus;

        if (activeUser && activeUser.emailVerified && userHasAccess) {
          try {
            if (serverStatus.tier === 'free') {
              const fsWeekly = await getWeeklyAiUsage(activeUser.uid);
              serverStatus.userWordCallsUsed = Math.min(
                serverStatus.userWordCallsLimit,
                Math.max(serverStatus.userWordCallsUsed, fsWeekly.wordCalls)
              );
              if (serverStatus.userSubtitleCallsLimit > 0) {
                serverStatus.userSubtitleCallsUsed = Math.min(
                  serverStatus.userSubtitleCallsLimit,
                  Math.max(serverStatus.userSubtitleCallsUsed, fsWeekly.subtitleCalls)
                );
              }
            } else {
              const fsMonthly = await getMonthlyAiUsage(activeUser.uid);
              serverStatus.userWordCallsUsed = Math.min(
                serverStatus.userWordCallsLimit,
                Math.max(serverStatus.userWordCallsUsed, fsMonthly.wordCalls)
              );
              if (serverStatus.isOwner && serverStatus.userSubtitleCallsLimit > 0) {
                serverStatus.userSubtitleCallsUsed = Math.min(
                  serverStatus.userSubtitleCallsLimit,
                  Math.max(serverStatus.userSubtitleCallsUsed, fsMonthly.subtitleCalls)
                );
              }
            }
          } catch {
            // Non-fatal fallback to server usage
          }
        }

        setBudgetStatus(serverStatus);
      } catch {
        // Non-fatal network fallback
      }
    },
    []
  );

  const verifyAndSyncAccess = useCallback(
    async (activeUser: User | null) => {
      if (!activeUser) {
        setEmailVerifiedFlag(false);
        setHasAppAccess(false);
        setCheckingAccess(false);
        setCards(loadGuestVocab());
        setVideoHistory([]);
        setSharedCuratedVideos([]);
        setAllowedEmails([]);
        setInvitePasses([]);
        setSubtitleData(null);
        void refreshBudgetStatus(null, false);
        return;
      }

      setEmailVerifiedFlag(activeUser.emailVerified);
      if (!activeUser.emailVerified) {
        setHasAppAccess(false);
        setCheckingAccess(false);
        void refreshBudgetStatus(activeUser, false);
        return;
      }

      setCheckingAccess(true);
      try {
        const accessResult = await checkUserAppAccess(activeUser);
        setHasAppAccess(accessResult.allowed);

        if (accessResult.allowed) {
          try {
            await ensureUserProfile(activeUser);
            const guest = loadGuestVocab();
            if (guest.length > 0) {
              await migrateGuestCardsToFirestore(activeUser, guest);
            }
          } catch (err) {
            console.error('Auth profile sync error:', err);
          }
          if (window.location.search.includes('invite=')) {
            window.history.replaceState({}, '', window.location.pathname);
          }
        }

        void refreshBudgetStatus(activeUser, accessResult.allowed);
      } catch (err) {
        console.error('Access check error:', err);
        setHasAppAccess(false);
        void refreshBudgetStatus(activeUser, false);
      } finally {
        setCheckingAccess(false);
      }
    },
    [refreshBudgetStatus]
  );

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      void verifyAndSyncAccess(nextUser);
    });
    return () => unsub();
  }, [verifyAndSyncAccess]);

  // Firestore real-time subscriptions (only when authReady && verified && approved)
  useEffect(() => {
    if (!authReady || !user || !emailVerifiedFlag || !hasAppAccess) return;
    const unsubCards = subscribeVocabCards(
      user.uid,
      (nextCards) => {
        setCards(nextCards);
      },
      (err) => {
        setAlignmentError(err.message);
      }
    );
    const unsubHistory = subscribeVideoHistory(
      user.uid,
      (items) => {
        setVideoHistory(items);
      },
      (err) => {
        console.error('Video history sync error:', err.message);
      }
    );
    const unsubCurated = subscribeCuratedVideos(
      (items) => {
        setLibrarySyncError(null);
        setSharedCuratedVideos(items);
      },
      (err) => {
        setLibrarySyncError(err.message);
        console.error('Shared library sync error:', err.message);
      }
    );

    const isOwnerAccount = user.email?.trim().toLowerCase() === OWNER_EMAIL;
    const unsubAllowlist = isOwnerAccount
      ? subscribeAllowedEmails(
          user.uid,
          (entries) => setAllowedEmails(entries),
          (err) => console.error('Allowlist sync error:', err.message)
        )
      : () => {};
    const unsubPasses = isOwnerAccount
      ? subscribeInvitePasses(
          (passes) => setInvitePasses(passes),
          (err) => console.error('Invite pass sync error:', err.message)
        )
      : () => {};

    return () => {
      unsubCards();
      unsubHistory();
      unsubCurated();
      unsubAllowlist();
      unsubPasses();
    };
  }, [authReady, user, emailVerifiedFlag, hasAppAccess]);

  // Persist guest cards locally whenever cards change while signed out
  useEffect(() => {
    if (authReady && !user) {
      saveGuestVocab(cards);
    }
  }, [cards, authReady, user]);

  const extractClientVideoId = (input: string): string | null => {
    const trimmed = input.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const parsed = new URL(withProto);
      if (parsed.hostname.includes('youtu.be')) {
        const candidate = parsed.pathname.replace(/^\/+/, '').split('/')[0];
        return /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
      }
      const vParam = parsed.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
      const pathMatch = parsed.pathname.match(/\/(?:embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (pathMatch) return pathMatch[1];
    } catch {
      const fallback = trimmed.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([a-zA-Z0-9_-]{11})/);
      if (fallback) return fallback[1];
    }
    return null;
  };

  const loadYouTubeVideo = useCallback(
    async (input: string, customTranscript?: string, startSec?: number) => {
      const parsedId = extractClientVideoId(input);
      if (!parsedId) {
        setLoadError('Please enter a valid YouTube URL or 11-character video ID.');
        return;
      }

      if (subtitleAbortRef.current) {
        subtitleAbortRef.current.abort();
      }
      const controller = new AbortController();
      subtitleAbortRef.current = controller;

      setLoadingVideo(true);
      setLoadError(null);
      setCanPasteTranscript(false);
      setHighlightedEnglish(null);
      setVideoInput(`https://www.youtube.com/watch?v=${parsedId}`);

      const curatedMatch = mergedCuratedRef.current.find((v) => v.videoId === parsedId);
      setSubtitleData((prev) => ({
        video: {
          videoId: parsedId,
          title:
            curatedMatch?.title ||
            (prev?.video.videoId === parsedId ? prev.video.title : `English Video (${parsedId})`),
          author:
            curatedMatch?.channel ||
            (prev?.video.videoId === parsedId ? prev.video.author : 'YouTube'),
          thumbnailUrl: `https://i.ytimg.com/vi/${parsedId}/hqdefault.jpg`,
        },
        cues: prev?.video.videoId === parsedId ? prev.cues : [],
        source: prev?.video.videoId === parsedId ? prev.source : 'gemini_video',
      }));

      if (typeof startSec === 'number' && startSec > 0) {
        setSeekRequest({
          videoId: parsedId,
          sec: startSec,
          nonce: Date.now(),
        });
      }

      // Fetch lightweight oEmbed title/author immediately in parallel
      const metaPromise = (async () => {
        try {
          const metaHeaders: Record<string, string> = {};
          const activeMetaUser = auth.currentUser ?? user;
          if (activeMetaUser) {
            const token = await activeMetaUser.getIdToken();
            metaHeaders.Authorization = `Bearer ${token}`;
          }
          const r = await fetch(`/api/youtube/meta?v=${encodeURIComponent(parsedId)}`, {
            headers: metaHeaders,
            signal: controller.signal,
          });
          if (!r.ok) return null;
          const meta = (await r.json()) as { video?: VideoMeta } | null;
          if (!meta?.video || controller.signal.aborted) return null;
          setSubtitleData((prev) =>
            prev && prev.video.videoId === parsedId ? { ...prev, video: meta.video! } : prev
          );
          return meta.video;
        } catch {
          return null;
        }
      })();

      try {
        const trimmedCustom = customTranscript?.trim();

        // 1. Free local SRT/VTT/bilingual parser (0 AI calls)
        if (trimmedCustom) {
          const localParsed = parseTranscriptLocally(trimmedCustom);
          if (localParsed.isFullyBilingual && localParsed.cues.length > 0) {
            const resolvedMeta = (await metaPromise) || {
              videoId: parsedId,
              title: curatedMatch?.title || `English Video (${parsedId})`,
              author: curatedMatch?.channel || 'YouTube',
              thumbnailUrl: `https://i.ytimg.com/vi/${parsedId}/hqdefault.jpg`,
            };
            if (controller.signal.aborted) return;

            const localResult: SubtitleLoadResult = {
              video: resolvedMeta,
              cues: localParsed.cues,
              source: 'local_srt',
              usedAi: false,
              fromCache: false,
            };
            setSubtitleData(localResult);
            void saveCachedVideoSubtitles(user, localResult)
              .then(() => {
                setCachedVideos(listLocalCachedVideos());
              })
              .catch(() => {});

            if (user) {
              const existingCount = cardsRef.current.filter(
                (c) => c.videoId === resolvedMeta.videoId
              ).length;
              void upsertVideoHistoryInFirestore(user, resolvedMeta, startSec ?? 0, existingCount);
            }
            return;
          }
        } else {
          // 2. Check L1 localStorage + L2 Firestore subtitle cache (0 AI calls)
          try {
            const cached = await getCachedVideoSubtitles(user, parsedId);
            if (controller.signal.aborted) return;
            if (cached && cached.cues.length > 0) {
              setSubtitleData(cached);
              if (user) {
                const existingCount = cardsRef.current.filter(
                  (c) => c.videoId === cached.video.videoId
                ).length;
                void upsertVideoHistoryInFirestore(user, cached.video, startSec ?? 0, existingCount);
              }
              return;
            }
          } catch {
            // Fall through to server if cache lookup fails
          }
        }

        // 3. Server lookup (native YouTube captions first, then owner-only Gemini fallback)
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const activeUser = auth.currentUser ?? user;
        if (activeUser) {
          const token = await activeUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }

        const resp = await fetch('/api/youtube/subtitles', {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            videoInput: parsedId,
            customTranscript: trimmedCustom,
          }),
        });
        const data = (await resp.json()) as SubtitleLoadResult & {
          error?: string;
          canPasteTranscript?: boolean;
        };

        if (controller.signal.aborted) return;

        if (!resp.ok) {
          setLoadError(data.error || 'Could not extract captions from this YouTube video.');
          setCanPasteTranscript(Boolean(data.canPasteTranscript));
          return;
        }

        setSubtitleData(data);
        void saveCachedVideoSubtitles(user, data)
          .then(() => {
            setCachedVideos(listLocalCachedVideos());
          })
          .catch(() => {});

        if (data.usedAi && user) {
          void Promise.all([
            incrementWeeklyAiUsage(user, 'subtitle'),
            incrementMonthlyAiUsage(user, 'subtitle'),
          ])
            .then(() => refreshBudgetStatus(user, hasAppAccess))
            .catch(() => {});
        } else {
          void refreshBudgetStatus(user, hasAppAccess);
        }

        if (user) {
          const existingCount = cardsRef.current.filter(
            (c) => c.videoId === data.video.videoId
          ).length;
          void upsertVideoHistoryInFirestore(user, data.video, startSec ?? 0, existingCount);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError(
          err instanceof Error ? err.message : 'Network error connecting to subtitle service.'
        );
        setCanPasteTranscript(true);
      } finally {
        if (!controller.signal.aborted) {
          setLoadingVideo(false);
        }
      }
    },
    [user, hasAppAccess, refreshBudgetStatus]
  );

  // Auto-load the first shared lesson once approved & available if nothing is loaded yet
  const initialLoadedRef = useRef(false);
  useEffect(() => {
    if (!authReady || !user || !emailVerifiedFlag || !hasAppAccess) return;
    if (initialLoadedRef.current) return;
    const firstVideo = mergedCuratedVideos[0];
    if (!firstVideo || subtitleData || loadingVideo) return;
    initialLoadedRef.current = true;
    void loadYouTubeVideo(firstVideo.videoId);
  }, [authReady, user, emailVerifiedFlag, hasAppAccess, mergedCuratedVideos, subtitleData, loadingVideo, loadYouTubeVideo]);

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      initialLoadedRef.current = false;
      await signOut(auth);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleWordClick = async ({
    clickedWord,
    wordIndex,
    cue,
    video,
  }: {
    clickedWord: string;
    wordIndex: number;
    cue: SubtitleCue;
    video: VideoMeta;
  }) => {
    const wordKey = `${cue.id}:${wordIndex}:${clickedWord.toLowerCase()}`;
    setAligningWordKey(wordKey);
    setAligningWordText(clickedWord);
    setAlignmentError(null);

    try {
      // 1. Check already saved cards in memory (0 Firestore/AI calls)
      const existingCardMatch = cardsRef.current.find(
        (c) =>
          c.videoId === video.videoId && c.timestampSec === cue.startSec &&
          c.englishSentence.trim() === cue.english.trim() &&
          c.turkishSentence.trim() === cue.turkish.trim() &&
          c.clickedTurkishWord.trim().toLowerCase() === clickedWord.trim().toLowerCase()
      );
      if (existingCardMatch) {
        const englishTokens = cue.english.split(/\s+/).filter(Boolean);
        const foundIdx = englishTokens.findIndex((t) => t.includes(existingCardMatch.englishWord));
        setHighlightedEnglish({
          cueId: cue.id,
          wordIndex: foundIdx,
          englishWord: existingCardMatch.englishWord,
        });
        setClickedWordKeys((prev) => {
          const next = new Set(prev);
          next.add(wordKey);
          return next;
        });
        setActiveCard(existingCardMatch);
        return;
      }

      // 2. Check localStorage + Firestore word alignment cache (0 AI calls)
      let data: (WordAlignmentResult & { error?: string }) | null = null;
      try {
        data = await getCachedWordAlignment(user, cue.turkish, cue.english, wordIndex, clickedWord);
      } catch {
        data = null;
      }

      // 3. Call server Gemini alignment only on cache miss
      if (!data) {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const activeUser = auth.currentUser ?? user;
        if (activeUser) {
          const token = await activeUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }

        const resp = await fetch('/api/vocabulary/align-word', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            clickedTurkishWord: clickedWord,
            wordIndex,
            englishSentence: cue.english,
            turkishSentence: cue.turkish,
          }),
        });
        const serverData = (await resp.json()) as WordAlignmentResult & { error?: string };

        if (!resp.ok) {
          setAlignmentError(serverData.error || 'Could not align that word to English.');
          return;
        }
        data = serverData;

        void saveCachedWordAlignment(user, cue.turkish, cue.english, wordIndex, clickedWord, serverData).catch(() => {});

        if (serverData.usedAi && user) {
          void Promise.all([
            incrementWeeklyAiUsage(user, 'word'),
            incrementMonthlyAiUsage(user, 'word'),
          ])
            .then(() => refreshBudgetStatus(user, hasAppAccess))
            .catch(() => {});
        }
      }

      setHighlightedEnglish({
        cueId: cue.id,
        wordIndex: data.englishWordIndex,
        englishWord: data.englishWord,
      });

      setClickedWordKeys((prev) => {
        const next = new Set(prev);
        next.add(wordKey);
        return next;
      });

      if (user) {
        const savedCard = await createVocabCardInFirestore(user, {
          alignment: data,
          clickedTurkishWord: clickedWord,
          turkishSentence: cue.turkish,
          englishSentence: cue.english,
          video,
          timestampSec: cue.startSec,
        });
        setActiveCard(savedCard);
        const countForVideo = cards.filter((c) => c.videoId === video.videoId).length + 1;
        void upsertVideoHistoryInFirestore(user, video, cue.startSec, countForVideo);
      } else {
        const cardId = buildCardId(video.videoId, data.englishWord, cue.startSec);
        const nowMs = Date.now();
        const guestCard: VocabCard = {
          id: cardId,
          ownerId: 'guest',
          englishWord: data.englishWord,
          englishDisplayWord: data.englishDisplayWord || data.englishWord,
          baseForm: data.baseForm || '',
          root: data.root || '',
          transliteration: data.transliteration || '',
          partOfSpeech: data.partOfSpeech || 'Word',
          englishMeaning: data.englishMeaning || clickedWord,
          clickedTurkishWord: clickedWord,
          grammarNote: data.grammarNote || '',
          turkishSentence: cue.turkish,
          englishSentence: cue.english,
          videoId: video.videoId,
          videoTitle: video.title,
          timestampSec: cue.startSec,
          masteryLevel: 'new',
          reviewCount: 0,
          correctCount: 0,
          nextReviewAtMs: nowMs,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        setCards((prev) => {
          const filtered = prev.filter((c) => c.id !== cardId);
          return [guestCard, ...filtered];
        });
        setActiveCard(guestCard);
      }
    } catch (err) {
      setAlignmentError(err instanceof Error ? err.message : 'Word alignment failed.');
    } finally {
      setAligningWordKey(null);
      setAligningWordText(null);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    if (activeCard?.id === cardId) {
      setActiveCard(null);
    }
    if (user) {
      await deleteVocabCardInFirestore(user.uid, cardId);
    } else {
      setCards((prev) => prev.filter((c) => c.id !== cardId));
    }
  };

  const handleUpdateCard = async (
    cardId: string,
    updates: { englishMeaning: string; grammarNote: string; englishDisplayWord: string }
  ) => {
    if (user) {
      await updateVocabDetailsInFirestore(user.uid, cardId, updates);
    } else {
      setCards((prev) =>
        prev.map((c) =>
          c.id === cardId
            ? {
                ...c,
                ...updates,
                updatedAtMs: Date.now(),
              }
            : c
        )
      );
    }
  };

  const handleRecordReview = async (card: VocabCard, wasCorrect: boolean) => {
    if (user) {
      await recordVocabReviewInFirestore(user.uid, card, wasCorrect);
    } else {
      setCards((prev) =>
        prev.map((c) => {
          if (c.id !== card.id) return c;
          const reviewCount = c.reviewCount + 1;
          const correctCount = c.correctCount + (wasCorrect ? 1 : 0);
          const masteryLevel: MasteryLevel = !wasCorrect
            ? 'learning'
            : correctCount >= 3
            ? 'mastered'
            : 'learning';
          return {
            ...c,
            reviewCount,
            correctCount,
            masteryLevel,
            nextReviewAtMs: Date.now() + (wasCorrect ? 24 : 1) * 3600 * 1000,
            updatedAtMs: Date.now(),
          };
        })
      );
    }
  };

  const handleJumpToTimestamp = (videoId: string, sec: number) => {
    setActiveTab('watch');
    if (subtitleData?.video.videoId === videoId) {
      setSeekRequest({ videoId, sec, nonce: Date.now() });
    } else {
      void loadYouTubeVideo(videoId, undefined, sec);
    }
  };

  const handleSelectLibraryVideo = (videoId: string, startSec?: number) => {
    setActiveTab('watch');
    void loadYouTubeVideo(videoId, undefined, startSec);
  };

  const handleTimeUpdate = useCallback(
    (sec: number) => {
      if (!user || !subtitleData) return;
      const now = Date.now();
      if (now - lastSavedHistoryTimeRef.current > 15000) {
        lastSavedHistoryTimeRef.current = now;
        const count = cards.filter((c) => c.videoId === subtitleData.video.videoId).length;
        void upsertVideoHistoryInFirestore(user, subtitleData.video, sec, count);
      }
    },
    [user, subtitleData, cards]
  );

  const currentVideoCards = useMemo(() => {
    const vid = subtitleData?.video.videoId;
    if (!vid) return [];
    return cards.filter((c) => c.videoId === vid);
  }, [cards, subtitleData]);

  const handlePublishToLibrary = async (video: VideoMeta, level: VideoLevel = 'Beginner') => {
    if (!user || !subtitleData || subtitleData.video.videoId !== video.videoId) return;
    setPublishingToLibrary(true);
    try {
      await saveCachedVideoSubtitles(user, subtitleData);
      await publishCuratedVideoInFirestore(user, video, level);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not publish video to shared library.');
    } finally {
      setPublishingToLibrary(false);
    }
  };

  const handleQuickPublishFromLibrary = async (video: VideoMeta, level: VideoLevel = 'Beginner') => {
    if (!user) return;
    setLibrarySyncError(null);
    try {
      const cached = await getCachedVideoSubtitles(user, video.videoId);
      if (cached && cached.cues.length > 0) {
        await saveCachedVideoSubtitles(user, cached);
      }
      await publishCuratedVideoInFirestore(user, video, level);
    } catch (err) {
      setLibrarySyncError(err instanceof Error ? err.message : 'Could not add video to shared library.');
    }
  };

  const handleUpdateLibraryLevel = async (videoId: string, level: VideoLevel) => {
    try {
      await updateCuratedVideoLevelInFirestore(videoId, level);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not update lesson level.');
    }
  };

  const handleRemoveFromLibrary = async (videoId: string) => {
    try {
      await removeCuratedVideoInFirestore(videoId);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not remove video from shared library.');
    }
  };

  const isCurrentVideoPublished = useMemo(() => {
    const vid = subtitleData?.video.videoId;
    if (!vid) return false;
    return mergedCuratedVideos.some((v) => v.videoId === vid);
  }, [subtitleData, mergedCuratedVideos]);

  const practiceCards = useMemo(() => {
    if (practiceFilter === 'all') return cards;
    return cards.filter((c) => c.masteryLevel === practiceFilter);
  }, [cards, practiceFilter]);

  const isAuthorizedSession = Boolean(authReady && user && emailVerifiedFlag && hasAppAccess);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Wordmark */}
          <a
            href="#watch"
            onClick={(e) => {
              e.preventDefault();
              if (isAuthorizedSession) setActiveTab('watch');
            }}
            className="font-display text-xl sm:text-[22px] font-bold tracking-tight whitespace-nowrap shrink-0"
          >
            <span className="text-slate-900">Video</span>
            <span className="text-teal-600">English</span>
          </a>

          {/* Zone 2: 4 Single-line Text Navigation Links (visible once approved) */}
          {isAuthorizedSession ? (
            <nav
              aria-label="Primary"
              className="flex items-center gap-5 sm:gap-7 overflow-x-auto text-sm font-medium"
            >
              {(
                [
                  { id: 'watch', label: 'Watch & Capture' },
                  { id: 'vault', label: 'Vocabulary Vault' },
                  { id: 'practice', label: 'Practice Deck' },
                  { id: 'library', label: 'Video Library' },
                ] as const
              ).map((navItem) => {
                const isActive = activeTab === navItem.id;
                return (
                  <button
                    key={navItem.id}
                    type="button"
                    onClick={() => setActiveTab(navItem.id)}
                    className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-teal-700 text-slate-900 font-semibold'
                        : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                    }`}
                  >
                    {navItem.label}
                  </button>
                );
              })}
            </nav>
          ) : (
            <div className="text-xs font-medium text-slate-500 whitespace-nowrap">
              From subtitles to fluency
            </div>
          )}

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void handleSignOut()}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign out ({user.displayName?.split(' ')[0] || user.email?.split('@')[0] || 'Account'})
              </button>
            ) : (
              <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
                Private Access
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Stage */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-4 sm:py-5">
        {!isAuthorizedSession ? (
          <AccessGate
            user={user}
            authReady={authReady}
            checkingAccess={checkingAccess}
            hasAccess={hasAppAccess}
            initialInviteCode={initialInviteCode}
            onAccessGranted={() => verifyAndSyncAccess(auth.currentUser)}
            onUserReloaded={() => verifyAndSyncAccess(auth.currentUser)}
          />
        ) : (
          <>
            {activeTab === 'watch' && (
              <YouTubeStage
                videoInput={videoInput}
                onVideoInputChange={setVideoInput}
                onLoadVideo={(input, custom) => loadYouTubeVideo(input, custom)}
                curatedVideos={mergedCuratedVideos}
                loadingVideo={loadingVideo}
                loadError={loadError}
                canPasteTranscript={canPasteTranscript}
                subtitleData={subtitleData}
                seekRequest={seekRequest}
                onWordClick={handleWordClick}
                aligningWordKey={aligningWordKey}
                highlightedEnglish={highlightedEnglish}
                savedWordKeys={clickedWordKeys}
                onTimeUpdate={handleTimeUpdate}
                budgetStatus={budgetStatus}
                isPublishedToLibrary={isCurrentVideoPublished}
                publishingToLibrary={publishingToLibrary}
                onPublishToLibrary={handlePublishToLibrary}
                inspectorPanel={
                  <CapturedWordPanel
                    activeCard={activeCard}
                    aligningWord={aligningWordText}
                    alignmentError={alignmentError}
                    videoCards={currentVideoCards}
                    totalVaultCount={cards.length}
                    onDeleteCard={(id) => void handleDeleteCard(id)}
                    onJumpToTimestamp={handleJumpToTimestamp}
                    onOpenVault={() => setActiveTab('vault')}
                    onStartPractice={() => {
                      setPracticeFilter('all');
                      setActiveTab('practice');
                    }}
                  />
                }
              />
            )}

            {activeTab === 'vault' && (
              <VocabularyVault
                cards={cards}
                onJumpToVideoTimestamp={handleJumpToTimestamp}
                onDeleteCard={(id) => void handleDeleteCard(id)}
                onUpdateCard={handleUpdateCard}
                onStartPractice={(filter = 'all') => {
                  setPracticeFilter(filter);
                  setActiveTab('practice');
                }}
              />
            )}

            {activeTab === 'practice' && (
              <PracticeDeck
                cards={practiceCards}
                onRecordReview={handleRecordReview}
                onJumpToVideoTimestamp={handleJumpToTimestamp}
                onGoToWatch={() => setActiveTab('watch')}
              />
            )}

            {activeTab === 'library' && (
              <VideoLibrary
                ownerUser={user}
                allowedEmails={allowedEmails}
                invitePasses={invitePasses}
                history={videoHistory}
                cachedVideos={cachedVideos}
                curatedVideos={mergedCuratedVideos}
                activeVideoId={subtitleData?.video.videoId ?? ''}
                budgetStatus={budgetStatus}
                librarySyncError={librarySyncError}
                onSelectVideo={handleSelectLibraryVideo}
                onQuickPublishVideo={handleQuickPublishFromLibrary}
                onUpdateCuratedVideoLevel={(videoId, level) =>
                  void handleUpdateLibraryLevel(videoId, level)
                }
                onRemoveCuratedVideo={(videoId) => void handleRemoveFromLibrary(videoId)}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

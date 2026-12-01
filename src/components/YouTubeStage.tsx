import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileText,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BudgetStatus,
  CuratedVideo,
  SubtitleCue,
  SubtitleLoadResult,
  VideoLevel,
  VideoMeta,
} from '../types';

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementId: string | HTMLElement,
        options: {
          videoId: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (event: { target: YTPlayer }) => void;
            onStateChange?: (event: { data: number; target: YTPlayer }) => void;
          };
        }
      ) => YTPlayer;
      PlayerState?: {
        PLAYING: number;
        PAUSED: number;
        ENDED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayer {
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  cueVideoById: (videoId: string, startSeconds?: number) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  destroy: () => void;
}

interface YouTubeStageProps {
  videoInput: string;
  onVideoInputChange: (val: string) => void;
  onLoadVideo: (input: string, customTranscript?: string) => Promise<void>;
  curatedVideos: CuratedVideo[];
  loadingVideo: boolean;
  loadError: string | null;
  canPasteTranscript: boolean;
  subtitleData: SubtitleLoadResult | null;
  seekRequest: { videoId: string; sec: number; nonce: number } | null;
  onWordClick: (params: {
    clickedWord: string;
    wordIndex: number;
    cue: SubtitleCue;
    video: VideoMeta;
  }) => Promise<void>;
  aligningWordKey: string | null;
  highlightedEnglish: { cueId: string; wordIndex: number; englishWord: string } | null;
  savedWordKeys: Set<string>;
  onTimeUpdate?: (sec: number) => void;
  inspectorPanel: React.ReactNode;
  budgetStatus?: BudgetStatus | null;
  isPublishedToLibrary?: boolean;
  publishingToLibrary?: boolean;
  onPublishToLibrary?: (video: VideoMeta, level: VideoLevel) => Promise<void>;
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeIframeAPI(): Promise<void> {
  if (window.YT?.Player) {
    return Promise.resolve();
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }
  ytApiPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (previousReady) previousReady();
      resolve();
    };
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

export function formatTimestamp(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function speakEnglish(text: string): void {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  utterance.rate = 0.88;
  window.speechSynthesis.speak(utterance);
}

export const YouTubeStage: React.FC<YouTubeStageProps> = ({
  videoInput,
  onVideoInputChange,
  onLoadVideo,
  curatedVideos,
  loadingVideo,
  loadError,
  canPasteTranscript,
  subtitleData,
  seekRequest,
  onWordClick,
  aligningWordKey,
  highlightedEnglish,
  savedWordKeys,
  onTimeUpdate,
  inspectorPanel,
  budgetStatus,
  isPublishedToLibrary,
  publishingToLibrary,
  onPublishToLibrary,
}) => {
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const playerFrameRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const playerReadyRef = useRef(false);
  const mountedVideoIdRef = useRef<string | null>(null);
  const latestVideoIdRef = useRef<string>('');
  const currentTimeRef = useRef(0);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [cleanPlayer, setCleanPlayer] = useState(true);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopSentence, setLoopSentence] = useState(false);
  const [showEnglishText, setShowEnglishText] = useState(true);
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(false);
  const [customTranscript, setCustomTranscript] = useState('');
  const [publishLevel, setPublishLevel] = useState<VideoLevel>('Beginner');

  const videoId = subtitleData?.video.videoId ?? '';
  const hasVideo = videoId.length > 0;
  latestVideoIdRef.current = videoId;
  currentTimeRef.current = currentTime;
  const cues = subtitleData?.cues ?? [];

  useEffect(() => {
    if (canPasteTranscript) {
      setShowTranscriptDrawer(true);
    }
  }, [canPasteTranscript]);

  // Mount or recreate player when cleanPlayer mode or video availability changes
  useEffect(() => {
    if (!hasVideo) {
      playerReadyRef.current = false;
      mountedVideoIdRef.current = null;
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
      }
      if (playerContainerRef.current) {
        playerContainerRef.current.innerHTML = '';
      }
      return;
    }

    let active = true;
    void loadYouTubeIframeAPI().then(() => {
      if (!active || !playerContainerRef.current || !window.YT?.Player || !latestVideoIdRef.current) return;

      if (playerRef.current) {
        playerReadyRef.current = false;
        playerRef.current.destroy();
        playerRef.current = null;
      }

      // Ensure fresh mount target element inside playerContainerRef
      playerContainerRef.current.innerHTML = '';
      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      playerContainerRef.current.appendChild(mountEl);

      const startAt = Math.floor(currentTimeRef.current);
      mountedVideoIdRef.current = latestVideoIdRef.current;
      playerReadyRef.current = false;

      playerRef.current = new window.YT.Player(mountEl, {
        videoId: latestVideoIdRef.current,
        playerVars: {
          controls: cleanPlayer ? 0 : 1,
          rel: 0,
          modestbranding: 1,
          iv_load_policy: 3,
          cc_load_policy: 0,
          playsinline: 1,
          start: startAt > 0 ? startAt : 0,
        },
        events: {
          onReady: (e) => {
            playerReadyRef.current = true;
            e.target.setPlaybackRate(playbackRate);
            const dur = e.target.getDuration();
            if (typeof dur === 'number' && dur > 0) setDuration(dur);
            if (latestVideoIdRef.current && mountedVideoIdRef.current !== latestVideoIdRef.current) {
              mountedVideoIdRef.current = latestVideoIdRef.current;
              e.target.cueVideoById(latestVideoIdRef.current, 0);
            }
          },
          onStateChange: (e) => {
            const playingState = window.YT?.PlayerState?.PLAYING ?? 1;
            setIsPlaying(e.data === playingState);
            const dur = e.target.getDuration();
            if (typeof dur === 'number' && dur > 0) setDuration(dur);
          },
        },
      });
    });

    return () => {
      active = false;
      playerReadyRef.current = false;
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
      }
    };
  }, [cleanPlayer, hasVideo]);

  // Switch video inside existing player when videoId changes
  useEffect(() => {
    if (!videoId || !playerRef.current || mountedVideoIdRef.current === videoId) return;
    mountedVideoIdRef.current = videoId;
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    if (playerReadyRef.current) {
      playerRef.current.cueVideoById(videoId, 0);
    }
  }, [videoId]);

  // Poll current time & duration cleanly
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (!playerRef.current || typeof playerRef.current.getCurrentTime !== 'function') return;
      const t = playerRef.current.getCurrentTime();
      if (typeof t === 'number' && !Number.isNaN(t)) {
        setCurrentTime(t);
        onTimeUpdate?.(t);
      }
      if (typeof playerRef.current.getDuration === 'function') {
        const d = playerRef.current.getDuration();
        if (typeof d === 'number' && d > 0 && d !== duration) {
          setDuration(d);
        }
      }
    }, isPlaying ? 160 : 500);

    return () => window.clearInterval(interval);
  }, [isPlaying, onTimeUpdate, duration]);

  const activeCue = useMemo(() => {
    if (cues.length === 0) return null;
    const exact = cues.find((c) => currentTime >= c.startSec && currentTime <= c.endSec);
    if (exact) return exact;
    if (currentTime < cues[0].startSec) return cues[0];
    let latest = cues[0];
    for (const c of cues) {
      if (c.startSec <= currentTime) latest = c;
    }
    return latest;
  }, [cues, currentTime]);

  // Sentence loop handler
  useEffect(() => {
    if (!loopSentence || !isPlaying || !activeCue || !playerRef.current) return;
    if (currentTime >= activeCue.endSec - 0.1) {
      playerRef.current.seekTo(activeCue.startSec, true);
    }
  }, [loopSentence, isPlaying, currentTime, activeCue]);

  // Handle external seek requests
  useEffect(() => {
    if (!seekRequest || !playerRef.current || !playerReadyRef.current) return;
    if (seekRequest.videoId === videoId) {
      playerRef.current.seekTo(seekRequest.sec, true);
      playerRef.current.playVideo();
      setCurrentTime(seekRequest.sec);
    }
  }, [seekRequest, videoId]);

  const handleSeek = (sec: number) => {
    if (!playerRef.current || !playerReadyRef.current) return;
    playerRef.current.seekTo(sec, true);
    playerRef.current.playVideo();
    setCurrentTime(sec);
  };

  const handleTogglePlay = () => {
    if (!playerRef.current || !playerReadyRef.current) return;
    if (isPlaying) {
      playerRef.current.pauseVideo();
    } else {
      playerRef.current.playVideo();
    }
  };

  const handleCycleSpeed = () => {
    const speeds = [0.75, 1, 1.25];
    const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(next);
    if (playerReadyRef.current) {
      playerRef.current?.setPlaybackRate(next);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoInput.trim()) return;
    void onLoadVideo(videoInput.trim());
  };

  const handleCustomTranscriptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTranscript.trim()) return;
    void onLoadVideo(videoInput.trim() || videoId, customTranscript.trim());
    setShowTranscriptDrawer(false);
  };

  const renderClickableTurkishTokens = (cue: SubtitleCue, variant: 'stage' | 'list') => {
    const tokens = cue.turkish.split(/\s+/).filter(Boolean);
    return (
      <div lang="tr" className="flex flex-wrap items-baseline gap-x-1 gap-y-1">
        {tokens.map((token, idx) => {
          const cleanToken = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
          const wordKey = `${cue.id}:${idx}:${cleanToken.toLowerCase()}`;
          const isAligning = aligningWordKey === wordKey;
          const isSaved = savedWordKeys.has(wordKey);
          const disabled = !cleanToken;

          return (
            <button
              key={wordKey}
              type="button"
              disabled={disabled || Boolean(aligningWordKey)}
              onClick={(e) => {
                e.stopPropagation();
                if (!cleanToken || !subtitleData) return;
                if (isPlaying) {
                  playerRef.current?.pauseVideo();
                }
                void onWordClick({
                  clickedWord: cleanToken,
                  wordIndex: idx,
                  cue,
                  video: subtitleData.video,
                });
              }}
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                variant === 'stage' ? 'text-base sm:text-lg font-medium' : 'text-sm font-medium'
              } ${
                disabled
                  ? 'cursor-default text-slate-500'
                  : isAligning
                  ? 'bg-teal-700 text-white'
                  : isSaved
                  ? 'bg-teal-50 text-teal-800 underline decoration-teal-500/60 decoration-2 underline-offset-4 hover:bg-teal-100'
                  : 'text-slate-800 hover:bg-teal-50 hover:text-teal-900'
              }`}
              title={cleanToken ? `"${cleanToken}" kelimesinin İngilizce karşılığını göster` : undefined}
            >
              <span>{token}</span>
              {isAligning && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
              {!isAligning && isSaved && variant === 'stage' && (
                <Check className="w-3 h-3 text-teal-700 shrink-0" />
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const renderEnglishTokens = (cue: SubtitleCue, variant: 'stage' | 'list') => {
    const tokens = cue.english.split(/\s+/).filter(Boolean);
    const isHighlightedCue = highlightedEnglish?.cueId === cue.id;
    return (
      <div
        lang="en"
        className={`font-sans flex flex-wrap items-baseline gap-x-1.5 gap-y-1 ${
          variant === 'stage'
            ? 'text-xl sm:text-2xl leading-relaxed font-semibold'
            : 'text-base sm:text-lg leading-relaxed font-medium'
        }`}
      >
        {tokens.map((tok, idx) => {
          const isMatched =
            isHighlightedCue &&
            (highlightedEnglish?.wordIndex === idx ||
              (highlightedEnglish?.wordIndex === -1 &&
                highlightedEnglish.englishWord &&
                tok.includes(highlightedEnglish.englishWord)));
          return (
            <span
              key={`${cue.id}_ar_${idx}`}
              className={`rounded-md px-1 transition-colors ${
                isMatched ? 'bg-teal-700 text-white' : 'text-slate-900'
              }`}
            >
              {tok}
            </span>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Compact Single-Row Video URL + Lesson Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-2.5 sm:px-3.5 sm:py-2.5 flex flex-col xl:flex-row xl:items-center gap-2.5">
        <form onSubmit={handleFormSubmit} className="flex-1 flex flex-wrap sm:flex-nowrap items-center gap-2 min-w-0">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={videoInput}
              onChange={(e) => onVideoInputChange(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              placeholder="Paste any English YouTube URL or Video ID..."
              aria-label="English YouTube video URL or ID"
              className="w-full pl-9 pr-14 py-2 text-xs sm:text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition-colors"
            />
            {videoInput && (
              <button
                type="button"
                onClick={() => onVideoInputChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-0.5 text-xs font-medium text-slate-500 hover:text-slate-900 rounded hover:bg-slate-200/70 transition-colors"
              >
                Clear
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={!videoInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
          >
            {loadingVideo && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{loadingVideo ? 'Load Video' : 'Connect Video'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowTranscriptDrawer((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showTranscriptDrawer
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Paste SRT</span>
          </button>
        </form>

        {curatedVideos.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto shrink-0 xl:max-w-[44%] xl:pl-2 xl:border-l xl:border-slate-200">
            {curatedVideos.map((lesson, i) => {
              const isCurrent = videoId === lesson.videoId;
              return (
                <button
                  key={lesson.videoId}
                  type="button"
                  onClick={() => void onLoadVideo(lesson.videoId)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    isCurrent
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {String(i + 1).padStart(2, '0')}. {lesson.topic}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Optional SRT / Transcript Paste Drawer */}
      {showTranscriptDrawer && (
        <form
          onSubmit={handleCustomTranscriptSubmit}
          className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Import English Transcript or SRT / VTT Subtitles
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                For bilingual cues, use Türkçe | English. English-only cues can be translated automatically.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload .srt / .vtt</span>
                <input
                  type="file"
                  accept=".srt,.vtt,.txt"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void file.text().then((txt) => setCustomTranscript(txt));
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => setShowTranscriptDrawer(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap"
              >
                Close
              </button>
            </div>
          </div>
          <textarea
            rows={4}
            value={customTranscript}
            onChange={(e) => setCustomTranscript(e.target.value)}
            placeholder="Paste SRT, VTT, or Turkish | English lines here..."
            className="w-full p-3 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!customTranscript.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              <span>Sync Subtitles</span>
            </button>
          </div>
        </form>
      )}

      {/* Honest Error Notice if Caption Fetch Failed */}
      {loadError && (
        <div
          role="alert"
          className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-950"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm leading-relaxed">
              <span className="font-semibold">Caption sync notice:</span> {loadError}
            </div>
          </div>
          {videoId && (
            <button
              type="button"
              onClick={() => void onLoadVideo(videoId)}
              className="px-3 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              Retry Caption Sync
            </button>
          )}
        </div>
      )}

      {/* Main 2-Zone Stage: Left Sticky Video + Active Subtitle | Right Inspector + Transcript */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Pinned Video + Slim Title + Active Subtitle Box */}
        <div className="lg:col-span-7 lg:sticky lg:top-[72px] space-y-3">
          <div ref={playerFrameRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="w-full aspect-video max-h-[45vh] bg-slate-950 relative">
              <div ref={playerContainerRef} className="w-full h-full" />
              {!hasVideo && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 bg-slate-950 text-slate-300">
                  <p className="text-sm font-medium text-white">
                    Paste any English YouTube URL above to begin
                  </p>
                  <p className="text-xs text-slate-400 mt-1 max-w-md">
                    Once subtitles load, use Beginner or Intermediate + Share to Library to build your lesson collection.
                  </p>
                </div>
              )}
            </div>

            {/* Custom Scrubber Bar (lives cleanly below video, never blocks frames) */}
            {duration > 0 && (
              <div className="px-3.5 pt-2 pb-0.5 bg-white flex items-center gap-2.5">
                <input
                  type="range"
                  min={0}
                  max={Math.ceil(duration)}
                  step={0.5}
                  value={Math.min(currentTime, duration)}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  aria-label="Seek video timeline"
                  className="w-full h-1.5 accent-teal-700 cursor-pointer"
                />
              </div>
            )}

            {/* Compact Video Title + Share to Library Row & Transport Bar */}
            <div className="px-3.5 py-2 border-t border-slate-100 bg-white space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-1.5 flex-1">
                  <h2
                    className="text-xs sm:text-sm font-semibold text-slate-800 truncate"
                    title={subtitleData?.video.title || 'English Video'}
                  >
                    {subtitleData?.video.title || (hasVideo ? 'Loading English video...' : 'No video loaded yet')}
                  </h2>
                  <span className="text-slate-300 shrink-0" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-mono-tabular text-slate-500 shrink-0">
                    {formatTimestamp(currentTime)}
                    {duration > 0 ? `/${formatTimestamp(duration)}` : ''}
                  </span>
                </div>

                {budgetStatus?.isOwner && subtitleData && cues.length > 0 && onPublishToLibrary && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isPublishedToLibrary && (
                      <select
                        value={publishLevel}
                        onChange={(e) => setPublishLevel(e.target.value as VideoLevel)}
                        aria-label="Lesson level for shared library"
                        disabled={Boolean(publishingToLibrary)}
                        className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        <option value="Beginner">Beginner</option>
                        <option value="Intermediate">Intermediate</option>
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(isPublishedToLibrary || publishingToLibrary)}
                      onClick={() => void onPublishToLibrary(subtitleData.video, publishLevel)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                        isPublishedToLibrary
                          ? 'bg-teal-50 text-teal-800 border-teal-200 cursor-default'
                          : 'bg-teal-700 text-white border-teal-700 hover:bg-teal-800 disabled:opacity-50'
                      }`}
                      title={
                        isPublishedToLibrary
                          ? 'Published in shared library for all friends'
                          : 'Publish cached subtitles to shared library for all friends'
                      }
                    >
                      {publishingToLibrary ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isPublishedToLibrary ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" />
                      )}
                      <span>{isPublishedToLibrary ? 'In Library' : 'Share to Library'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{isPlaying ? 'Pause' : 'Play'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => activeCue && handleSeek(activeCue.startSec)}
                    disabled={!activeCue}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors disabled:opacity-40 whitespace-nowrap"
                    title="Replay current sentence"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Replay</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLoopSentence((p) => !p)}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      loopSentence
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                    title="Loop current sentence"
                  >
                    <Repeat className="w-3.5 h-3.5" />
                    <span>Loop</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCycleSpeed}
                    className="px-2 py-1 text-xs font-mono-tabular font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                    title="Cycle playback speed"
                  >
                    {playbackRate}x
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (!playerRef.current || !playerReadyRef.current) return;
                      if (isMuted) {
                        playerRef.current.unMute();
                        setIsMuted(false);
                      } else {
                        playerRef.current.mute();
                        setIsMuted(true);
                      }
                    }}
                    className="p-1.5 text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                    title={isMuted ? 'Unmute' : 'Mute'}
                    aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                  >
                    {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowEnglishText((p) => !p)}
                    className="px-2 py-1 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    {showEnglishText ? 'Hide EN' : 'Show EN'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setCleanPlayer((p) => !p)}
                    className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      !cleanPlayer
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                    title="Toggle native YouTube player controls"
                  >
                    {cleanPlayer ? 'YT UI' : 'Clean'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const el = playerFrameRef.current;
                      if (!el) return;
                      if (document.fullscreenElement) {
                        void document.exitFullscreen();
                      } else if (el.requestFullscreen) {
                        void el.requestFullscreen();
                      }
                    }}
                    className="p-1.5 text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                    title="Fullscreen"
                    aria-label="Toggle fullscreen"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Live Interactive Bilingual Subtitle Box — Directly Underneath Video */}
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-3 pb-2 mb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
                <span className="font-semibold text-slate-700 whitespace-nowrap">
                  Active Subtitle
                </span>
                <span aria-hidden="true">·</span>
                <span className="truncate">
                  İngilizce karşılığını görmek için Türkçe bir kelimeye tıklayın.
                </span>
              </div>
              {activeCue && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => speakEnglish(activeCue.english)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 px-2 py-0.5 rounded hover:bg-teal-50 transition-colors"
                    title="Listen to English pronunciation"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Speak</span>
                  </button>
                  <span className="text-xs font-mono-tabular text-slate-500">
                    {formatTimestamp(activeCue.startSec)}
                  </span>
                </div>
              )}
            </div>

            {loadingVideo && cues.length === 0 ? (
              <div className="py-4 flex items-center justify-center gap-2.5 text-sm text-slate-600">
                <Loader2 className="w-4 h-4 text-teal-700 animate-spin" />
                <span>Syncing Turkish &amp; English subtitles...</span>
              </div>
            ) : activeCue ? (
              <div className="space-y-2.5">
                {renderClickableTurkishTokens(activeCue, 'stage')}
                {showEnglishText && (
                  <div className="pt-2 border-t border-slate-100">{renderEnglishTokens(activeCue, 'stage')}</div>
                )}
              </div>
            ) : (
              <div className="py-3 text-xs sm:text-sm text-slate-500 text-center">
                Connect an English YouTube video above to display clickable subtitles.
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Live Word Capture Inspector + Synchronized Transcript */}
        <div className="lg:col-span-5 space-y-4">
          {inspectorPanel}

          {/* Synchronized Transcript Card — Next to Pinned Video */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">Synchronized Transcript</h3>
                <p className="text-xs text-slate-500 truncate">
                  {budgetStatus?.isOwner
                    ? `Studio budget: $${budgetStatus.estimatedSpendUsd.toFixed(2)}/$${budgetStatus.monthlyBudgetUsd.toFixed(2)} · Click any word to save`
                    : budgetStatus?.signedIn
                    ? budgetStatus.tier === 'premium'
                      ? `Premium: ${budgetStatus.userWordCallsUsed}/${budgetStatus.userWordCallsLimit} words/mo · ${budgetStatus.userUncaptionedCallsUsed}/${budgetStatus.userUncaptionedCallsLimit} uncaptioned/mo · Captioned unlimited`
                      : `Free: ${budgetStatus.userWordCallsUsed}/${budgetStatus.userWordCallsLimit} words/wk · ${budgetStatus.userSubtitleCallsUsed}/${budgetStatus.userSubtitleCallsLimit} AI video/wk (≤${budgetStatus.maxUncaptionedMinutes}m uncaptioned)`
                    : 'Click any timestamp to jump, or click any Turkish word to save'}
                </p>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500 whitespace-nowrap shrink-0">
                {cues.length} lines
              </span>
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
              {cues.length === 0 && !loadingVideo ? (
                <div className="p-5 text-xs text-slate-500 text-center">
                  No transcript lines loaded yet.
                </div>
              ) : loadingVideo && cues.length === 0 ? (
                <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                  <span>Loading transcript lines...</span>
                </div>
              ) : (
                cues.map((cue) => {
                  const isCurrent = activeCue?.id === cue.id;
                  return (
                    <div
                      key={cue.id}
                      className={`px-4 py-3 transition-colors flex items-start gap-2.5 ${
                        isCurrent ? 'bg-teal-50/50' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSeek(cue.startSec)}
                        className={`font-mono-tabular text-[11px] font-medium px-2 py-1 rounded-md shrink-0 mt-0.5 transition-colors ${
                          isCurrent
                            ? 'bg-teal-700 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                        title={`Jump to ${formatTimestamp(cue.startSec)}`}
                      >
                        {formatTimestamp(cue.startSec)}
                      </button>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div>{renderClickableTurkishTokens(cue, 'list')}</div>
                        {showEnglishText && renderEnglishTokens(cue, 'list')}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

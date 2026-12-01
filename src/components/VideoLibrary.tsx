import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { AlertCircle, Play, Share2, Trash2, Youtube } from 'lucide-react';
import { normalizeVideoLevel } from '../lib/vocabStore';
import type {
  AllowedEmailEntry,
  BudgetStatus,
  CuratedVideo,
  InvitePassEntry,
  VideoHistoryItem,
  VideoLevel,
  VideoMeta,
} from '../types';
import { OwnerAccessPanel } from './OwnerAccessPanel';
import { formatTimestamp } from './YouTubeStage';

interface VideoLibraryProps {
  ownerUser?: User | null;
  allowedEmails?: AllowedEmailEntry[];
  invitePasses?: InvitePassEntry[];
  history: VideoHistoryItem[];
  cachedVideos?: VideoMeta[];
  curatedVideos: CuratedVideo[];
  activeVideoId: string;
  budgetStatus: BudgetStatus | null;
  librarySyncError?: string | null;
  onSignIn?: () => void;
  onSelectVideo: (videoId: string, startSec?: number) => void;
  onQuickPublishVideo?: (video: VideoMeta, level: VideoLevel) => Promise<void>;
  onUpdateCuratedVideoLevel?: (videoId: string, level: VideoLevel) => void;
  onRemoveCuratedVideo?: (videoId: string) => void;
}

export const VideoLibrary: React.FC<VideoLibraryProps> = ({
  ownerUser = null,
  allowedEmails = [],
  invitePasses = [],
  history,
  cachedVideos = [],
  curatedVideos,
  activeVideoId,
  budgetStatus,
  librarySyncError,
  onSignIn,
  onSelectVideo,
  onQuickPublishVideo,
  onUpdateCuratedVideoLevel,
  onRemoveCuratedVideo,
}) => {
  const [quickLevels, setQuickLevels] = useState<Record<string, VideoLevel>>({});
  const [publishingId, setPublishingId] = useState<string | null>(null);

  const curatedIds = new Set(curatedVideos.map((v) => v.videoId));

  // Merge Firestore study history with local browser subtitle cache so any recently loaded videos remain visible
  const recentAndCached = React.useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{
      videoId: string;
      title: string;
      author: string;
      thumbnailUrl: string;
      lastTimestampSec: number;
    }> = [];

    for (const h of history) {
      if (seen.has(h.videoId)) continue;
      seen.add(h.videoId);
      items.push({
        videoId: h.videoId,
        title: h.title,
        author: h.author,
        thumbnailUrl: h.thumbnailUrl,
        lastTimestampSec: h.lastTimestampSec,
      });
    }

    for (const c of cachedVideos) {
      if (seen.has(c.videoId)) continue;
      seen.add(c.videoId);
      items.push({
        videoId: c.videoId,
        title: c.title,
        author: c.author,
        thumbnailUrl: c.thumbnailUrl,
        lastTimestampSec: 0,
      });
    }

    return items;
  }, [history, cachedVideos]);

  const beginnerVideos = curatedVideos.filter(
    (video) => normalizeVideoLevel(video.level) === 'Beginner'
  );
  const intermediateVideos = curatedVideos.filter(
    (video) => normalizeVideoLevel(video.level) === 'Intermediate'
  );

  const renderVideoCard = (video: CuratedVideo) => {
    const isActive = activeVideoId === video.videoId;
    const thumb = video.thumbnailUrl || `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`;
    const normalizedLevel = normalizeVideoLevel(video.level);

    return (
      <article
        key={video.videoId}
        className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
      >
        <div className="aspect-video bg-slate-900 relative overflow-hidden">
          <img
            src={thumb}
            alt={video.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="p-5 flex-1 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs text-slate-500">
              {video.level} · {video.topic} · {video.durationLabel}
            </div>
            <h3 className="text-base font-semibold text-slate-900 leading-snug">{video.title}</h3>
            {video.turkishTitle && video.turkishTitle !== video.title && (
              <p className="font-sans text-sm text-slate-600">{video.turkishTitle}</p>
            )}
            <div className="text-xs text-slate-500">{video.channel}</div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectVideo(video.videoId, 0)}
                className={`flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg transition-colors ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'bg-teal-700 text-white hover:bg-teal-800'
                }`}
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isActive ? 'Currently Loaded' : 'Load in Studio'}</span>
              </button>
              {budgetStatus?.isOwner && !video.isBuiltIn && onRemoveCuratedVideo && (
                <button
                  type="button"
                  onClick={() => onRemoveCuratedVideo(video.videoId)}
                  title="Remove from shared library"
                  aria-label={`Remove ${video.title} from shared library`}
                  className="p-2.5 text-slate-500 hover:text-rose-700 border border-slate-200 hover:border-rose-200 hover:bg-rose-50 rounded-lg transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            {budgetStatus?.isOwner && !video.isBuiltIn && onUpdateCuratedVideoLevel && (
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                <span className="text-slate-500">Section</span>
                <select
                  value={normalizedLevel}
                  onChange={(e) =>
                    onUpdateCuratedVideoLevel(video.videoId, e.target.value as VideoLevel)
                  }
                  aria-label={`Change level for ${video.title}`}
                  className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="Beginner">Beginner</option>
                  <option value="Intermediate">Intermediate</option>
                </select>
              </div>
            )}
          </div>
        </div>
      </article>
    );
  };

  const renderLevelSection = (
    title: string,
    subtitle: string,
    videos: CuratedVideo[],
    emptyLabel: string
  ) => (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-3 border-b border-slate-200 pb-2.5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        <span className="text-xs font-mono-tabular text-slate-500 shrink-0">
          {videos.length} {videos.length === 1 ? 'lesson' : 'lessons'}
        </span>
      </div>
      {videos.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-xl p-6 text-sm text-slate-500">
          {emptyLabel}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">{videos.map(renderVideoCard)}</div>
      )}
    </section>
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 text-balance">
            English Video Library
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Browse Beginner and Intermediate English lessons at $0 AI cost, or resume any video from your recent study history.
          </p>
        </div>

        {budgetStatus && (
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600 max-w-md">
            {budgetStatus.isOwner ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-4 font-semibold text-slate-900">
                  <span>Studio Budget ({budgetStatus.monthKey})</span>
                  <span className="font-mono-tabular">
                    ${budgetStatus.estimatedSpendUsd.toFixed(2)} / ${budgetStatus.monthlyBudgetUsd.toFixed(2)}
                  </span>
                </div>
                <p className="text-slate-500 leading-relaxed">
                  Open any video in Watch &amp; Capture, choose Beginner or Intermediate, and click &ldquo;Share to Library&rdquo; to publish it for all friends.
                </p>
              </div>
            ) : budgetStatus.signedIn ? (
              budgetStatus.tier === 'premium' ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-4 font-semibold text-slate-900">
                    <span className="text-teal-800">Premium Plan</span>
                    <span className="font-mono-tabular">
                      Words: {budgetStatus.userWordCallsUsed}/{budgetStatus.userWordCallsLimit} mo
                    </span>
                  </div>
                  <p className="text-slate-500 leading-relaxed">
                    Captioned &amp; library videos are unlimited. Uncaptioned AI transcription:{' '}
                    <span className="font-mono-tabular text-slate-700 font-medium">
                      {budgetStatus.userUncaptionedCallsUsed}/{budgetStatus.userUncaptionedCallsLimit}
                    </span>{' '}
                    this month (≤{budgetStatus.maxUncaptionedMinutes}m per video).
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-4 font-semibold text-slate-900">
                    <span>Free Plan</span>
                    <span className="font-mono-tabular">
                      Words: {budgetStatus.userWordCallsUsed}/{budgetStatus.userWordCallsLimit} wk · Video:{' '}
                      {budgetStatus.userSubtitleCallsUsed}/{budgetStatus.userSubtitleCallsLimit} wk
                    </span>
                  </div>
                  <p className="text-slate-500 leading-relaxed">
                    Includes 1 custom AI video/week (≤{budgetStatus.maxUncaptionedMinutes}m uncaptioned) &amp; 10 new AI words/week. Library, cached &amp; .srt/.vtt videos are unlimited ($0).
                  </p>
                </div>
              )
            ) : (
              <div className="space-y-1">
                <div className="font-semibold text-slate-900">Sign In Required for Shared Library</div>
                <p className="text-slate-500 leading-relaxed">
                  Sign in with your approved account to view saved library lessons and sync progress.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {ownerUser && budgetStatus?.isOwner && (
        <OwnerAccessPanel
          ownerUser={ownerUser}
          allowedEmails={allowedEmails}
          invitePasses={invitePasses}
        />
      )}

      {budgetStatus && !budgetStatus.signedIn && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-teal-950">
            <span className="font-semibold">Shared library videos require sign-in.</span>{' '}
            Sign in with your account to restore and view saved Beginner &amp; Intermediate lessons.
          </div>
          {onSignIn && (
            <button
              type="button"
              onClick={onSignIn}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              Sign in
            </button>
          )}
        </div>
      )}

      {librarySyncError && (
        <div
          role="alert"
          className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-amber-950"
        >
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>Library sync notice: {librarySyncError}</span>
        </div>
      )}

      {recentAndCached.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Recently Studied &amp; Cached Videos</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {recentAndCached.map((item) => {
              const alreadyShared = curatedIds.has(item.videoId);
              const selectedLevel = quickLevels[item.videoId] ?? 'Beginner';
              return (
                <article
                  key={item.videoId}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-video bg-slate-900 relative overflow-hidden">
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-slate-800 to-teal-900 flex items-center justify-center">
                        <Youtube className="w-8 h-8 text-white/70" />
                      </div>
                    )}
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 line-clamp-2">
                        {item.title}
                      </h3>
                      <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500">
                        <span className="truncate">{item.author}</span>
                        {item.lastTimestampSec > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular">
                              {formatTimestamp(item.lastTimestampSec)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => onSelectVideo(item.videoId, item.lastTimestampSec)}
                        className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Resume Video</span>
                      </button>

                      {budgetStatus?.isOwner && !alreadyShared && onQuickPublishVideo && (
                        <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100">
                          <select
                            value={selectedLevel}
                            onChange={(e) =>
                              setQuickLevels((prev) => ({
                                ...prev,
                                [item.videoId]: e.target.value as VideoLevel,
                              }))
                            }
                            aria-label={`Choose level for ${item.title}`}
                            className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md"
                          >
                            <option value="Beginner">Beginner</option>
                            <option value="Intermediate">Intermediate</option>
                          </select>
                          <button
                            type="button"
                            disabled={publishingId === item.videoId}
                            onClick={async () => {
                              setPublishingId(item.videoId);
                              try {
                                await onQuickPublishVideo(
                                  {
                                    videoId: item.videoId,
                                    title: item.title,
                                    author: item.author,
                                    thumbnailUrl: item.thumbnailUrl,
                                  },
                                  selectedLevel
                                );
                              } finally {
                                setPublishingId(null);
                              }
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md transition-colors disabled:opacity-50"
                          >
                            <Share2 className="w-3 h-3" />
                            <span>
                              {publishingId === item.videoId ? 'Sharing...' : 'Add to Library'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {renderLevelSection(
        'Beginner',
        'Foundational stories, slow narration, and everyday English vocabulary',
        beginnerVideos,
        budgetStatus && !budgetStatus.signedIn
          ? 'Sign in with Google above to load your Beginner lessons.'
          : 'No Beginner lessons published yet.'
      )}

      {renderLevelSection(
        'Intermediate',
        'Longer storytelling, connected speech, and richer expressions',
        intermediateVideos,
        budgetStatus && !budgetStatus.signedIn
          ? 'Sign in with Google above to load your Intermediate lessons.'
          : 'No Intermediate lessons published yet.'
      )}
    </div>
  );
};

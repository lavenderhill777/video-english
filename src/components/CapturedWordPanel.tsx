import React from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  CheckCircle2,
  Play,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { VocabCard } from '../types';
import { formatTimestamp, speakEnglish } from './YouTubeStage';

interface CapturedWordPanelProps {
  activeCard: VocabCard | null;
  aligningWord: string | null;
  alignmentError: string | null;
  videoCards: VocabCard[];
  totalVaultCount: number;
  onDeleteCard: (cardId: string) => void;
  onJumpToTimestamp: (videoId: string, sec: number) => void;
  onOpenVault: () => void;
  onStartPractice: () => void;
}

export const CapturedWordPanel: React.FC<CapturedWordPanelProps> = ({
  activeCard,
  aligningWord,
  alignmentError,
  videoCards,
  totalVaultCount,
  onDeleteCard,
  onJumpToTimestamp,
  onOpenVault,
  onStartPractice,
}) => {
  return (
    <aside className="space-y-4">
      {/* Live Word Alignment & Saved Confirmation Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-slate-100">
          <h3 className="text-sm font-semibold text-slate-900">Word Capture Inspector</h3>
          {activeCard && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Saved to Vault</span>
            </span>
          )}
        </div>

        {aligningWord ? (
          <div className="py-5 text-center space-y-1.5">
            <div className="text-sm font-semibold text-slate-900">
              Matching &ldquo;{aligningWord}&rdquo; in English...
            </div>
            <p className="text-xs text-slate-500">
              Extracting vowelized script, root, transliteration, and sentence context.
            </p>
          </div>
        ) : alignmentError ? (
          <div className="py-3 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
            {alignmentError}
          </div>
        ) : activeCard ? (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-sans text-2xl sm:text-3xl font-bold text-slate-900 leading-snug">
                  {activeCard.englishDisplayWord}
                </div>
                <div className="text-sm font-medium text-slate-600 mt-0.5">
                  {activeCard.transliteration} ·{' '}
                  <span className="text-slate-900 font-semibold">{activeCard.englishMeaning}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => speakEnglish(activeCard.englishDisplayWord)}
                className="p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-teal-50 hover:text-teal-800 hover:border-teal-200 transition-colors shrink-0"
                title="Pronounce English word"
                aria-label="Pronounce English word"
              >
                <Volume2 className="w-4 h-4" />
              </button>
            </div>

            {/* Unboxed Metadata Row */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span>{activeCard.partOfSpeech}</span>
              {activeCard.root && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Root {activeCard.root}</span>
                </>
              )}
              {activeCard.baseForm && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Base <span className="font-sans text-sm text-slate-700">{activeCard.baseForm}</span>
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>Clicked &ldquo;{activeCard.clickedTurkishWord}&rdquo;</span>
            </div>

            {activeCard.grammarNote && (
              <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-100 rounded-lg p-2.5">
                {activeCard.grammarNote}
              </p>
            )}

            {/* Saved Bilingual Sentence */}
            <div className="pt-2.5 border-t border-slate-100 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Saved Context Sentence</span>
                <button
                  type="button"
                  onClick={() => onJumpToTimestamp(activeCard.videoId, activeCard.timestampSec)}
                  className="inline-flex items-center gap-1 text-xs font-mono-tabular font-medium text-teal-700 hover:text-teal-900"
                >
                  <Play className="w-3 h-3" />
                  <span>{formatTimestamp(activeCard.timestampSec)}</span>
                </button>
              </div>
              <p className="font-sans text-base text-slate-900 leading-relaxed">
                {activeCard.turkishSentence}
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                {activeCard.englishSentence}
              </p>
            </div>

            <div className="pt-1.5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onDeleteCard(activeCard.id)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-rose-700 px-2.5 py-1.5 rounded-lg hover:bg-rose-50 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Undo Save</span>
              </button>
              <button
                type="button"
                onClick={onStartPractice}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-900 px-3 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 transition-colors"
              >
                <span>Practice Saved Words</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="py-3 space-y-2">
            <div className="flex items-center gap-2 text-slate-800 font-medium text-sm">
              <BookmarkCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>Ready to capture English vocabulary</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Click any Turkish word in the Active Subtitle below the video or in the transcript to capture its English equivalent and sentence.
            </p>
          </div>
        )}
      </div>

      {/* Captured Words from Current Video */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Captured From This Video</h3>
            <p className="text-xs text-slate-500">
              <span className="font-mono-tabular">{videoCards.length}</span> words here ·{' '}
              <span className="font-mono-tabular">{totalVaultCount}</span> in full vault
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenVault}
            className="text-xs font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap"
          >
            View All
          </button>
        </div>

        {videoCards.length === 0 ? (
          <div className="p-4 text-xs text-slate-500 text-center">
            No words saved from this video yet. Click any Turkish word to save your first card.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[260px] overflow-y-auto">
            {videoCards.map((card) => (
              <div
                key={card.id}
                className="px-5 py-3.5 hover:bg-slate-50 transition-colors flex items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-sans text-lg font-semibold text-slate-900">
                      {card.englishDisplayWord}
                    </span>
                    <span className="text-xs font-medium text-slate-700 truncate">
                      {card.englishMeaning}
                    </span>
                  </div>
                  <p className="font-sans text-xs text-slate-600 truncate">
                    {card.turkishSentence}
                  </p>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span>{card.partOfSpeech}</span>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => onJumpToTimestamp(card.videoId, card.timestampSec)}
                      className="font-mono-tabular text-teal-700 hover:underline"
                    >
                      {formatTimestamp(card.timestampSec)}
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteCard(card.id)}
                  className="p-1.5 text-slate-400 hover:text-rose-700 rounded-md hover:bg-rose-50 transition-colors shrink-0"
                  title="Remove saved word"
                  aria-label={`Remove ${card.englishWord}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};

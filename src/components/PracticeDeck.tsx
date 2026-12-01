import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  Play,
  RotateCcw,
  Volume2,
  XCircle,
} from 'lucide-react';
import type { VocabCard } from '../types';
import { formatTimestamp, speakEnglish } from './YouTubeStage';

type PracticeMode = 'flashcards' | 'cloze' | 'quiz';

interface PracticeDeckProps {
  cards: VocabCard[];
  onRecordReview: (card: VocabCard, wasCorrect: boolean) => Promise<void>;
  onJumpToVideoTimestamp: (videoId: string, sec: number) => void;
  onGoToWatch: () => void;
}

function buildClozeSentence(sentence: string, targetWord: string) {
  const escaped = targetWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = targetWord && new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').exec(sentence);
  if (!match) return { before: sentence, after: '', matched: false };
  return {
    before: sentence.slice(0, match.index),
    after: sentence.slice(match.index + match[0].length),
    matched: true,
  };
}

export const PracticeDeck: React.FC<PracticeDeckProps> = ({
  cards,
  onRecordReview,
  onJumpToVideoTimestamp,
  onGoToWatch,
}) => {
  const [mode, setMode] = useState<PracticeMode>('flashcards');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [sessionStats, setSessionStats] = useState({ reviewed: 0, correct: 0 });
  const [sessionDone, setSessionDone] = useState(false);

  const deck = useMemo(() => {
    // Prioritize new & learning cards due soonest
    return [...cards].sort((a, b) => {
      if (a.masteryLevel !== b.masteryLevel) {
        const rank = { new: 0, learning: 1, mastered: 2 };
        return rank[a.masteryLevel] - rank[b.masteryLevel];
      }
      return a.nextReviewAtMs - b.nextReviewAtMs;
    });
  }, [cards]);

  useEffect(() => {
    if (currentIndex >= deck.length && deck.length > 0) {
      setCurrentIndex(0);
    }
  }, [deck.length, currentIndex]);

  const activeCard = deck[currentIndex] ?? null;

  const distractors = useMemo(() => {
    if (!activeCard) return [];
    const others = deck.filter((c) => c.id !== activeCard.id);
    const pool = others.slice(0, 6).sort((a, b) => a.englishWord.localeCompare(b.englishWord));
    const chosen = pool.slice(0, 3);
    const options = [activeCard, ...chosen];
    // Deterministic shuffle per card id + mode
    return options.sort((a, b) =>
      `${a.id}_${mode}`.localeCompare(`${b.id}_${mode}`)
    );
  }, [activeCard, deck, mode]);

  const handleRestart = () => {
    setCurrentIndex(0);
    setRevealed(false);
    setSelectedChoice(null);
    setSessionStats({ reviewed: 0, correct: 0 });
    setSessionDone(false);
  };

  const handleAdvance = async (wasCorrect: boolean) => {
    if (!activeCard) return;
    await onRecordReview(activeCard, wasCorrect);
    setSessionStats((prev) => ({
      reviewed: prev.reviewed + 1,
      correct: prev.correct + (wasCorrect ? 1 : 0),
    }));
    if (currentIndex + 1 >= deck.length) {
      setSessionDone(true);
    } else {
      setCurrentIndex((i) => i + 1);
      setRevealed(false);
      setSelectedChoice(null);
    }
  };

  if (cards.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4 max-w-2xl mx-auto">
        <h1 className="text-2xl font-semibold text-slate-900">No Vocabulary Cards to Practice Yet</h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Connect an English YouTube video and click any Turkish subtitle word to capture English words and sentences into your practice deck.
        </p>
        <button
          type="button"
          onClick={onGoToWatch}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
        >
          <span>Go to Video Studio</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  if (sessionDone) {
    const accuracy =
      sessionStats.reviewed > 0
        ? Math.round((sessionStats.correct / sessionStats.reviewed) * 100)
        : 0;
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 sm:p-10 text-center space-y-5 max-w-xl mx-auto">
        <div className="inline-flex items-center gap-2 text-emerald-700 font-semibold text-sm">
          <CheckCircle2 className="w-5 h-5" />
          <span>Review Session Complete</span>
        </div>
        <h1 className="text-3xl font-semibold text-slate-900">Great focus!</h1>
        <div className="grid grid-cols-3 gap-4 py-4 border-y border-slate-100">
          <div>
            <div className="text-2xl font-mono-tabular font-semibold text-slate-900">
              {sessionStats.reviewed}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Reviewed</div>
          </div>
          <div>
            <div className="text-2xl font-mono-tabular font-semibold text-emerald-700">
              {sessionStats.correct}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Recalled</div>
          </div>
          <div>
            <div className="text-2xl font-mono-tabular font-semibold text-teal-700">
              {accuracy}%
            </div>
            <div className="text-xs text-slate-500 mt-0.5">Accuracy</div>
          </div>
        </div>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleRestart}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Practice Again</span>
          </button>
          <button
            type="button"
            onClick={onGoToWatch}
            className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Back to Video
          </button>
        </div>
      </div>
    );
  }

  const cloze = activeCard
    ? buildClozeSentence(activeCard.englishSentence, activeCard.englishWord)
    : null;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Vocabulary Practice</h1>
          <p className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
            Card {currentIndex + 1} of {deck.length} · {sessionStats.correct} recalled this session
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {(
            [
              { id: 'flashcards', label: 'Flashcards' },
              { id: 'cloze', label: 'Sentence Cloze' },
              { id: 'quiz', label: 'Meaning Quiz' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMode(item.id);
                setRevealed(false);
                setSelectedChoice(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === item.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-teal-700 transition-transform duration-200 origin-left"
          style={{ width: `${Math.round(((currentIndex + 1) / deck.length) * 100)}%` }}
        />
      </div>

      {activeCard && mode === 'flashcards' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
            <span>
              {activeCard.partOfSpeech}
              {activeCard.root ? ` · Root ${activeCard.root}` : ''}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => speakEnglish(activeCard.englishDisplayWord)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-teal-50 hover:text-teal-800"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Listen</span>
              </button>
            </div>
          </div>

          <div className="py-6 text-center space-y-3">
            <div className="font-sans text-4xl sm:text-5xl font-bold text-slate-900 leading-normal">
              {activeCard.englishDisplayWord}
            </div>
            <p className="font-sans text-lg text-slate-600 max-w-xl mx-auto leading-relaxed">
              {activeCard.englishSentence}
            </p>
          </div>

          {!revealed ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setRevealed(true)}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
              >
                <Eye className="w-4 h-4" />
                <span>Reveal Meaning &amp; Sentence</span>
              </button>
            </div>
          ) : (
            <div className="pt-5 border-t border-slate-100 space-y-5">
              <div className="text-center space-y-1">
                <div className="text-2xl font-semibold text-slate-900">
                  {activeCard.englishMeaning}
                </div>
                <div className="text-sm text-slate-500">{activeCard.transliteration}</div>
                {activeCard.grammarNote && (
                  <p className="text-xs text-slate-600 max-w-lg mx-auto pt-1">
                    {activeCard.grammarNote}
                  </p>
                )}
              </div>

              <div className="bg-slate-50 border border-slate-100 rounded-lg p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="truncate">{activeCard.videoTitle}</span>
                  <button
                    type="button"
                    onClick={() =>
                      onJumpToVideoTimestamp(activeCard.videoId, activeCard.timestampSec)
                    }
                    className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-teal-700 hover:underline shrink-0"
                  >
                    <Play className="w-3 h-3" />
                    <span>{formatTimestamp(activeCard.timestampSec)}</span>
                  </button>
                </div>
                <p className="text-sm text-slate-800" lang="tr">{activeCard.turkishSentence}</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void handleAdvance(false)}
                  className="inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Needs Review</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleAdvance(true)}
                  className="inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Got It</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {activeCard && mode === 'cloze' && cloze && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Fill in the missing English word from the YouTube sentence</span>
            <button
              type="button"
              onClick={() => onJumpToVideoTimestamp(activeCard.videoId, activeCard.timestampSec)}
              className="inline-flex items-center gap-1 font-mono-tabular font-medium text-teal-700 hover:underline"
            >
              <Play className="w-3 h-3" />
              <span>{formatTimestamp(activeCard.timestampSec)}</span>
            </button>
          </div>

          <div className="space-y-3 py-3 text-center">
            <p className="font-sans text-2xl sm:text-3xl font-semibold text-slate-900 leading-relaxed">
              {cloze.matched ? (
                <>
                  {cloze.before}
                  <span className="inline-block mx-1.5 px-3 py-0.5 rounded-lg border border-dashed border-teal-600 bg-teal-50 text-teal-800">
                    {selectedChoice ? activeCard.englishDisplayWord : '______'}
                  </span>
                  {cloze.after}
                </>
              ) : (
                activeCard.englishSentence
              )}
            </p>
            <p className="text-sm text-slate-600">
              Turkish cue: <span lang="tr" className="font-medium text-slate-900">{activeCard.turkishSentence}</span>
            </p>
            <p className="text-xs text-teal-700 font-medium">
              Target meaning: &ldquo;{activeCard.englishMeaning}&rdquo;
            </p>
          </div>

          {distractors.length < 2 ? (
            <div className="text-center space-y-3">
              <p className="text-xs text-slate-500">
                Save at least 2 words from videos to enable multiple-choice cloze options.
              </p>
              <button
                type="button"
                onClick={() => void handleAdvance(true)}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg"
              >
                Mark Practiced
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {distractors.map((option) => {
                const isSelected = selectedChoice === option.id;
                const isCorrect = option.id === activeCard.id;
                const showResult = selectedChoice !== null;

                let btnStyle =
                  'bg-white border-slate-200 text-slate-900 hover:border-teal-600 hover:bg-teal-50/40';
                if (showResult) {
                  if (isCorrect) {
                    btnStyle = 'bg-emerald-50 border-emerald-400 text-emerald-900';
                  } else if (isSelected && !isCorrect) {
                    btnStyle = 'bg-rose-50 border-rose-300 text-rose-900';
                  } else {
                    btnStyle = 'bg-slate-50 border-slate-200 text-slate-400';
                  }
                }

                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={showResult}
                    onClick={() => {
                      setSelectedChoice(option.id);
                      speakEnglish(option.englishDisplayWord);
                    }}
                    className={`p-4 border rounded-xl text-center transition-colors ${btnStyle}`}
                  >
                    <div className="font-sans text-xl font-bold">{option.englishDisplayWord}</div>
                    <div className="text-xs text-slate-500 mt-1">{option.transliteration}</div>
                  </button>
                );
              })}
            </div>
          )}

          {selectedChoice !== null && (
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-sm font-semibold">
                {selectedChoice === activeCard.id ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Correct match!</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-rose-700">
                    <XCircle className="w-4 h-4" />
                    <span>
                      Expected: <span className="font-sans text-base">{activeCard.englishDisplayWord}</span>
                    </span>
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleAdvance(selectedChoice === activeCard.id)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
              >
                <span>Next Card</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {activeCard && mode === 'quiz' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Select the English meaning for this captured English word</span>
            <button
              type="button"
              onClick={() => speakEnglish(activeCard.englishDisplayWord)}
              className="inline-flex items-center gap-1 text-teal-700 hover:text-teal-900 font-medium"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Pronounce</span>
            </button>
          </div>

          <div className="py-4 text-center space-y-2">
            <div className="font-sans text-4xl font-bold text-slate-900">
              {activeCard.englishDisplayWord}
            </div>
            <div className="text-sm text-slate-500">{activeCard.transliteration}</div>
            <p className="font-sans text-base text-slate-700 pt-2">{activeCard.englishSentence}</p>
          </div>

          {distractors.length < 2 ? (
            <div className="text-center space-y-3">
              <p className="text-xs text-slate-500">
                Save at least 2 words to unlock 4-choice meaning quizzes.
              </p>
              <button
                type="button"
                onClick={() => void handleAdvance(true)}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg"
              >
                Continue
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {distractors.map((option) => {
                const isSelected = selectedChoice === option.id;
                const isCorrect = option.id === activeCard.id;
                const showResult = selectedChoice !== null;

                let btnStyle =
                  'bg-white border-slate-200 text-slate-900 hover:border-teal-600 hover:bg-teal-50/40';
                if (showResult) {
                  if (isCorrect) {
                    btnStyle = 'bg-emerald-50 border-emerald-400 text-emerald-900';
                  } else if (isSelected && !isCorrect) {
                    btnStyle = 'bg-rose-50 border-rose-300 text-rose-900';
                  } else {
                    btnStyle = 'bg-slate-50 border-slate-200 text-slate-400';
                  }
                }

                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={showResult}
                    onClick={() => setSelectedChoice(option.id)}
                    className={`p-4 border rounded-xl text-left transition-colors ${btnStyle}`}
                  >
                    <div className="text-sm font-semibold">{option.englishMeaning}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{option.partOfSpeech}</div>
                  </button>
                );
              })}
            </div>
          )}

          {selectedChoice !== null && (
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
              <div className="text-sm font-semibold">
                {selectedChoice === activeCard.id ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Correct!</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-rose-700">
                    <XCircle className="w-4 h-4" />
                    <span>Answer: {activeCard.englishMeaning}</span>
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleAdvance(selectedChoice === activeCard.id)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors"
              >
                <span>Next Card</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

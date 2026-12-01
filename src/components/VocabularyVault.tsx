import React, { useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Play,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { MasteryLevel, VocabCard } from '../types';
import { formatTimestamp, speakEnglish } from './YouTubeStage';

interface VocabularyVaultProps {
  cards: VocabCard[];
  onJumpToVideoTimestamp: (videoId: string, sec: number) => void;
  onDeleteCard: (cardId: string) => void;
  onUpdateCard: (
    cardId: string,
    updates: { englishMeaning: string; grammarNote: string; englishDisplayWord: string }
  ) => Promise<void>;
  onStartPractice: (filterMastery?: MasteryLevel | 'all') => void;
}

export const VocabularyVault: React.FC<VocabularyVaultProps> = ({
  cards,
  onJumpToVideoTimestamp,
  onDeleteCard,
  onUpdateCard,
  onStartPractice,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [masteryFilter, setMasteryFilter] = useState<'all' | MasteryLevel>('all');
  const [videoFilter, setVideoFilter] = useState<string>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editMeaning, setEditMeaning] = useState('');
  const [editWord, setEditWord] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const uniqueVideos = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cards) {
      if (!map.has(c.videoId)) {
        map.set(c.videoId, c.videoTitle || c.videoId);
      }
    }
    return Array.from(map.entries());
  }, [cards]);

  const counts = useMemo(() => {
    return {
      all: cards.length,
      new: cards.filter((c) => c.masteryLevel === 'new').length,
      learning: cards.filter((c) => c.masteryLevel === 'learning').length,
      mastered: cards.filter((c) => c.masteryLevel === 'mastered').length,
    };
  }, [cards]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cards.filter((c) => {
      if (masteryFilter !== 'all' && c.masteryLevel !== masteryFilter) return false;
      if (videoFilter !== 'all' && c.videoId !== videoFilter) return false;
      if (!q) return true;
      return (
        c.englishWord.toLowerCase().includes(q) ||
        c.englishDisplayWord.toLowerCase().includes(q) ||
        c.transliteration.toLowerCase().includes(q) ||
        c.englishMeaning.toLowerCase().includes(q) ||
        c.root.toLowerCase().includes(q) ||
        c.turkishSentence.toLowerCase().includes(q) ||
        c.englishSentence.toLowerCase().includes(q)
      );
    });
  }, [cards, searchQuery, masteryFilter, videoFilter]);

  const beginEdit = (card: VocabCard) => {
    setEditingId(card.id);
    setEditMeaning(card.englishMeaning);
    setEditWord(card.englishDisplayWord);
    setEditNote(card.grammarNote);
  };

  const handleSaveEdit = async (cardId: string) => {
    if (!editMeaning.trim() || !editWord.trim()) return;
    setSavingEdit(true);
    try {
      await onUpdateCard(cardId, {
        englishMeaning: editMeaning.trim(),
        englishDisplayWord: editWord.trim(),
        grammarNote: editNote.trim(),
      });
      setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const masteryText = (level: MasteryLevel) => {
    if (level === 'mastered') return 'Mastered';
    if (level === 'learning') return 'Learning';
    return 'New';
  };

  const masteryClass = (level: MasteryLevel) => {
    if (level === 'mastered') return 'text-emerald-700';
    if (level === 'learning') return 'text-amber-700';
    return 'text-teal-700';
  };

  return (
    <div className="space-y-6">
      {/* Header & Summary Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 text-balance">
            Saved Vocabulary &amp; Sentence Vault
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Every English word captured from your YouTube subtitle clicks, stored with full sentence context and timestamps.
          </p>
        </div>
        <button
          type="button"
          disabled={cards.length === 0}
          onClick={() => onStartPractice(masteryFilter)}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-4 h-4" />
          <span>Practice {filteredCards.length > 0 ? `${filteredCards.length} Cards` : 'Deck'}</span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(['all', 'new', 'learning', 'mastered'] as const).map((level) => (
            <button
              key={level}
              type="button"
              onClick={() => setMasteryFilter(level)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                masteryFilter === level
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {level === 'all' ? 'All' : level.charAt(0).toUpperCase() + level.slice(1)}{' '}
              <span className="font-mono-tabular text-slate-400 ml-1">{counts[level]}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 lg:max-w-xl">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search English, Turkish, or a sentence..."
              aria-label="Search saved vocabulary"
              className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
            />
          </div>

          {uniqueVideos.length > 1 && (
            <select
              value={videoFilter}
              onChange={(e) => setVideoFilter(e.target.value)}
              aria-label="Filter by YouTube video"
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 max-w-[220px]"
            >
              <option value="all">All Videos ({uniqueVideos.length})</option>
              {uniqueVideos.map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Vocabulary Cards List */}
      {cards.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">Your vocabulary vault is empty</h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Open Watch &amp; Capture, play an English YouTube video, and click any word in the Turkish subtitle to save its English counterpart and sentence here.
          </p>
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
          No saved vocabulary matches your current search or filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredCards.map((card) => {
            const isEditing = editingId === card.id;
            return (
              <article
                key={card.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Top Row: English Word + Controls */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {isEditing ? (
                        <input
                          type="text"
                          dir="ltr"
                          value={editWord}
                          onChange={(e) => setEditWord(e.target.value)}
                          className="font-sans text-xl font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 w-full"
                        />
                      ) : (
                        <div className="font-sans text-2xl font-bold text-slate-900 leading-snug">
                          {card.englishDisplayWord}
                        </div>
                      )}
                      <div className="mt-1 text-sm text-slate-700">
                        <span className="text-slate-500">{card.transliteration}</span>
                        {!isEditing && (
                          <>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span className="font-semibold text-slate-900">
                              {card.englishMeaning}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => speakEnglish(card.englishDisplayWord)}
                        className="p-2 text-slate-500 hover:text-teal-700 rounded-lg hover:bg-teal-50 transition-colors"
                        title="Listen"
                        aria-label={`Listen to ${card.englishWord}`}
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={() => beginEdit(card)}
                          className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
                          title="Edit card"
                          aria-label={`Edit ${card.englishWord}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteCard(card.id)}
                        className="p-2 text-slate-400 hover:text-rose-700 rounded-lg hover:bg-rose-50 transition-colors"
                        title="Delete card"
                        aria-label={`Delete ${card.englishWord}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Unboxed Metadata Line */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <span>{card.partOfSpeech}</span>
                    {card.root && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Root {card.root}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className={`font-semibold ${masteryClass(card.masteryLevel)}`}>
                      {masteryText(card.masteryLevel)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">Reviewed {card.reviewCount}×</span>
                  </div>

                  {/* Inline Edit Form or Grammar Note */}
                  {isEditing ? (
                    <div className="space-y-2.5 pt-1">
                      <input
                        type="text"
                        value={editMeaning}
                        onChange={(e) => setEditMeaning(e.target.value)}
                        placeholder="English meaning"
                        className="w-full px-3 py-1.5 text-sm text-slate-900 bg-slate-50 border border-slate-300 rounded-lg"
                      />
                      <textarea
                        rows={2}
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder="Grammar or context note"
                        className="w-full px-3 py-1.5 text-xs text-slate-800 bg-slate-50 border border-slate-300 rounded-lg"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => void handleSaveEdit(card.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    card.grammarNote && (
                      <p className="text-xs text-slate-600 leading-relaxed">{card.grammarNote}</p>
                    )
                  )}

                  {/* Saved Bilingual Sentence */}
                  <div className="pt-3 border-t border-slate-100 space-y-1.5">
                    <p className="font-sans text-base text-slate-900 leading-relaxed">
                      {card.turkishSentence}
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed">{card.englishSentence}</p>
                  </div>
                </div>

                {/* Source Video Link & Timestamp */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-500 truncate">{card.videoTitle}</span>
                  <button
                    type="button"
                    onClick={() => onJumpToVideoTimestamp(card.videoId, card.timestampSec)}
                    className="inline-flex items-center gap-1.5 font-mono-tabular font-semibold text-teal-700 hover:text-teal-900 shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{formatTimestamp(card.timestampSec)}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

export interface ParsedTranscriptCue {
  id: string;
  startSec: number;
  endSec: number;
  turkish: string;
  english: string;
}

export interface LocalParseResult {
  cues: ParsedTranscriptCue[];
  hasTimestamps: boolean;
  isFullyBilingual: boolean;
  format: 'srt' | 'vtt' | 'timestamped_lines' | 'plain_text';
}

export function parseTimestampToSeconds(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length < 2 || parts.length > 3) return null;

  const nums = parts.map((p) => Number.parseFloat(p));
  if (nums.some((n) => Number.isNaN(n) || n < 0)) return null;

  if (nums.length === 3) {
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }
  return nums[0] * 60 + nums[1];
}

function stripSubtitleMarkup(line: string): string {
  return line
    .replace(/<[^>]+>/g, ' ')
    .replace(/\{[^}]+\}/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function splitBilingualLines(lines: string[]): { turkish: string; english: string } {
  const text = lines.map(stripSubtitleMarkup).filter(Boolean);
  const inline = text.join(' ').split(/\s*\|\s*/, 2);

  if (inline.length === 2 && inline.every(Boolean)) {
    return { turkish: inline[0], english: inline[1] };
  }
  return { turkish: '', english: text.join(' ') };
}

export function parseTranscriptLocally(rawInput: string): LocalParseResult {
  const normalized = rawInput
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!normalized) {
    return { cues: [], hasTimestamps: false, isFullyBilingual: false, format: 'plain_text' };
  }

  const isVtt = /^WEBVTT\b/i.test(normalized);

  // 1. Standard SRT / WebVTT block parser (contains -->)
  if (normalized.includes('-->')) {
    const blocks = normalized.split(/\n{2,}/);
    const cues: ParsedTranscriptCue[] = [];
    const timeRangeRegex =
      /((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;

    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) continue;

      if (
        /^WEBVTT\b/i.test(lines[0]) ||
        /^NOTE\b/i.test(lines[0]) ||
        /^STYLE\b/i.test(lines[0]) ||
        /^REGION\b/i.test(lines[0])
      ) {
        continue;
      }

      const timeLineIdx = lines.findIndex((l) => timeRangeRegex.test(l));
      if (timeLineIdx === -1) continue;

      const timeMatch = lines[timeLineIdx].match(timeRangeRegex);
      if (!timeMatch) continue;

      const startSec = parseTimestampToSeconds(timeMatch[1]);
      const endSec = parseTimestampToSeconds(timeMatch[2]);
      if (startSec === null || endSec === null) continue;

      const textLines = lines.slice(timeLineIdx + 1);
      if (textLines.length === 0) continue;

      const { turkish, english } = splitBilingualLines(textLines);
      if (!turkish && !english) continue;

      cues.push({
        id: `cue_${cues.length + 1}`,
        startSec: Number(Math.max(0, startSec).toFixed(2)),
        endSec: Number(Math.max(startSec + 0.6, endSec).toFixed(2)),
        turkish,
        english,
      });
    }

    if (cues.length > 0) {
      const capped = cues.slice(0, 250);
      return {
        cues: capped,
        hasTimestamps: true,
        isFullyBilingual: capped.every((c) => c.turkish.length > 0 && c.english.length > 0),
        format: isVtt ? 'vtt' : 'srt',
      };
    }
  }

  // 2. Line-by-line timestamped transcript (e.g. "[00:15] Turkish | English" or "0:15 English")
  const rawLines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const lineTimeRegex = /^[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?\s*(.*)$/;
  const timestampedEntries: Array<{ startSec: number; content: string }> = [];

  for (const line of rawLines) {
    const match = line.match(lineTimeRegex);
    if (match) {
      const startSec = parseTimestampToSeconds(match[1]);
      if (startSec !== null) {
        if (match[2].trim()) {
          timestampedEntries.push({ startSec, content: match[2].trim() });
        } else {
          timestampedEntries.push({ startSec, content: '' });
        }
        continue;
      }
    }
    if (timestampedEntries.length > 0) {
      const last = timestampedEntries[timestampedEntries.length - 1];
      last.content = last.content ? `${last.content}\n${line}` : line;
    }
  }

  if (timestampedEntries.length > 0) {
    const cues: ParsedTranscriptCue[] = [];
    for (let i = 0; i < timestampedEntries.length; i++) {
      const entry = timestampedEntries[i];
      const next = timestampedEntries[i + 1];
      const { turkish, english } = splitBilingualLines(entry.content.split('\n'));
      if (!turkish && !english) continue;

      const endSec = next
        ? Math.max(entry.startSec + 0.8, next.startSec - 0.1)
        : entry.startSec + 4.5;

      cues.push({
        id: `cue_${cues.length + 1}`,
        startSec: Number(entry.startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
        turkish,
        english,
      });
    }

    if (cues.length > 0) {
      const capped = cues.slice(0, 250);
      return {
        cues: capped,
        hasTimestamps: true,
        isFullyBilingual: capped.every((c) => c.turkish.length > 0 && c.english.length > 0),
        format: 'timestamped_lines',
      };
    }
  }

  const plainCues = rawLines.map((line, index) => ({
    id: `cue_${index + 1}`,
    startSec: index * 5,
    endSec: index * 5 + 4.8,
    ...splitBilingualLines([line]),
  })).filter((cue) => cue.english || cue.turkish);

  const capped = plainCues.slice(0, 250);
  return {
    cues: capped,
    hasTimestamps: false,
    isFullyBilingual: capped.length > 0 && capped.every((c) => c.turkish.length > 0 && c.english.length > 0),
    format: 'plain_text',
  };
}

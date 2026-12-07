import {
  decodePretalxImportResult,
  encodePretalxImportResult,
  MAX_LISTED_LINES,
  MAX_LINE_LENGTH,
  type PretalxImportCounts
} from './pretalx-import-result';

const counts: PretalxImportCounts = {
  sessionCount: 4,
  createdCount: 2,
  updatedCount: 2,
  assignedCount: 5,
  unmatchedSpeakerCount: 1,
  skippedCount: 0,
  notInScheduleCount: 0,
  overlapCount: 2
};

describe('pretalx import result cookie', () => {
  it('round-trips counts and overlap lines', () => {
    const result = {
      counts,
      overlaps: ['Sam: Keynote ↔ Bar (Sat, Jul 4, 10:00–12:00)', 'Ali: Panel ↔ Door'],
      unmatchedSpeakers: ['alex@example.com (Keynote, Panel)']
    };
    expect(decodePretalxImportResult(encodePretalxImportResult(result))).toEqual(result);
  });

  it('keeps at most the listed number of overlaps, each cut to length', () => {
    const overlaps = Array.from({ length: 20 }, (_, i) => `${i}`.padEnd(500, 'x'));
    const decoded = decodePretalxImportResult(
      encodePretalxImportResult({ counts, overlaps, unmatchedSpeakers: [] })
    );
    expect(decoded?.overlaps.length).toBeLessThanOrEqual(MAX_LISTED_LINES);
    for (const line of decoded?.overlaps ?? []) {
      expect(Array.from(line).length).toBeLessThanOrEqual(MAX_LINE_LENGTH);
    }
  });

  it('stays small enough for a cookie, even with long non-ASCII lines', () => {
    const overlaps = Array.from({ length: 10 }, () => '🎤↔'.repeat(300));
    const value = encodePretalxImportResult({ counts, overlaps, unmatchedSpeakers: [] });
    expect(value.length).toBeLessThanOrEqual(3000);
    expect(decodePretalxImportResult(value)?.counts).toEqual(counts);
  });

  it('never cuts an emoji in half', () => {
    const overlaps = ['a' + '🎤'.repeat(300)];
    expect(() =>
      encodePretalxImportResult({ counts, overlaps, unmatchedSpeakers: [] })
    ).not.toThrow();
  });

  it('rejects missing or malformed values', () => {
    expect(decodePretalxImportResult(undefined)).toBeNull();
    expect(decodePretalxImportResult('%E0%A4%A')).toBeNull();
    expect(decodePretalxImportResult('not json')).toBeNull();
  });

  it('treats bad counts as zero and drops non-text lines', () => {
    const value = encodeURIComponent(
      JSON.stringify({ counts: { sessionCount: 'lots', skippedCount: -3 }, overlaps: [1, 'ok'] })
    );
    const decoded = decodePretalxImportResult(value);
    expect(decoded?.counts.sessionCount).toBe(0);
    expect(decoded?.counts.skippedCount).toBe(0);
    expect(decoded?.overlaps).toEqual(['ok']);
  });

  it('keeps lines from both lists when trimming to fit', () => {
    const long = Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(190, 'é'));
    const decoded = decodePretalxImportResult(
      encodePretalxImportResult({ counts, overlaps: long, unmatchedSpeakers: long })
    );
    expect(decoded?.overlaps.length).toBeGreaterThan(0);
    expect(decoded?.unmatchedSpeakers.length).toBeGreaterThan(0);
  });
});

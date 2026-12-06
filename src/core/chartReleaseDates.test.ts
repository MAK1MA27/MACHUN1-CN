import { describe, expect, it } from 'vitest';
import { catalog } from './catalog';
import { getChartReleaseDate } from './chartReleaseDates';
import releaseDates from '../data/chart-release-dates.json';
import sources from '../data/catalog-sources.json';

describe('catalog release-date snapshot', () => {
  it('covers each scoring chart with a known, date-bounded release', () => {
    expect(Object.keys(releaseDates)).toHaveLength(catalog.length);
    for (const chart of catalog) {
      const date = getChartReleaseDate(chart);
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(date! <= sources.date).toBe(true);
    }
    expect(sources.releaseDateMetadata).toMatchObject({ charts: catalog.length, dated: catalog.length, unknownDates: 0, chartDates: 3 });
  });

  it('uses announced ULT dates without changing the original song date', () => {
    expect(getChartReleaseDate({ id: '2317', difficulty: 'MAS' })).toBe('2023-01-12');
    expect(getChartReleaseDate({ id: '2317', difficulty: 'ULT' })).toBe('2026-09-25');
    expect(getChartReleaseDate({ id: '2175', difficulty: 'ULT' })).toBe('2026-10-22');
    expect(getChartReleaseDate({ id: 'not-in-catalog', difficulty: 'ULT' })).toBeNull();
  });

  it('dates all November additions to November 26 and preserves the three verified original debuts', () => {
    const ids = new Set(sources.snapshotUpdate.addedSongIds);
    const added = catalog.filter(({ id }) => ids.has(id));
    expect(added).toHaveLength(37);
    for (const chart of added) expect(getChartReleaseDate(chart)).toBe('2026-11-26');
    expect(getChartReleaseDate({ id: '2831', difficulty: 'MAS' })).toBe('2025-07-16');
    expect(getChartReleaseDate({ id: '2837', difficulty: 'EXP' })).toBe('2025-07-16');
    expect(getChartReleaseDate({ id: '1061', difficulty: 'BAS' })).toBe('2021-05-13');
  });
});

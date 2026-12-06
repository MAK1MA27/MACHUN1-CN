import { describe, expect, it } from 'vitest';
import { catalog } from './catalog';
import { getChartReleaseDate } from './chartReleaseDates';
import releaseDates from '../data/chart-release-dates.json';
import sources from '../data/catalog-sources.json';

describe('落雪国服配信日期', () => {
  it('覆盖全部已收录的谱面键和已核实的日期', () => {
    expect(Object.keys(releaseDates)).toHaveLength(catalog.length);
    const dated = catalog.flatMap(chart => getChartReleaseDate(chart) ?? []);
    expect(dated).toHaveLength(sources.releaseDateMetadata.dated);
    expect(catalog.length - dated.length).toBe(sources.releaseDateMetadata.unknownDates);
    for (const date of dated) {
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(date <= sources.date).toBe(true);
    }
  });

  it('保留旧曲和后来新增的 ULT 谱面各自的配信日期', () => {
    expect(getChartReleaseDate({ id: '6', difficulty: 'MAS' })).toBe('2022-09-08');
    expect(getChartReleaseDate({ id: '6', difficulty: 'ULT' })).toBe('2024-01-25');
    expect(getChartReleaseDate({ id: 'not-in-catalog', difficulty: 'ULT' })).toBeNull();
  });
});

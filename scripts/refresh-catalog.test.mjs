import { describe, expect, it } from 'vitest';
import { refreshCatalog } from './refresh-catalog.mjs';

const song = {
  id: 6, title: 'Song', genre: '其他游戏', bpm: 180, version: 10000, release_date: '2022-09-08',
  difficulties: [
    { difficulty: 3, level: '13', level_value: 13.1, notes: { total: 20, tap: 20 } },
    { difficulty: 4, level: '13+', level_value: 13.7, release_date: '2024-01-25' },
    { difficulty: 5, level: '0', level_value: 0 },
  ],
};
const versions = [
  { id: 0, title: 'CHUNITHM', version: 10000 },
  { id: 19, title: 'CHUNITHM X-VERSE', version: 24000 },
];
const aliases = { aliases: [{ song_id: 6, aliases: [' ＣＮ ', 'cn', ' '] }] };
const snapshot = { songs: [song], versions };

describe('国服曲库生成', () => {
  it('使用落雪谱面数据过滤未来谱面与 WORLD’S END', () => {
    const result = refreshCatalog(snapshot, aliases, '2024-01-24', 24000);
    expect(result.charts).toEqual([{
      id: '6', title: 'Song', difficulty: 'MAS', level: '13', constant: 13.1, genre: '其他游戏',
      version: 'CHUNITHM', nickname: ['CN'], bpm: 180, coverUrl: 'https://assets2.lxns.net/chunithm/jacket/6.png',
      notes: { total: 20, tap: 20, hold: 0, slide: 0, air: 0, flick: 0 },
    }]);
    expect(result.releaseDates).toEqual({ '6:MAS': '2022-09-08' });
    expect(result.metadata.coverage).toMatchObject({ expectedCharts: 1, futureCharts: 1, worldsEndCharts: 1 });
    expect(result.metadata.versionName).toBe('X-VERSE');
  });

  it('按独立配信日收录新增 ULT，遇到未知定数保留标级', () => {
    const difficulties = [...song.difficulties, { difficulty: 2, level: '10' }];
    const result = refreshCatalog({ ...snapshot, songs: [{ ...song, difficulties }] }, aliases, '2024-01-25', 24000);
    expect(result.releaseDates['6:ULT']).toBe('2024-01-25');
    expect(result.charts.find(chart => chart.difficulty === 'ULT')).toMatchObject({ constant: 13.7 });
    expect(result.charts.find(chart => chart.difficulty === 'EXP')).toMatchObject({ constant: null, level: '10' });
  });

  it('刷新后从常规曲库和配信日期移除消失或停用的歌曲', () => {
    const nextSong = { ...song, id: 7, title: 'Playable song' };
    const before = refreshCatalog({ ...snapshot, songs: [song, nextSong] }, aliases, '2024-01-25', 24000);
    expect(before.releaseDates).toHaveProperty('6:MAS', '2022-09-08');

    for (const songs of [[nextSong], [nextSong, { ...song, disabled: true }]]) {
      const result = refreshCatalog({ ...snapshot, songs }, aliases, '2024-01-25', 24000);
      expect(result.charts.map(chart => chart.id)).toEqual(['7', '7']);
      expect(result.releaseDates).toEqual({ '7:MAS': '2022-09-08', '7:ULT': '2024-01-25' });
      expect(result.metadata.coverage.disabledCharts).toBe(songs.length === 1 ? 0 : 2);
    }
  });

  it('拒绝重复谱面和未知游戏版本', () => {
    expect(() => refreshCatalog({ ...snapshot, songs: [song, song] }, aliases, '2024-01-25', 24000)).toThrow('重复谱面');
    expect(() => refreshCatalog(snapshot, aliases, '2024-01-25', 99999)).toThrow('未知落雪游戏版本');
  });
});

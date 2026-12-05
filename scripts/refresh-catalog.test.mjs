import { describe, expect, it } from 'vitest';
import { refreshCatalog, OCTOBER_SUPPLEMENTS } from './refresh-catalog.mjs';
import { enrichCatalogMetadata, SONG_VERSION_OVERRIDES } from './catalog-metadata.mjs';
const official = [...new Map(OCTOBER_SUPPLEMENTS.map(row => [row.id, {
  id: row.id, title: row.title, lev_exp: '12+', lev_mas: '15', catname: 'niconico', image: `${row.id}.jpg`,
}])).values()];
const existing = [{ id: '2317', title: 'きゅうくらりん', difficulty: 'MAS', constant: 13.7, genre: 'niconico', version: 'SUN',
  nickname: ['胃药', 'kyukurarin'], bpm: null, coverUrl: 'https://otoge-db.net/chunithm/jacket/old.jpg', notes: { total: 100, tap: 100, hold: 0, slide: 0, air: 0, flick: 0 } }];
describe('date-bound catalogue refresh', () => {
  it('uses official IDs and the photo supplement for published charts with missing constants', () => {
    const result = refreshCatalog([], [], [], official);
    expect(result.charts).toHaveLength(10);
    expect(result.charts.filter(row => row.difficulty === 'MAS').map(row => [row.id, row.constant])).toEqual([
      ['3052', 13.1], ['3054', 13], ['3055', 15.1], ['3064', 14.1], ['3062', 14.7],
    ]);
    expect(result.charts).toContainEqual(expect.objectContaining({ id: '3055', difficulty: 'EXP', constant: 12.5, level: '12+' }));
    expect(result.charts).toContainEqual(expect.objectContaining({ id: '3052', difficulty: 'EXP', constant: null, level: '12+' }));
    expect(result.details).toEqual([]);
    expect(result.charts.every(row => row.bpm === null && row.notes.total === 0)).toBe(true);
  });
  it('adds a new ULT for an existing song while preserving aliases and its debut version', () => {
    const result = refreshCatalog(existing, [], [{ id: 2317, title: 'きゅうくらりん', version: 'Sun', date_added: '20230209',
      lev_mas_i: '13.7', lev_ult_i: '15.0' }], [...official, { id: '2317', title: 'きゅうくらりん', lev_mas: '13+', lev_ult: '15', catname: 'niconico', image: 'old.jpg' }]);
    const ultima = result.charts.find(row => row.id === '2317' && row.difficulty === 'ULT');
    expect(ultima).toMatchObject({ constant: 15, version: 'SUN', nickname: ['胃药', 'kyukurarin'], notes: { total: 0 } });
    expect(result.charts.find(row => row.id === '2317' && row.difficulty === 'MAS').notes.total).toBe(100);
  });
  it('rejects mismatched official song IDs, skips future release dates and refreshes idempotently', () => {
    expect(() => refreshCatalog([], [], [], official.map(row => row.id === '3052' ? { ...row, title: 'wrong' } : row))).toThrow('编号');
    const before = refreshCatalog([], [], [], official, '2026-10-07');
    expect(before.charts).toEqual([]);
    const once = refreshCatalog([], [], [], official);
    expect(refreshCatalog(once.charts, once.details, [], official)).toEqual(once);
  });
  it('covers the five official levels and includes songs with only low or unknown constants', () => {
    const source = [
      { id: 'new', title: 'New song', version: 'Mate', date_added: '20261029', lev_adv_i: '7.0', lev_exp_i: '11.3', lev_mas_i: '14.2', lev_ult_i: '15.7' },
      { id: 'low', title: 'Low song', version: 'Mate', date_added: '20261029', lev_exp_i: '9.3', lev_mas_i: '12.5', lev_ult_i: '14.7' },
    ];
    const songs = [
      { id: 'new', title: 'New song', lev_bas: '3', lev_adv: '7', lev_exp: '11', lev_mas: '14', lev_ult: '15+', catname: 'ORIGINAL', image: 'new.jpg' },
      { id: 'low', title: 'Low song', lev_bas: '2', lev_adv: '5', lev_exp: '9', lev_mas: '12+', lev_ult: '', catname: 'ORIGINAL', image: 'low.jpg' },
      { id: 'new', title: 'Special chart', lev_mas: '14', we_kanji: '！' },
    ];
    const result = refreshCatalog([], [], source, songs);
    expect(result.charts.map(row => [row.id, row.difficulty, row.level, row.constant])).toEqual([
      ['new', 'BAS', '3', null], ['new', 'ADV', '7', 7], ['new', 'EXP', '11', 11.3], ['new', 'MAS', '14', 14.2], ['new', 'ULT', '15+', 15.7],
      ['low', 'BAS', '2', null], ['low', 'ADV', '5', null], ['low', 'EXP', '9', 9.3], ['low', 'MAS', '12+', 12.5],
    ]);
    expect(result.coverage).toMatchObject({
      expectedCharts: 9,
      chartsByDifficulty: { BAS: 2, ADV: 2, EXP: 2, MAS: 2, ULT: 1 },
      unknownConstantsByDifficulty: { BAS: 2, ADV: 1, EXP: 0, MAS: 0, ULT: 0 },
      missingOfficialKeys: [], retainedKeys: [],
    });
    expect(result.details).toEqual([]);
  });
  it('applies the audited low-level rule and exact entries without guessing level 10 or above', () => {
    const song = { id: 'audit', title: 'Audited song', lev_bas: '3', lev_adv: '9+', lev_exp: '10+', lev_mas: '11',
      catname: 'ORIGINAL', image: 'audit.jpg' };
    const supplement = { exactConstants: { charts: { 'audit:EXP': { level: '10+', constant: 10.8 } } } };
    const result = refreshCatalog([], [], [], [song], '2026-11-01', supplement);
    expect(result.charts.map(({ difficulty, constant }) => [difficulty, constant])).toEqual([
      ['BAS', 3], ['ADV', 9.5], ['EXP', 10.8], ['MAS', null],
    ]);
    expect(result.constantCounts).toEqual({ officialLevelRule: 2, mateTable: 1 });
    expect(refreshCatalog(result.charts, [], [], [song], '2026-11-01', supplement)).toEqual(result);
    const conflicting = { exactConstants: { charts: { 'audit:EXP': { level: '10+', constant: 10.4 } } } };
    expect(() => refreshCatalog([], [], [], [song], '2026-11-01', conflicting)).toThrow('核实定数与官方等级不匹配');
  });
  it('includes the confirmed early ULT from its playable date when the official song list omits it', () => {
    const song = { id: '3078', title: '星界のプレアデス', lev_mas: '13', lev_ult: '', catname: 'ORIGINAL', image: 'pleiades.jpg' };
    const upstream = [{ ...song, version: 'Mate', date_added: '20261126', lev_mas_i: '13.0' }];
    const supplement = {
      additionalPublishedCharts: { '3078:ULT': { title: song.title, level: '15+' } },
      exactConstants: { charts: { '3078:MAS': { level: '13', constant: 13 }, '3078:ULT': { level: '15+', constant: 15.6 } } },
    };
    expect(refreshCatalog([], [], upstream, [song], '2026-11-25', supplement).charts).toEqual([]);
    const released = refreshCatalog([], [], upstream, [song], '2026-11-26', supplement);
    expect(released.charts.map(({ difficulty, level, constant }) => [difficulty, level, constant])).toEqual([
      ['MAS', '13', 13], ['ULT', '15+', 15.6],
    ]);
    expect(released.coverage.additionalPublishedKeys).toEqual(['3078:ULT']);
    expect(released.constantCounts.mateTable).toBe(2);
  });
  it('bounds a known new ULT by its announced date instead of the original song or metadata update date', () => {
    const row = { id: '2175', title: 'シル・ヴ・プレジデント', version: 'NEW+', date_added: '20220414', date_updated: '20261029', lev_mas_i: '12.6', lev_ult_i: '14.5' };
    const song = { ...row, lev_mas: '12+', lev_ult: '14+', catname: 'POPS & ANIME', image: 'song.jpg' };
    expect(refreshCatalog([], [], [row], [song], '2026-10-21').charts.map(chart => chart.difficulty)).toEqual(['MAS']);
    const result = refreshCatalog([], [], [row], [song], '2026-10-22');
    expect(result.charts).toMatchObject([
      { id: '2175', difficulty: 'MAS', constant: 12.6, version: 'NEW PLUS' },
      { id: '2175', difficulty: 'ULT', constant: 14.5, version: 'NEW PLUS' },
    ]);
  });
  it('uses confirmed updated constants and preserves aliases and valid metadata when upstream fields are absent', () => {
    const previous = { ...existing[0], id: '3055', title: 'SAN値直葬', constant: 15.1, version: 'MATE', bpm: 168 };
    const source = [{ id: '3055', title: previous.title, version: 'Mate', date_added: '20261008', lev_mas_i: '15.2', lev_mas_notes: '100' }];
    const updated = refreshCatalog([previous], [], source, official).charts.find(row => row.id === '3055' && row.difficulty === 'MAS');
    expect(updated).toMatchObject({ constant: 15.2, bpm: 168, notes: previous.notes, nickname: previous.nickname });
    expect(previous.constant).toBe(15.1);
  });
  it('records official-only songs without inventing a debut version or constant', () => {
    const song = { id: 'new', title: 'Unknown version', lev_mas: '13', catname: 'ORIGINAL', image: 'new.jpg' };
    const result = refreshCatalog([], [], [], [song]);
    expect(result.charts).toMatchObject([{ id: 'new', difficulty: 'MAS', level: '13', constant: null, version: 'Unknown' }]);
    expect(result.coverage).toMatchObject({ missingUpstreamSongIds: ['new'], unknownVersionSongIds: ['new'] });
    expect(refreshCatalog(result.charts, result.details, [], [song])).toEqual(result);
  });
  it('promotes confirmed detail constants and retains historical entries without substituting the level', () => {
    const oldDetail = { id: '2317', difficulty: 'EXP', constant: 12.3 };
    const song = { id: '2317', title: 'きゅうくらりん', lev_exp: '12', lev_bas: '2', catname: 'niconico', image: 'song.jpg' };
    const result = refreshCatalog(existing, [oldDetail], [], [song]);
    expect(result.charts).toMatchObject([
      { id: '2317', difficulty: 'MAS', constant: 13.7 },
      { id: '2317', difficulty: 'BAS', level: '2', constant: null },
      { id: '2317', difficulty: 'EXP', level: '12', constant: 12.3 },
    ]);
    expect(result.coverage.retainedKeys).toEqual(['2317:MAS']);
    expect(refreshCatalog(result.charts, result.details, [], [song])).toEqual(result);
  });
  it('corrects Linked VERSE debut versions despite existing or incoming Mate metadata and keeps the correction on refresh', () => {
    const source = SONG_VERSION_OVERRIDES.map(song => ({ ...song, version: 'Mate', date_added: '20260423', lev_exp_i: '14.8', lev_mas_i: '15.5', lev_ult_i: '15.8' }));
    const songs = source.map(song => ({ ...song, lev_exp: '14+', lev_mas: '15+', lev_ult: '15+', catname: 'ORIGINAL', image: `${song.id}.jpg` }));
    const stale = source.map(song => ({ ...existing[0], id: song.id, title: song.title, version: 'MATE' }));
    const result = refreshCatalog(stale, [], source, songs);
    expect(result.charts).toHaveLength(9);
    expect(result.charts.every(chart => chart.version === 'X-VERSE-X')).toBe(true);
    expect(result.charts.every(chart => chart.nickname.join(',') === existing[0].nickname.join(','))).toBe(true);
    expect(refreshCatalog(result.charts, result.details, source, songs)).toEqual(result);
    expect(enrichCatalogMetadata(stale, source).catalog.every(chart => chart.version === 'X-VERSE-X')).toBe(true);
  });
  it('checks the title before applying a version override by official ID', () => {
    const source = [{ id: '2967', title: 'Another song', version: 'Mate', lev_mas_i: '15.5' }];
    expect(() => refreshCatalog([], [], source, [{ ...source[0], lev_mas: '15+', catname: 'ORIGINAL', image: 'new.jpg' }])).toThrow('编号与曲名不匹配');
  });
});

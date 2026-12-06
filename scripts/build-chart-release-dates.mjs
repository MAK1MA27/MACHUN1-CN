import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// date_updated includes metadata edits and is deliberately never a release date.
export const CHART_RELEASE_OVERRIDES = [
  { id: '2317', title: 'きゅうくらりん', difficulty: 'ULT', date: '2026-09-25', source: 'https://info-chunithm.sega.jp/12719/' },
  { id: '2175', title: 'シル・ヴ・プレジデント', difficulty: 'ULT', date: '2026-10-22', source: 'https://info-chunithm.sega.jp/12772/' },
  { id: '3078', title: '星界のプレアデス', difficulty: 'ULT', date: '2026-11-26', source: 'https://x.com/chunithm/status/2125774053009129565' },
];
export const SONG_RELEASE_OVERRIDES = [
  // The upstream snapshot uses the later general unlock date for these songs.
  { id: '1061', title: 'おいでよ！ 高須らいむランド', date: '2021-05-13', source: 'https://chunithm.sega.jp/news/2021-05-13/' },
  { id: '2831', title: 'χρόνος', date: '2025-07-16', source: 'https://info-chunithm.sega.jp/10025/' },
  { id: '2837', title: 'Flap&Clap', date: '2025-07-16', source: 'https://info-chunithm.sega.jp/10025/' },
  ...[
    ['3018', 'PEACE BREAKER', 'https://info-chunithm.sega.jp/13043/'],
    ['3076', 'Blur ℃ircuit', 'https://info-chunithm.sega.jp/13050/'],
    ['3077', 'EVERYTHING I CAN LAYER', 'https://info-chunithm.sega.jp/13050/'],
    ['3078', '星界のプレアデス', 'https://x.com/chunithm/status/2125774053009129565'],
    ['3080', 'The Cursed Doll', 'https://info-chunithm.sega.jp/13060/'],
    ['3081', 'oboro', 'https://info-chunithm.sega.jp/13060/'],
    ['3082', 'Glitter-Glitter', 'https://info-chunithm.sega.jp/13060/'],
    ['3083', 'Zitronectar', 'https://info-chunithm.sega.jp/13060/'],
    ['3084', 'Earthly Light', 'https://info-chunithm.sega.jp/13060/'],
  ].map(([id, title, source]) => ({ id, title, date: '2026-11-26', source })),
];
const overrides = new Map(CHART_RELEASE_OVERRIDES.map(row => [`${row.id}:${row.difficulty}`, row]));
const songOverrides = new Map(SONG_RELEASE_OVERRIDES.map(row => [row.id, row]));
export const CHART_LEVEL_FIELDS = {
  BAS: 'lev_bas', ADV: 'lev_adv', EXP: 'lev_exp', MAS: 'lev_mas', ULT: 'lev_ult',
};
const titleText = value => typeof value === 'string' ? value.normalize('NFKC').trim() : '';

export function normalizeReleaseDate(value) {
  const compact = String(value ?? '').replaceAll('-', '');
  if (!/^\d{8}$/.test(compact)) return null;
  const iso = `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6)}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

export function buildChartReleaseDates(charts, upstream, previous = {}, cutoff = '2026-11-01') {
  const cutoffDate = normalizeReleaseDate(cutoff);
  if (!Array.isArray(charts) || !Array.isArray(upstream) || !cutoffDate || !previous || typeof previous !== 'object' || Array.isArray(previous)) throw new Error('上线日期输入或截止日期无效。');
  const songs = new Map(upstream.filter(song => song?.title && !song.we_kanji && !song.we_star).map(song => [String(song.id), song]));
  const dates = {};
  const stats = { charts: charts.length, dated: 0, chartDates: 0, songDates: 0, preservedDates: 0, unknownDates: 0 };
  for (const chart of charts) {
    if (typeof chart?.id !== 'string' || !Object.hasOwn(CHART_LEVEL_FIELDS, chart.difficulty)) throw new Error('上线日期谱面格式无效。');
    const key = `${chart.id}:${chart.difficulty}`;
    if (Object.hasOwn(dates, key)) throw new Error(`上线日期谱面重复：${key}`);
    const song = songs.get(chart.id);
    const override = overrides.get(key);
    const songOverride = songOverrides.get(chart.id);
    if ([song, override, songOverride].some(entry => entry && titleText(entry.title) !== titleText(chart.title))) {
      throw new Error(`上线日期编号与曲名不匹配：${key}`);
    }
    const candidates = [
      [normalizeReleaseDate(override?.date), 'chartDates'],
      [normalizeReleaseDate(song?.[`${CHART_LEVEL_FIELDS[chart.difficulty]}_date_added`]), 'chartDates'],
      [normalizeReleaseDate(songOverride?.date), 'songDates'],
      [normalizeReleaseDate(song?.date_added), 'songDates'],
      [normalizeReleaseDate(previous[key]), 'preservedDates'],
    ];
    const [date, basis] = candidates.find(([date]) => date !== null) ?? [null, null];
    dates[key] = date && date <= cutoffDate ? date : null;
    if (dates[key]) { stats.dated++; stats[basis]++; } else stats.unknownDates++;
  }
  return { dates, stats };
}

export function releaseDateProvenance(stats, upstreamSha256) {
  return {
    ...stats,
    upstreamSha256,
    policy: '明确的谱面上线日期优先，其次采用核实的歌曲首发日和上游首发日。通常开放和 date_updated 不作为首次上线。缺失来源时保留有效旧日期，其余记为 null。',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , upstreamPath, cutoffArg] = process.argv;
  if (!upstreamPath) throw new Error('用法：node scripts/build-chart-release-dates.mjs <music-ex.json> [YYYY-MM-DD]');
  const upstreamInput = await readFile(upstreamPath);
  const charts = JSON.parse(await readFile('src/data/catalog.json', 'utf8'));
  let previous = {};
  try { previous = JSON.parse(await readFile('src/data/chart-release-dates.json', 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const provenance = JSON.parse(await readFile('src/data/catalog-sources.json', 'utf8'));
  const { dates, stats } = buildChartReleaseDates(charts, JSON.parse(upstreamInput.toString('utf8')), previous, cutoffArg ?? provenance.date);
  provenance.chartReleaseDates = { ...provenance.chartReleaseDates, ...Object.fromEntries(CHART_RELEASE_OVERRIDES.map(({ id, difficulty, date, source }) => [`${id}:${difficulty}`, { date, source }])) };
  provenance.songReleaseDates = { ...provenance.songReleaseDates, ...Object.fromEntries(SONG_RELEASE_OVERRIDES.map(({ id, date, source }) => [id, { date, source }])) };
  provenance.releaseDateMetadata = releaseDateProvenance(stats, createHash('sha256').update(upstreamInput).digest('hex'));
  await writeFile('src/data/chart-release-dates.json', JSON.stringify(dates, null, 2) + '\n');
  await writeFile('src/data/catalog-sources.json', JSON.stringify(provenance, null, 2) + '\n');
  console.log(JSON.stringify(stats));
}

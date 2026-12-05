import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { songMetadata, songVersionOverride } from './catalog-metadata.mjs';
import {
  buildChartReleaseDates, CHART_LEVEL_FIELDS, CHART_RELEASE_OVERRIDES, SONG_RELEASE_OVERRIDES, normalizeReleaseDate, releaseDateProvenance,
} from './build-chart-release-dates.mjs';

export const OCTOBER_SUPPLEMENTS = [
  { id: '3052', title: '雑魚', difficulty: 'MAS', constant: 13.1 },
  { id: '3054', title: '風呂入るプロファイル', difficulty: 'MAS', constant: 13.0 },
  { id: '3055', title: 'SAN値直葬', difficulty: 'MAS', constant: 15.1 },
  { id: '3055', title: 'SAN値直葬', difficulty: 'EXP', constant: 12.5 },
  { id: '3064', title: 'ハイボルテージガール', difficulty: 'MAS', constant: 14.1 },
  { id: '3064', title: 'ハイボルテージガール', difficulty: 'EXP', constant: 11.9 },
  { id: '3062', title: 'コンクエスト・チャレンジ', difficulty: 'MAS', constant: 14.7 },
  { id: '3062', title: 'コンクエスト・チャレンジ', difficulty: 'EXP', constant: 11.3 },
];

const zeroNotes = { total: 0, tap: 0, hold: 0, slide: 0, air: 0, flick: 0 };
const positiveNumber = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const noteCount = value => value !== '' && value !== null && value !== undefined && Number.isInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const titleText = title => title.normalize('NFKC').trim();
const chartKey = ({ id, difficulty }) => `${id}:${difficulty}`;
const sha256 = input => createHash('sha256').update(input).digest('hex');
const supplements = new Map(OCTOBER_SUPPLEMENTS.map(row => [chartKey(row), row]));
const octoberSongIds = new Set(OCTOBER_SUPPLEMENTS.map(row => row.id));
const chartReleaseDates = new Map(CHART_RELEASE_OVERRIDES.map(row => [chartKey(row), row.date]));
const songReleaseDates = new Map(SONG_RELEASE_OVERRIDES.map(row => [row.id, row.date]));

function regularSongs(songs, label) {
  const result = new Map();
  for (const song of songs) {
    if (song.we_kanji || song.we_star) continue;
    const id = String(song.id ?? '');
    if (!id || typeof song.title !== 'string' || !song.title.trim()) throw new Error(`${label}缺少歌曲编号或曲名`);
    if (result.has(id)) throw new Error(`${label}常规歌曲编号重复：${id}`);
    result.set(id, song);
  }
  return result;
}

function chartNotes(song, prefix, previous) {
  if (!positiveNumber(song[`${prefix}_notes`])) return previous ?? { ...zeroNotes };
  return Object.fromEntries(Object.keys(zeroNotes).map(kind => {
    const field = kind === 'total' ? `${prefix}_notes` : `${prefix}_notes_${kind}`;
    return [kind, noteCount(song[field]) ?? previous?.[kind] ?? 0];
  }));
}

function lowLevelConstant(level) {
  if (/^[1-9]$/.test(level)) return Number(level);
  if (/^[7-9]\+$/.test(level)) return Number(level[0]) + 0.5;
  return null;
}

function checkedExactConstant(entry, level, key) {
  if (!entry) return null;
  const { constant } = entry;
  const tenths = Math.round(constant * 10);
  const levelStart = Number.parseInt(level, 10) * 10 + (level.endsWith('+') ? 5 : 0);
  if (entry.level !== level || !Number.isFinite(constant) || constant < 10 || constant !== tenths / 10
    || tenths < levelStart || tenths >= levelStart + 5) throw new Error(`核实定数与官方等级不匹配：${key}`);
  return constant;
}

export function refreshCatalog(existing, details, upstream, official, cutoff = '2026-11-01', constantSupplement) {
  if (![existing, details, upstream, official].every(Array.isArray) || !cutoff || normalizeReleaseDate(cutoff) !== cutoff) throw new Error('曲库输入或截止日期无效');
  const songs = regularSongs(official, '官方曲库');
  const source = regularSongs(upstream, 'OTOGE DB');
  for (const row of OCTOBER_SUPPLEMENTS) {
    if (songs.has(row.id) && titleText(songs.get(row.id).title) !== row.title) throw new Error(`官方编号与补充曲名不匹配：${row.id}`);
  }

  const originals = new Map(existing.map(chart => [chartKey(chart), chart]));
  const bySong = new Map(existing.map(chart => [chart.id, chart]));
  const aliasesBySong = new Map();
  for (const chart of existing) aliasesBySong.set(chart.id, [...new Set([...(aliasesBySong.get(chart.id) ?? []), ...chart.nickname])]);
  const output = new Map(originals);
  const legacyDetails = new Map(details.map(chart => [chartKey(chart), chart]));
  const expectedKeys = new Set();
  const additionalPublishedKeys = [];
  const missingUpstreamSongIds = [];
  const unknownVersionSongIds = [];
  const constantCounts = { officialLevelRule: 0, mateTable: 0 };

  for (const [id, canonical] of songs) {
    const upstreamSong = source.get(id);
    const raw = upstreamSong ?? (octoberSongIds.has(id) ? { ...canonical, version: 'Mate', date_added: '20261008' } : canonical);
    const date = songReleaseDates.get(id) ?? normalizeReleaseDate(raw.date_added);
    if (date && date > cutoff) continue;
    const previousSong = bySong.get(id);
    for (const known of [upstreamSong, previousSong]) {
      if (known && titleText(known.title) !== titleText(canonical.title)) throw new Error(`歌曲编号与曲名不匹配：${id}`);
    }
    const metadata = songMetadata(raw);
    const version = songVersionOverride(raw) ?? (previousSong?.version && previousSong.version !== 'Unknown' ? previousSong.version : metadata.version);
    const genre = metadata.genre === 'Unknown' ? canonical.catname || previousSong?.genre || metadata.genre : metadata.genre;
    const coverUrl = canonical.image ? `https://otoge-db.net/chunithm/jacket/${encodeURIComponent(canonical.image)}` : previousSong?.coverUrl;
    const bpms = (String(raw.bpm ?? '').match(/\d+(?:\.\d+)?/g)?.map(Number) ?? []).filter(value => value > 0);
    let published = false;
    for (const [difficulty, prefix] of Object.entries(CHART_LEVEL_FIELDS)) {
      const key = `${id}:${difficulty}`;
      const released = constantSupplement?.additionalPublishedCharts?.[key];
      const listedLevel = String(canonical[prefix] ?? '').trim();
      const level = listedLevel || released?.level;
      if (!level) continue;
      if (!/^[1-9]\d?\+?$/.test(level)) throw new Error(`官方谱面等级无效：${id}:${difficulty}`);
      if (released && (titleText(released.title) !== titleText(canonical.title) || released.level !== level)) {
        throw new Error(`已发布谱面补充与官方曲目不匹配：${key}`);
      }
      const chartDate = chartReleaseDates.get(key) ?? normalizeReleaseDate(raw[`${prefix}_date_added`]);
      if (chartDate && chartDate > cutoff) continue;
      if (!coverUrl) throw new Error(`歌曲缺少曲绘：${id}`);
      expectedKeys.add(key);
      if (!listedLevel) additionalPublishedKeys.push(key);
      published = true;
      const previous = originals.get(key);
      const upstreamConstant = positiveNumber(raw[`${prefix}_i`]) ?? supplements.get(key)?.constant ?? null;
      const tableConstant = checkedExactConstant(constantSupplement?.exactConstants.charts[key], level, key);
      const levelConstant = constantSupplement ? lowLevelConstant(level) : null;
      const constant = upstreamConstant ?? previous?.constant ?? legacyDetails.get(key)?.constant ?? tableConstant ?? levelConstant;
      if (tableConstant !== null) {
        if (constant !== tableConstant) throw new Error(`核实定数与已有来源冲突：${key}`);
        constantCounts.mateTable++;
      } else if (upstreamConstant === null && constant !== null && constant === levelConstant) {
        constantCounts.officialLevelRule++;
      }
      output.set(key, {
        ...previous,
        id, title: previousSong?.title ?? canonical.title, difficulty, constant, level,
        genre, version, nickname: aliasesBySong.get(id) ?? [], coverUrl,
        bpm: bpms.length ? Math.max(...bpms) : previous?.bpm ?? previousSong?.bpm ?? null,
        notes: chartNotes(raw, prefix, previous?.notes),
      });
    }
    if (published) {
      if (!upstreamSong) missingUpstreamSongIds.push(id);
      if (version === 'Unknown') unknownVersionSongIds.push(id);
    }
  }

  // Preserve prior detail entries as historical charts if the official list dropped them.
  for (const [key, chart] of legacyDetails) {
    if (output.has(key)) continue;
    const song = bySong.get(chart.id);
    if (!song) throw new Error(`详情谱面缺少原曲资料：${key}`);
    const { level: _songLevel, ...metadata } = song;
    output.set(key, { ...metadata, ...chart, notes: { ...zeroNotes } });
  }
  const charts = [...output.values()];
  const chartsByDifficulty = Object.fromEntries(Object.keys(CHART_LEVEL_FIELDS).map(difficulty => [difficulty, 0]));
  const unknownConstantsByDifficulty = { ...chartsByDifficulty };
  for (const chart of charts) {
    chartsByDifficulty[chart.difficulty]++;
    if (chart.constant === null) unknownConstantsByDifficulty[chart.difficulty]++;
  }
  return {
    charts,
    details: [],
    constantCounts,
    coverage: {
      expectedCharts: expectedKeys.size,
      chartsByDifficulty,
      unknownConstantsByDifficulty,
      missingOfficialKeys: [...expectedKeys].filter(key => !output.has(key)).sort(),
      additionalPublishedKeys: additionalPublishedKeys.sort(),
      retainedKeys: [...output.keys()].filter(key => !expectedKeys.has(key)).sort(),
      missingUpstreamSongIds: missingUpstreamSongIds.sort(),
      unknownVersionSongIds: unknownVersionSongIds.sort(),
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , upstreamPath, officialPath, cutoffArg] = process.argv;
  if (!upstreamPath || !officialPath) throw new Error('用法：node scripts/refresh-catalog.mjs <music-ex.json> <official-music.json> [YYYY-MM-DD]');
  const load = async path => JSON.parse(await readFile(path, 'utf8'));
  const [existing, details, previousDates, provenance, constantSupplement, upstreamInput, officialInput] = await Promise.all([
    load('src/data/catalog.json'), load('src/data/song-chart-details.json'), load('src/data/chart-release-dates.json'),
    load('src/data/catalog-sources.json'), load('src/data/catalog-constant-supplements.json'), readFile(upstreamPath), readFile(officialPath),
  ]);
  const cutoff = cutoffArg ?? provenance.date;
  if (normalizeReleaseDate(cutoff) !== cutoff) throw new Error('截止日期无效');
  const upstreamSha256 = sha256(upstreamInput);
  const officialSnapshotSha256 = sha256(officialInput);
  if (provenance.date === cutoff && (provenance.upstreamSha256 !== upstreamSha256
    || provenance.officialSnapshotSha256 !== officialSnapshotSha256)) throw new Error('输入文件与所选日期的已记录快照哈希不符');
  const upstream = JSON.parse(upstreamInput);
  const useSupplement = constantSupplement.catalogDate === cutoff && constantSupplement.officialSnapshotSha256 === officialSnapshotSha256;
  const result = refreshCatalog(existing, details, upstream, JSON.parse(officialInput), cutoff, useSupplement ? constantSupplement : undefined);
  if (useSupplement && result.constantCounts.mateTable !== Object.keys(constantSupplement.exactConstants.charts).length) {
    throw new Error('核实定数与曲库谱面不完全匹配');
  }
  const { dates, stats } = buildChartReleaseDates(result.charts, upstream, previousDates, cutoff);
  if (provenance.upstreamSha256 !== upstreamSha256) {
    delete provenance.upstreamSnapshot;
    delete provenance.upstreamCommit;
    delete provenance.upstreamCommittedAt;
  }
  if (provenance.officialSnapshotSha256 !== officialSnapshotSha256) delete provenance.officialSnapshot;
  Object.assign(provenance, { date: cutoff, upstreamSha256, officialSnapshotSha256, coverage: result.coverage });
  if (useSupplement) {
    provenance.constantAudit = { supplement: 'catalog-constant-supplements.json', verifiedOn: constantSupplement.verifiedOn, ...result.constantCounts };
  } else delete provenance.constantAudit;
  provenance.constantSupplementPolicy = '优先使用已确认的上游定数、用户补充和有效旧定数。对应快照的核实定数及低等级规则见定数补充记录。仍未知的定数和 BPM 记为 null，未知物量记为 0。';
  provenance.chartReleaseDates = { ...provenance.chartReleaseDates, ...Object.fromEntries(CHART_RELEASE_OVERRIDES.map(({ id, difficulty, date, source }) => [`${id}:${difficulty}`, { date, source }])) };
  provenance.songReleaseDates = { ...provenance.songReleaseDates, ...Object.fromEntries(SONG_RELEASE_OVERRIDES.map(({ id, date, source }) => [id, { date, source }])) };
  provenance.releaseDateMetadata = releaseDateProvenance(stats, upstreamSha256);
  for (const [name, data] of Object.entries({
    catalog: result.charts, 'song-chart-details': result.details, 'chart-release-dates': dates, 'catalog-sources': provenance,
  })) {
    await writeFile(`src/data/${name}.json`, JSON.stringify(data, null, 2) + '\n');
  }
  console.log(JSON.stringify({ cutoff, charts: result.charts.length, songs: new Set(result.charts.map(chart => chart.id)).size, ...result.coverage }));
}

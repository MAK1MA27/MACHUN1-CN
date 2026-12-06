import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const api = 'https://maimai.lxns.net/api/v0/chunithm';
const difficulties = ['BAS', 'ADV', 'EXP', 'MAS', 'ULT'];
const noteTypes = ['total', 'tap', 'hold', 'slide', 'air', 'flick'];

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function refreshCatalog(songList, aliasList, date, gameVersion) {
  if (!validDate(date) || !Array.isArray(songList?.songs) || !Array.isArray(songList.versions)
      || !Array.isArray(aliasList?.aliases)) throw new Error('落雪国服快照格式无效');

  const versions = new Map(songList.versions.map(({ version, title }) => [version, title.replace(/^CHUNITHM /, '')]));
  const versionName = versions.get(gameVersion);
  if (!versionName) throw new Error(`未知落雪游戏版本：${gameVersion}`);
  const aliases = new Map(aliasList.aliases.map(({ song_id, aliases }) => [song_id, aliases]));
  const charts = [];
  const keys = new Set();
  const releaseDates = {};
  const chartsByDifficulty = Object.fromEntries(difficulties.map(difficulty => [difficulty, 0]));
  const unknownConstantsByDifficulty = { ...chartsByDifficulty };
  let futureCharts = 0;
  let worldsEndCharts = 0;
  let disabledCharts = 0;

  for (const song of songList.songs) {
    for (const chart of song.difficulties) {
      if (chart.difficulty === 5) {
        worldsEndCharts++;
        continue;
      }

      const difficulty = difficulties[chart.difficulty];
      const id = String(song.id);
      const key = `${id}:${difficulty}`;
      const level = chart.level;
      const version = versions.get(song.version);
      if (!difficulty || !Number.isSafeInteger(song.id) || song.id <= 0 || !song.title?.trim()
          || !song.genre?.trim() || !version || typeof level !== 'string' || !/^[1-9]\d?\+?$/.test(level)) {
        throw new Error(`落雪谱面格式无效：${key}`);
      }
      if (keys.has(key)) throw new Error(`落雪曲库包含重复谱面：${key}`);
      keys.add(key);

      const releaseDate = validDate(chart.release_date) ? chart.release_date
        : validDate(song.release_date) ? song.release_date : null;
      if (releaseDate && releaseDate > date) {
        futureCharts++;
        continue;
      }
      if (song.disabled) {
        disabledCharts++;
        continue;
      }

      const constant = Number.isFinite(chart.level_value) && chart.level_value > 0 ? chart.level_value : null;
      const uniqueAliases = new Map();
      for (const alias of aliases.get(song.id) ?? []) {
        const normalized = alias.normalize('NFKC').trim();
        if (normalized && !uniqueAliases.has(normalized.toLowerCase())) {
          uniqueAliases.set(normalized.toLowerCase(), normalized);
        }
      }
      const notes = Object.fromEntries(noteTypes.map(type => [type, chart.notes?.[type] ?? 0]));
      if (Object.values(notes).some(count => !Number.isInteger(count) || count < 0)) {
        throw new Error(`落雪物量格式无效：${key}`);
      }

      charts.push({
        id, title: song.title, difficulty, level, constant, genre: song.genre, version,
        nickname: [...uniqueAliases.values()],
        coverUrl: `https://assets2.lxns.net/chunithm/jacket/${id}.png`,
        bpm: Number.isFinite(song.bpm) && song.bpm > 0 ? song.bpm : null,
        notes,
      });
      releaseDates[key] = releaseDate;
      chartsByDifficulty[difficulty]++;
      if (constant === null) unknownConstantsByDifficulty[difficulty]++;
    }
  }

  if (!charts.length) throw new Error('落雪国服曲库为空');
  const dated = Object.values(releaseDates).filter(Boolean).length;
  return {
    charts,
    releaseDates,
    metadata: {
      date,
      version: `LXNS-CN-${gameVersion}-${date}`,
      gameVersion,
      versionName,
      gameTitle: "中二节奏 2027",
      cutoffTimeZone: 'Asia/Shanghai',
      coverage: {
        songs: new Set(charts.map(({ id }) => id)).size,
        expectedCharts: charts.length,
        chartsByDifficulty,
        unknownConstantsByDifficulty,
        futureCharts,
        worldsEndCharts,
        disabledCharts,
      },
      releaseDateMetadata: { charts: charts.length, dated, unknownDates: charts.length - dated },
    },
  };
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  const [version, date, songsPath, aliasesPath] = process.argv.slice(2);
  if (!/^\d+$/.test(version ?? '') || !validDate(date) || Boolean(songsPath) !== Boolean(aliasesPath)) {
    throw new Error('用法：pnpm catalog:refresh <游戏版本 ID> <YYYY-MM-DD> [songs.json aliases.json]');
  }
  const songsUrl = `${api}/song/list?version=${version}&notes=true`;
  const aliasesUrl = `${api}/alias/list`;
  async function load(url, filename) {
    if (filename) return readFile(filename, 'utf8');
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`落雪曲库下载失败（${response.status}）：${url}`);
    return response.text();
  }
  const [songs, aliases] = await Promise.all([load(songsUrl, songsPath), load(aliasesUrl, aliasesPath)]);
  const { charts, releaseDates, metadata } = refreshCatalog(JSON.parse(songs), JSON.parse(aliases), date, Number(version));
  const sha256 = raw => createHash('sha256').update(raw).digest('hex');
  const save = (file, data) => writeFile(new URL(`../src/data/${file}.json`, import.meta.url), JSON.stringify(data, null, 2) + '\n');
  await Promise.all([
    save('catalog', charts),
    save('catalog-sources', {
      ...metadata,
      songsUrl, songsSha256: sha256(songs),
      aliasesUrl, aliasesSha256: sha256(aliases),
    }),
    save('chart-release-dates', releaseDates),
    save('song-chart-details', []),
  ]);
  console.log(`落雪国服曲库：${metadata.coverage.songs} 首，${charts.length} 张谱面`);
}

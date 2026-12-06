import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { CoverCache } from '../server/coverCache';
import { loadLocalCatalog, openLocalDatabase } from '../server/db/sqlite';
import { SqliteSourceStore } from '../server/db/sqliteSourceStore';
import { createAppServer } from '../server/http';
import { SourceManager } from '../server/manager';
import { LxnsProvider } from '../server/providers/lxns';
import { WorkspaceRepository } from '../server/workspace';
import type { WorkspaceResult, WorkspaceSnapshot } from '../src/accountTypes';
import { chartKey } from '../src/core/b30';
import { CATALOG_GAME_VERSION } from '../src/core/catalog';
import { catalogCoverFilename } from '../src/core/coverUrls';
import { calculateRating, formatScore } from '../src/core/rating';
import { STORAGE_KEY } from '../src/core/storage';
import { DIFFICULTIES } from '../src/types';

const catalog = loadLocalCatalog();
const chart = catalog.charts.find(item => item.id === '3' && item.difficulty === 'MAS');
assert(chart);
const key = chartKey(chart);
const basic = catalog.charts.find(item => item.id === chart.id && item.difficulty === 'BAS');
assert(basic?.level && basic.constant !== null);
const basicLevel = basic.level;
const basicKey = chartKey(basic);
const basicScore = 998_765;
const basicConstant = basic.constant.toFixed(1);
const basicRating = calculateRating(basicScore, basic.constant).toFixed(4);
const newSong = {
  id: '2817', title: 'Unwelcome School', ultConstant: '15.0', releaseDate: '2026-09-10',
  scores: [1_007_500, 994_300, 1_006_000, 1_000_500, 1_007_500],
} as const;
const newUltKey = `${newSong.id}:ULT`;
const dataDirectory = await mkdtemp(join(tmpdir(), 'machun-smoke-ui-'));
const coverDirectory = join(dataDirectory, 'cover-cache');
const coverFilename = catalogCoverFilename(chart.coverUrl);
assert(coverFilename);
const coverFile = join(coverDirectory, coverFilename);
const coverPath = `/api/covers/${coverFilename}`;
const coverPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGPoavpEEmIY1TCqYfhqAAC4xP4QEdZ8xAAAAABJRU5ErkJggg==', 'base64');
const allowCoverDownload = Promise.withResolvers<void>();
let coverFetches = 0;
const distDirectory = fileURLToPath(new URL('../dist/', import.meta.url));
const legacy = { schemaVersion: 2, scores: {}, nicknameOverrides: { [chart.id]: ['测试专用别名'] } };
let browser: Browser | undefined;
let running: Awaited<ReturnType<typeof startServer>> | undefined;

async function startServer() {
  const connection = openLocalDatabase(dataDirectory);
  const covers = new CoverCache(coverDirectory, [chart, basic], async url => {
    assert.equal(url, chart.coverUrl);
    coverFetches++;
    await allowCoverDownload.promise;
    return new Response(new Uint8Array(coverPng), { headers: { 'Content-Type': 'image/png' } });
  });
  const manager = new SourceManager({
    store: new SqliteSourceStore(connection.db, dataDirectory),
    lxns: new LxnsProvider(async (request, init) => {
      assert.equal(new Headers(init?.headers).get('X-User-Token'), 'smoke-test-token');
      const path = new URL(String(request)).pathname;
      const playerPath = '/api/v0/user/chunithm/player';
      assert(path === playerPath || path === `${playerPath}/scores`);
      const data = path === playerPath ? { friend_code: 54321, name: '落雪测试玩家' }
        : [{ id: 3, level_index: 3, score: 1_006_000 }];
      return Response.json({ success: true, data });
    }),
  });
  const server = createAppServer({
    catalog, distDirectory, covers, workspace: new WorkspaceRepository(connection.db),
    manager: async () => manager,
  });
  try {
    await manager.initialize();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    await covers.close();
    await manager.close();
    connection.close();
    throw error;
  }
  const address = server.address();
  assert(address && typeof address !== 'string');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    async close() {
      try {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      } finally {
        await covers.close();
        try { await manager.close(); } finally { connection.close(); }
      }
    },
  };
}

async function openWorkspace(page: Page, origin: string) {
  const unexpected: string[] = [];
  page.on('pageerror', error => unexpected.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://assets2.lxns.net' && /^\/chunithm\/trophy\/875[456]\.png$/.test(url.pathname)) {
      return route.fulfill({ contentType: 'image/png', body: coverPng });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/auth/')) unexpected.push(url.pathname);
    return route.continue();
  });
  await page.goto(origin);
  await page.getByRole('heading', { name: 'MACHUN1', exact: true }).waitFor();
  const toolbar = page.getByRole('region', { name: '本地数据' });
  assert.deepEqual(await toolbar.getByRole('button').allTextContents(), ['导入备份', '导出备份', '下载封面', '清除数据']);
  assert.equal(await page.getByRole('button', { name: '退出登录' }).count(), 0);
  assert.equal(await page.locator('[autocomplete="username"]').count(), 0);
  assert(await toolbar.evaluate(element => element.scrollWidth <= element.clientWidth));
  return { toolbar, unexpected };
}

async function workspace(page: Page): Promise<WorkspaceSnapshot> {
  const response = await page.request.get('/api/workspace');
  assert(response.ok());
  return response.json();
}

async function verifyCoverDownload(page: Page, image: Locator) {
  const fallback = await page.request.get(coverPath, { maxRedirects: 0 });
  assert.equal(fallback.status(), 302);
  assert.equal(fallback.headers().location, chart.coverUrl);
  await image.scrollIntoViewIfNeeded();
  assert.equal(await image.evaluate(element => (element as HTMLImageElement).decode().then(() => true, () => false)), false);

  await page.getByRole('button', { name: '下载封面' }).click();
  assert(await page.getByRole('button', { name: '下载中 0/1' }).isDisabled());
  const resumed = await page.context().newPage();
  await resumed.goto(page.url());
  assert(await resumed.getByRole('button', { name: '下载中 0/1' }).isDisabled());

  const localResponse = page.waitForResponse(response => new URL(response.url()).pathname === coverPath && response.status() === 200);
  allowCoverDownload.resolve();
  await page.getByText('封面下载完成，已保存 1/1 张。').waitFor();
  await resumed.getByText('封面下载完成，已保存 1/1 张。').waitFor();
  await resumed.close();
  assert.deepEqual(await readFile(coverFile), coverPng);
  const downloaded = await localResponse;
  assert.equal(downloaded.headers()['content-type'], 'image/png');
  assert.deepEqual(await downloaded.body(), coverPng);
  assert(await image.evaluate(async element => {
    const cover = element as HTMLImageElement;
    await cover.decode();
    return cover.naturalWidth === 16;
  }));
  assert.equal(coverFetches, 1);
}

async function chartRow(page: Page) {
  await page.getByRole('button', { name: '展开全部成绩', exact: true }).click();
  await page.getByRole('searchbox', { name: '搜索' }).fill(chart.title);
  return page.getByRole('row').filter({ has: page.getByText(`ID ${chart.id}`, { exact: true }) })
    .filter({ has: page.getByText(chart.difficulty, { exact: true }) });
}

async function verifyBasicFilter(page: Page) {
  const section = page.getByRole('region', { name: '全部成绩' });
  const showFilters = section.getByRole('button', { name: '展开筛选' });
  if (await showFilters.isVisible()) await showFilters.click();
  const difficulty = section.getByLabel('难度', { exact: true });
  assert.deepEqual(await difficulty.locator('option').allTextContents(), ['全部难度', 'BAS', 'ADV', 'EXP', 'MAS', 'ULT']);
  await difficulty.selectOption('BAS');
  await section.getByLabel('等级', { exact: true }).selectOption(basicLevel);
  const constant = section.getByLabel('定数', { exact: true });
  assert.deepEqual(await constant.locator('option').allTextContents(), ['全部定数', basicConstant]);
  await constant.selectOption(basicConstant);
  const row = section.getByRole('row').filter({ has: page.getByText(`ID ${basic.id}`, { exact: true }) });
  await row.getByText(formatScore(basicScore), { exact: true }).waitFor();
  assert.equal(await row.locator('[data-label="等级"]').textContent(), basicLevel);
  assert.equal(await row.locator('[data-label="定数"]').textContent(), basicConstant);
  assert.equal(await row.locator('[data-label="Rating"]').textContent(), basicRating);
}

async function importNewSong(page: Page) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: '选择落雪 CSV / JSON', exact: true }).click(),
  ]);
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === '/api/workspace/actions' && res.request().method() === 'POST'),
    chooser.setFiles({ name: 'chunithm-scores.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      success: true, code: 0,
      data: newSong.scores.map((score, difficulty) => ({
        id: newSong.id, level_index: difficulty, score,
        ...(difficulty === 2 || difficulty === 4 ? { full_combo: 'alljustice' } : {}),
      })),
    })) }),
  ]);
  assert(response.ok());
  const result = await response.json() as WorkspaceResult;
  assert.equal(result.report?.importedScores, 5);
  assert.equal(result.report?.invalidEntries, 0);
  assert.equal(result.report?.unknownCharts, 0);
  const saved = (await workspace(page)).state.scores;
  for (const [index, difficulty] of DIFFICULTIES.entries()) {
    const record = saved[`${newSong.id}:${difficulty}`];
    assert.equal(record?.source, 'lxns');
    assert.equal(record.score, newSong.scores[index]);
  }
  assert.equal(saved[newUltKey].constant, 15.0);
  assert.equal(saved[newUltKey].rating, 17.0);
  assert.equal(saved[newUltKey].combo, 'aj');
}

async function verifyOpenSongDetails(page: Page) {
  const details = page.getByRole('dialog', { name: newSong.title });
  await details.waitFor();
  const close = details.getByRole('button', { name: '关闭歌曲详情', exact: true });
  const buttonBox = await close.boundingBox();
  const iconBox = await close.locator('svg').boundingBox();
  assert(buttonBox && iconBox);
  assert(Math.abs(buttonBox.x + buttonBox.width / 2 - iconBox.x - iconBox.width / 2) <= 0.5);
  assert(Math.abs(buttonBox.y + buttonBox.height / 2 - iconBox.y - iconBox.height / 2) <= 0.5);
  for (const [index, difficulty] of DIFFICULTIES.entries()) {
    const row = details.locator(`.song-details-${difficulty.toLowerCase()}`);
    const score = row.locator(`[aria-label="${difficulty} 成绩"]`);
    await score.waitFor();
    assert((await score.textContent())?.startsWith(formatScore(newSong.scores[index])));
  }
  const ultDetails = details.locator('.song-details-ult');
  assert.equal(await ultDetails.locator('[aria-label="ULT 定数"]').textContent(), newSong.ultConstant);
  const time = ultDetails.locator(`time[datetime="${newSong.releaseDate}"]`);
  await time.waitFor();
  assert.equal(await time.textContent(), newSong.releaseDate);
  assert(await ultDetails.evaluate(element => element.scrollWidth <= element.clientWidth));
  await details.getByRole('textbox', { name: '个人别名', exact: true }).waitFor();
  await details.getByRole('button', { name: '保存个人别名', exact: true }).waitFor();
  return details;
}

async function verifyNewSongDetails(page: Page) {
  const records = page.getByRole('region', { name: '全部成绩' });
  await records.getByRole('button', { name: '清除筛选', exact: true }).click();
  await records.getByRole('searchbox', { name: '搜索' }).fill(newSong.title);
  const ult = records.getByRole('row').filter({ has: page.getByText(`ID ${newSong.id}`, { exact: true }) })
    .filter({ has: page.getByText('ULT', { exact: true }) });
  await ult.getByText(formatScore(newSong.scores[4]), { exact: true }).waitFor();
  assert.equal(await ult.locator('[data-label="定数"]').textContent(), newSong.ultConstant);
  await ult.getByRole('button', { name: `查看歌曲详情：${newSong.title}` }).click();
  const details = await verifyOpenSongDetails(page);
  await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
}

async function verifyGroupedRecordsLevels(page: Page) {
  const records = page.getByRole('region', { name: '全部成绩' });
  const difficulty = records.getByLabel('难度', { exact: true });
  const level = records.getByLabel('等级', { exact: true });
  const constant = records.getByLabel('定数', { exact: true });
  await records.getByRole('searchbox', { name: '搜索' }).fill(newSong.title);
  await difficulty.selectOption('ULT');
  assert.equal(await level.locator('option[value="16"]').count(), 0);
  assert.equal(await level.locator('option[value="8+"]').count(), 0);
  await level.selectOption('15');
  await constant.selectOption(newSong.ultConstant);
  const row = records.getByRole('row').filter({ has: page.getByText(`ID ${newSong.id}`, { exact: true }) });
  await row.waitFor();
  assert.equal(await row.locator('[data-label="等级"]').textContent(), '15');
  assert.equal(await row.locator('[data-label="定数"]').textContent(), newSong.ultConstant);
  await difficulty.selectOption('BAS');
  assert.equal(await level.inputValue(), '');
  assert.equal(await constant.inputValue(), '');
  assert.equal(await level.locator('option[value="15"]').count(), 0);
  assert.equal(await level.locator('option[value="7+"]').count(), 1);
}

async function verifyNewSongConstantTable(page: Page) {
  const table = page.getByRole('region', { name: '定数表' });
  await table.getByRole('button', { name: '展开定数表', exact: true }).click();
  const difficulty = table.getByLabel('定数表难度', { exact: true });
  const level = table.getByLabel('定数表等级', { exact: true });
  const version = table.getByLabel('定数表版本', { exact: true });
  await difficulty.selectOption('ULT');
  assert.equal(await level.locator('option[value="16"]').count(), 0);
  await level.selectOption('15');
  await version.selectOption(CATALOG_GAME_VERSION);
  const constants = table.getByLabel('定数表定数', { exact: true });
  assert.deepEqual(await constants.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)), ['', 'all', newSong.ultConstant]);
  await constants.selectOption(newSong.ultConstant);
  await table.getByRole('button', { name: '生成定数表', exact: true }).click();
  const card = table.locator(`[data-chart-key="${newUltKey}"]`);
  await card.waitFor();
  assert.equal(await table.locator('[data-chart-key]').count(), 1);
  assert.equal(await card.getAttribute('data-release-date'), newSong.releaseDate);
  assert.equal(await card.getAttribute('title'), `${newSong.title} · ULT ${newSong.ultConstant} · ${newSong.releaseDate}`);
  const cover = card.getByRole('button', { name: `查看歌曲详情：${newSong.title}`, exact: true });
  const showScores = table.getByRole('button', { name: '显示成绩', exact: true });
  await cover.click();
  const coverDetails = await verifyOpenSongDetails(page);
  await coverDetails.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
  await coverDetails.waitFor({ state: 'hidden' });
  assert.equal(await showScores.getAttribute('aria-pressed'), 'false');

  await showScores.click();
  const score = card.getByText(formatScore(newSong.scores[4]), { exact: true });
  await score.waitFor();
  await card.getByText('ALL JUSTICE', { exact: true }).waitFor();
  await cover.press('Enter');
  const scoreDetails = await verifyOpenSongDetails(page);
  await page.keyboard.press('Escape');
  await scoreDetails.waitFor({ state: 'hidden' });
  await cover.and(page.locator(':focus')).waitFor({ timeout: 5000 });
  assert.equal(await showScores.getAttribute('aria-pressed'), 'true');
  assert.equal(await difficulty.inputValue(), 'ULT');
  assert.equal(await level.inputValue(), '15');
  assert.equal(await version.inputValue(), CATALOG_GAME_VERSION);
  assert.equal(await constants.inputValue(), newSong.ultConstant);
  assert.equal(await table.locator('[data-chart-key]').count(), 1);
  assert(await score.isVisible());

  await version.selectOption('');
  await difficulty.selectOption('');
  await level.selectOption('15+');
  await constants.selectOption('all');
  await table.getByRole('button', { name: '生成定数表', exact: true }).click();
  await table.locator('[data-constant="15.7"] [data-chart-key]').first().waitFor();
  assert.deepEqual(await table.locator('[data-constant]').evaluateAll(groups => groups.map(group => group.getAttribute('data-constant'))),
    ['15.7', '15.6', '15.5']);
  await difficulty.selectOption('BAS');
  assert.equal(await level.inputValue(), '');
  assert.equal(await constants.inputValue(), '');
  assert.equal(await level.locator('option[value="15+"]').count(), 0);
  assert(await constants.locator('option[value="all"]').evaluate(option => (option as HTMLOptionElement).disabled));
}

async function verifyTitleProgress(page: Page) {
  const titles = page.getByRole('region', { name: '称号' });
  await titles.getByRole('button', { name: '展开称号', exact: true }).click();
  const difficulty = titles.getByLabel('称号难度', { exact: true });
  const version = titles.getByLabel('称号版本', { exact: true });
  const plate = titles.getByLabel('称号牌子', { exact: true });
  assert.deepEqual(await difficulty.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)),
    ['MAS', 'EXP', 'ADV', 'BAS']);
  assert.equal(await titles.locator('select').count(), 3);
  assert.equal(await titles.getByRole('button', { name: /生成|导出|显示成绩/ }).count(), 0);
  assert.equal(await difficulty.inputValue(), 'MAS');
  assert.equal(await version.inputValue(), CATALOG_GAME_VERSION);
  assert.equal(await titles.locator(`[data-chart-key="${newUltKey}"]`).count(), 0);

  async function checkProgress(groupDifficulty: 'MAS' | 'BAS' | 'EXP', expected: number) {
    const group = titles.locator(`[data-difficulty="${groupDifficulty}"]`);
    const charts = catalog.charts.filter(chart => chart.difficulty === groupDifficulty && chart.version === CATALOG_GAME_VERSION);
    const constants = [...new Set(charts.map(chart => chart.constant))]
      .sort((left, right) => (right ?? 0) - (left ?? 0)).map(constant => constant?.toFixed(1) ?? 'unknown');
    await group.getByText(`${expected}/${charts.length}`, { exact: true }).waitFor();
    assert.equal(await group.locator('[data-achieved="true"]').count(), expected);
    assert.deepEqual(await group.locator('[data-constant]').evaluateAll(items => items.map(item => item.getAttribute('data-constant'))), constants);
  }

  await titles.locator('.title-plate').getByText('S 及以上', { exact: true }).waitFor();
  await checkProgress('MAS', 1);
  const master = titles.locator(`[data-constant="13.7"] [data-chart-key="${newSong.id}:MAS"]`);
  assert.equal(await master.getAttribute('data-achieved'), 'true');
  const overlay = master.locator('.title-cover-achieved');
  assert(await overlay.isVisible());
  const tint = await overlay.evaluate(element => {
    const [red, green, blue, alpha] = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? [];
    return green > red && green > blue && alpha > 0 && alpha < 1;
  });
  assert(tint, 'an achieved chart must show a translucent green overlay');
  await master.getByRole('button').click();
  const details = await verifyOpenSongDetails(page);
  await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();

  await plate.selectOption('TRIBUTE');
  await titles.locator('.title-plate').getByText('SSS 及以上', { exact: true }).waitFor();
  await checkProgress('MAS', 0);
  assert.equal(await master.getAttribute('data-achieved'), 'false');
  assert.equal(await overlay.count(), 0);
  await difficulty.selectOption('BAS');
  await checkProgress('BAS', 1);

  await plate.selectOption('LEGEND');
  await titles.locator('.title-plate').getByText('AJ', { exact: true }).waitFor();
  await checkProgress('BAS', 0);
  await difficulty.selectOption('EXP');
  await checkProgress('EXP', 1);
  assert.equal(await titles.locator(`[data-chart-key="${newSong.id}:EXP"]`).getAttribute('data-achieved'), 'true');

  await version.selectOption('CHUNITHM');
  assert.equal(await titles.locator(`[data-chart-key="${newSong.id}:EXP"]`).count(), 0);
  for (const [selection, name, id] of [
    ['LEGEND', 'Legend of ORIGIN', 8756], ['SPIRIT', 'Spirit of ORIGIN', 8754], ['TRIBUTE', 'Tribute of ORIGIN', 8755],
  ] as const) {
    await plate.selectOption(selection);
    const image = titles.getByRole('img', { name, exact: true });
    await image.waitFor();
    assert.equal(await image.getAttribute('src'), `https://assets2.lxns.net/chunithm/trophy/${id}.png`);
    assert(await image.evaluate(async image => {
      const preview = image as HTMLImageElement;
      await preview.decode();
      return preview.naturalWidth > 0;
    }));
  }

  await version.selectOption('PLUS');
  await titles.locator('.title-plate').getByText('Tribute of ORIGIN PLUS', { exact: true }).waitFor();
  assert.equal(await titles.locator('.title-plate-preview').count(), 0);
}

try {
  running = await startServer();
  browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? 'chromium' : 'chrome',
    args: ['--host-resolver-rules=MAP assets2.lxns.net ~NOTFOUND'],
  });
  const clean = await browser.newPage({ baseURL: running.origin });
  const cleanStart = await openWorkspace(clean, running.origin);
  assert.equal((await workspace(clean)).legacyMigrated, false, 'an empty browser must not consume the legacy migration');
  assert.deepEqual(cleanStart.unexpected, []);
  await clean.close();

  const desktop = await browser.newContext({ baseURL: running.origin, viewport: { width: 1440, height: 900 } });
  await desktop.addInitScript(({ storageKey, snapshot }) => localStorage.setItem(storageKey, JSON.stringify(snapshot)), { storageKey: STORAGE_KEY, snapshot: legacy });
  const page = await desktop.newPage();
  const { toolbar, unexpected } = await openWorkspace(page, running.origin);
  const migrated = await workspace(page);
  assert(migrated.legacyMigrated);
  assert.deepEqual(migrated.state.nicknameOverrides, legacy.nicknameOverrides);
  await page.getByRole('button', { name: '展开成绩来源' }).click();
  const cards = page.locator('.source-card');
  assert.equal(await cards.count(), 1);
  const card = cards.locator('h3');
  assert.equal(await card.textContent(), '国服 · 落雪');
  await cards.getByText('未绑定', { exact: true }).waitFor();
  assert(await cards.getByRole('button', { name: '保存 Token', exact: true }).isDisabled());

  const row = await chartRow(page);
  await page.getByRole('button', { name: '显示未游玩谱面' }).click();
  await row.getByRole('button', { name: '录入分数' }).click();
  const scoreDialog = page.getByRole('dialog', { name: '录入分数' });
  const score = 1_005_000;
  await scoreDialog.getByLabel('分数', { exact: true }).fill(String(score));
  await scoreDialog.getByRole('button', { name: '保存修改' }).click();
  await row.getByText(formatScore(score), { exact: true }).waitFor();
  assert.equal((await workspace(page)).state.scores[key].score, score);
  await verifyCoverDownload(page, row.locator('.record-cover img'));

  await page.getByLabel('导出昵称', { exact: true }).fill('SQLite 测试玩家');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('导出昵称已保存。', { exact: true }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), toolbar.getByRole('button', { name: '导出备份' }).click(),
  ]);
  const backupPath = await download.path();
  assert(backupPath);
  const backup = JSON.parse(await readFile(backupPath, 'utf8'));
  assert.equal(backup.scores[0].score, score);
  assert.deepEqual(backup.nicknameOverrides, legacy.nicknameOverrides);

  const clear = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await Promise.all([clear, toolbar.getByRole('button', { name: '清除数据' }).click()]);
  await row.getByRole('button', { name: '录入分数' }).waitFor();
  assert.deepEqual((await workspace(page)).state.scores, {});
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), toolbar.getByRole('button', { name: '导入备份' }).click(),
  ]);
  const restore = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await Promise.all([restore, chooser.setFiles({ name: 'machun1-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })]);
  await row.getByText(formatScore(score), { exact: true }).waitFor();

  await cards.getByLabel('个人 API Token', { exact: true }).fill('smoke-test-token');
  await cards.getByRole('button', { name: '保存 Token', exact: true }).click();
  await cards.getByText('落雪测试玩家', { exact: true }).waitFor();
  await cards.getByRole('button', { name: '同步成绩', exact: true }).click();
  await row.getByText(formatScore(1_006_000), { exact: true }).waitFor();
  assert.equal((await workspace(page)).state.scores[key].source, 'lxns');

  const [sourceChooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: '选择落雪 CSV / JSON' }).click(),
  ]);
  await sourceChooser.setFiles({ name: 'scores.csv', mimeType: 'text/csv', buffer: Buffer.from(
    `id,level_index,score,combo\n${basic.id},0,${basicScore},fc`,
  ) });
  await verifyBasicFilter(page);
  assert.equal((await workspace(page)).state.scores[basicKey].combo, 'fc');
  await importNewSong(page);
  await verifyNewSongDetails(page);
  await verifyGroupedRecordsLevels(page);
  await verifyNewSongConstantTable(page);
  await verifyTitleProgress(page);
  assert.deepEqual(unexpected, []);
  await desktop.close();

  await running.close();
  running = undefined;
  running = await startServer();
  const phone = await browser.newPage({ baseURL: running.origin, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await openWorkspace(phone, running.origin);
  assert.equal(await phone.getByLabel('导出昵称', { exact: true }).inputValue(), 'SQLite 测试玩家');
  const cachedCover = await phone.request.get(coverPath, { maxRedirects: 0 });
  assert.equal(cachedCover.status(), 200);
  assert.deepEqual(await cachedCover.body(), coverPng);
  assert.equal(coverFetches, 1);
  await (await chartRow(phone)).getByText(formatScore(1_006_000), { exact: true }).waitFor();
  await phone.getByRole('button', { name: '展开成绩来源' }).click();
  await phone.getByText('落雪测试玩家', { exact: true }).waitFor();
  await verifyBasicFilter(phone);
  await verifyNewSongDetails(phone);
  await verifyGroupedRecordsLevels(phone);
  await verifyNewSongConstantTable(phone);
  await verifyTitleProgress(phone);
  assert.deepEqual((await workspace(phone)).state.nicknameOverrides, legacy.nicknameOverrides);
  assert.deepEqual(mobile.unexpected, []);
  console.log('PASS: desktop and mobile, legacy migration, score entry, backup restore, BAS file import and filters, and persistence after SQLite restart');
  console.log('PASS: LXNS token binding, score sync and JSON import of all five chart difficulties, including ULT 15.0 with its release date');
  console.log('PASS: difficulty-specific level options, stale filter reset and current 15+ constants on desktop and mobile');
  console.log('PASS: constant-table cover opens song details by click and keyboard, preserving filters, display mode, and focus on desktop and mobile');
  console.log('PASS: title defaults, constant groups, per-difficulty progress, official previews and cover overlay on desktop and mobile');
  console.log('PASS: cover download progress resumes on an open page, an existing image reloads from disk, and the PNG survives a service restart');
} finally {
  allowCoverDownload.resolve();
  try {
    await browser?.close();
  } finally {
    try { await running?.close(); } finally { await rm(dataDirectory, { recursive: true, force: true }); }
  }
}

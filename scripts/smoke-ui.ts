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
import { B30_SIZE, chartKey } from '../src/core/b30';
import { CATALOG_GAME_VERSION } from '../src/core/catalog';
import { catalogCoverFilename } from '../src/core/coverUrls';
import { calculateRating, formatScore } from '../src/core/rating';
import { STORAGE_KEY } from '../src/core/storage';
import { DIFFICULTIES, type CatalogChart } from '../src/types';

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
const panelNames = {
  b30: 'BEST 30', records: '全部成绩', constants: '定数表', titles: '称号',
} as const;
type WorkspacePanel = keyof typeof panelNames;
let lxnsNickname = '落雪测试玩家';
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
      const data = path === playerPath ? { friend_code: 54321, name: lxnsNickname }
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

function workspaceNavigation(page: Page) {
  return page.getByRole('navigation', { name: '工作台导航', exact: true });
}

async function openWorkspaceNavigation(page: Page) {
  const navigation = workspaceNavigation(page);
  if (!(await navigation.isVisible())) await page.getByRole('button', { name: '导航', exact: true }).click();
  await navigation.waitFor();
  return navigation;
}

async function verifyNavigationGrid(navigation: Locator, columns: 2 | 4, width: number) {
  const buttons = await navigation.getByRole('button').evaluateAll(items => items.map(item => {
    const { left, top } = item.getBoundingClientRect();
    return { left: Math.round(left), top: Math.round(top) };
  }));
  const rowTops = [...new Set(buttons.map(button => button.top))];
  assert.deepEqual(
    rowTops.map(top => buttons.filter(button => button.top === top).length),
    Array(Object.keys(panelNames).length / columns).fill(columns),
    `navigation rows at ${width}px`,
  );
  assert.equal(new Set(buttons.map(button => button.left)).size, columns, `navigation columns at ${width}px`);
  assert(await navigation.evaluate(element => element.scrollWidth <= element.clientWidth), `navigation overflows at ${width}px`);
}

async function verifyDesktopHeaderLayout(page: Page) {
  const viewport = page.viewportSize();
  assert(viewport);
  const header = page.locator('header.site-header');
  const navigation = header.getByRole('navigation', { name: '工作台导航', exact: true });
  const settings = header.getByRole('button', { name: '设置', exact: true });
  try {
    for (const [width, columns] of [[1440, 4], [859, 4], [700, 2]] as const) {
      await page.setViewportSize({ ...viewport, width });
      await verifyNavigationGrid(navigation, columns, width);
      const navBox = await navigation.boundingBox();
      const settingsBox = await settings.boundingBox();
      assert(navBox && settingsBox);
      assert(settingsBox.x >= navBox.x + navBox.width, `settings are to the right of navigation at ${width}px`);
      const settingsCenter = settingsBox.y + settingsBox.height / 2;
      assert(settingsCenter >= navBox.y && settingsCenter <= navBox.y + navBox.height, `settings align with navigation at ${width}px`);
      assert(await header.evaluate(element => element.scrollWidth <= element.clientWidth), `header overflows at ${width}px`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function selectWorkspacePanel(page: Page, panel: WorkspacePanel) {
  const navigation = await openWorkspaceNavigation(page);
  const mobileToggle = page.getByRole('button', { name: '导航', exact: true });
  const isMobile = await mobileToggle.isVisible();
  const item = navigation.getByRole('button', { name: panelNames[panel], exact: true });
  assert.equal(await item.getAttribute('aria-controls'), `workspace-panel-${panel}`);
  await item.click();
  await page.getByRole('heading', { name: panelNames[panel], exact: true }).waitFor();
  assert.deepEqual(
    await page.locator('[id^="workspace-panel-"]:visible').evaluateAll(panels => panels.map(panel => panel.id)),
    [`workspace-panel-${panel}`],
  );
  if (isMobile) {
    await navigation.waitFor({ state: 'hidden' });
    assert.equal(await mobileToggle.getAttribute('aria-expanded'), 'false');
  } else {
    const current = await item.getAttribute('aria-current');
    assert(current && current !== 'false');
  }
}

async function openSettings(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.waitFor();
  return settings;
}

async function closeSettings(settings: Locator) {
  await settings.getByRole('button', { name: '关闭设置', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });
}

async function openB30Exports(page: Page) {
  const b30 = page.getByRole('region', { name: 'BEST 30', exact: true });
  const actions = b30.locator('#b30-export-actions');
  if (!(await actions.isVisible())) await b30.getByRole('button', { name: '导出图片', exact: true }).click();
  await actions.waitFor();
  return actions;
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
  await page.getByRole('heading', { name: 'BEST 30', exact: true }).waitFor();
  assert.deepEqual(
    await page.locator('[id^="workspace-panel-"]:visible').evaluateAll(panels => panels.map(panel => panel.id)),
    ['workspace-panel-b30'],
  );
  assert.equal(await page.getByRole('region', { name: '本地数据' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '退出登录' }).count(), 0);
  assert.equal(await page.locator('[autocomplete="username"]').count(), 0);
  const mobileToggle = page.getByRole('button', { name: '导航', exact: true });
  const isMobile = await mobileToggle.isVisible();
  if (isMobile) {
    assert.equal(await mobileToggle.getAttribute('aria-expanded'), 'false');
    assert(!(await workspaceNavigation(page).isVisible()));
  }
  const nav = await openWorkspaceNavigation(page);
  assert.deepEqual((await nav.getByRole('button').allTextContents()).map(name => name.trim()), Object.values(panelNames));
  const current = await nav.getByRole('button', { name: 'BEST 30', exact: true }).getAttribute('aria-current');
  assert(current && current !== 'false');
  if (isMobile) {
    assert.equal(await mobileToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await mobileToggle.evaluate(button => getComputedStyle(button.parentElement!).position), 'fixed');
    await verifyNavigationGrid(nav, 2, page.viewportSize()!.width);
    await page.keyboard.press('Escape');
    await nav.waitFor({ state: 'hidden' });
    assert.equal(await mobileToggle.getAttribute('aria-expanded'), 'false');
  }
  const settings = await openSettings(page);
  const toolbar = settings.getByRole('region', { name: '本地数据' });
  assert.deepEqual((await toolbar.getByRole('button').allTextContents()).map(name => name.trim()), ['下载封面']);
  assert(await toolbar.evaluate(element => element.scrollWidth <= element.clientWidth));
  await closeSettings(settings);
  const b30 = page.getByRole('region', { name: 'BEST 30', exact: true });
  const exportActions = await openB30Exports(page);
  assert.deepEqual(await exportActions.getByRole('button').allTextContents(), [
    '导出 B30 图片', '导出 B30 + 候选20 图片', '导出 AJ B30 图片', '导出 B50 图片',
  ]);
  if (await b30.getByRole('button', { name: '导出图片', exact: true }).isVisible()) {
    await page.keyboard.press('Escape');
    await exportActions.waitFor({ state: 'hidden' });
  }
  assert.equal(await b30.getByLabel('导出昵称', { exact: true }).count(), 0);
  return { unexpected };
}

async function verifyB30Preview(page: Page, origin: string, viewports: ReadonlyArray<readonly [number, number]>, difficultyVisible: boolean) {
  const charts = catalog.charts.filter((chart): chart is CatalogChart & { constant: number } => chart.constant !== null && chart.constant >= 13
    && ['EXP', 'MAS', 'ULT'].includes(chart.difficulty)).slice(0, B30_SIZE + 5);
  const sample: WorkspaceSnapshot = {
    state: { schemaVersion: 2, nicknameOverrides: {}, scores: Object.fromEntries(charts.map((chart, index) => {
      const score = index % 4 === 0 ? 1_010_000 : 1_008_990 - index * 93;
      return [chartKey(chart), {
        id: chart.id, title: chart.title, difficulty: chart.difficulty, constant: chart.constant, score,
        rating: calculateRating(score, chart.constant), source: 'lxns', updatedAt: '2026-10-05T00:00:00Z',
        combo: index % 4 === 0 ? 'ajc' : 'fc',
      }];
    })) },
    revision: 1, legacyMigrated: true, exportNickname: '',
  };
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/workspace') return route.fulfill({ json: sample });
    if (url.pathname.startsWith('/api/covers/')) return route.fulfill({ contentType: 'image/png', body: coverPng });
    return route.continue();
  });
  await page.goto(origin);
  const preview = page.getByRole('list', { name: 'B30 分表预览', exact: true });
  await preview.waitFor();
  assert.equal(await preview.getByRole('button').count(), B30_SIZE);

  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    const layout = await preview.evaluate(grid => {
      const slots = Array.from(grid.children);
      const viewportWidth = window.visualViewport?.width ?? document.documentElement.clientWidth;
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const nav = document.querySelector('.workspace-navigation-toggle')?.getBoundingClientRect();
      return {
        insideViewport: slots.every(slot => {
          const box = slot.getBoundingClientRect();
          return box.left >= -1 && box.top >= -1 && box.right <= viewportWidth + 1 && box.bottom <= viewportHeight + 1;
        }),
        textFits: slots.every(slot => {
          const box = slot.getBoundingClientRect();
          return Array.from(slot.querySelectorAll('.b30-preview-score, .b30-preview-rating')).every(metric => {
            const text = document.createRange();
            text.selectNodeContents(metric);
            const rect = text.getBoundingClientRect();
            return rect.width > 0 && rect.left >= box.left - 1 && rect.top >= box.top - 1
              && rect.right <= box.right + 1 && rect.bottom <= box.bottom + 1;
          });
        }),
        navClear: !nav || !nav.width || slots.every(slot => {
          const box = slot.getBoundingClientRect();
          return nav.left >= box.right || nav.right <= box.left || nav.top >= box.bottom || nav.bottom <= box.top;
        }),
        noScrollToView: window.scrollX === 0 && window.scrollY === 0
          && grid.scrollWidth <= grid.clientWidth && grid.scrollHeight <= grid.clientHeight,
      };
    });
    assert.deepEqual(layout, { insideViewport: true, textFits: true, navClear: true, noScrollToView: true }, `B30 preview at ${width}×${height}`);
    assert.equal(await preview.locator('.b30-preview-difficulty:visible').count(), difficultyVisible ? B30_SIZE : 0,
      `B30 difficulty labels at ${width}×${height}`);
  }

  const lastCard = preview.getByRole('button', { name: /^第 30 位，/ });
  await lastCard.press('Enter');
  const details = page.locator('.song-details-dialog');
  await details.waitFor();
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });
  await lastCard.and(page.locator(':focus')).waitFor();
  await page.close();
}

async function workspace(page: Page): Promise<WorkspaceSnapshot> {
  const response = await page.request.get('/api/workspace');
  assert(response.ok());
  return response.json();
}

async function verifyImageNickname(page: Page, nickname: string) {
  await selectWorkspacePanel(page, 'b30');
  const filledSlots = await page.getByRole('list', { name: 'B30 分表预览', exact: true }).getByRole('button').count();
  const canvas = await page.evaluateHandle(() => {
    const labels: string[] = [];
    let badgeCount = 0;
    const prototype = CanvasRenderingContext2D.prototype;
    const fillText = prototype.fillText;
    const drawImage = prototype.drawImage;
    prototype.fillText = new Proxy(fillText, {
      apply(target, context, args: Parameters<CanvasRenderingContext2D['fillText']>) {
        Reflect.apply(target, context, args);
        labels.push(args[0]);
      },
    });
    prototype.drawImage = new Proxy(drawImage, {
      apply(target, context, args) {
        Reflect.apply(target, context, args);
        const [image] = args;
        if (image instanceof HTMLImageElement && image.naturalWidth === 64 && image.naturalHeight === 18) badgeCount++;
      },
    });
    return { labels, badgeCount() { return badgeCount; }, restore() { prototype.fillText = fillText; prototype.drawImage = drawImage; } };
  });
  try {
    const exports = await openB30Exports(page);
    await exports.getByRole('button', { name: '导出 B30 图片', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'B30 图片预览', exact: true });
    await preview.waitFor();
    assert(await preview.getByRole('img').evaluate(async image => {
      const png = image as HTMLImageElement;
      await png.decode();
      return png.naturalWidth > 0;
    }));
    assert(await canvas.evaluate(({ labels }, name) => labels.includes(name), nickname), `expected B30 PNG to show ${nickname}`);
    const badgeCount = await canvas.evaluate(audit => audit.badgeCount());
    assert(badgeCount >= filledSlots && badgeCount <= filledSlots * 2, `unexpected result badge count for ${filledSlots} scores: ${badgeCount}`);
    await preview.getByRole('button', { name: '关闭图片预览', exact: true }).click();
  } finally {
    await canvas.evaluate(({ restore }) => restore());
    await canvas.dispose();
  }
}

async function verifyCoverDownload(page: Page, image: Locator) {
  const fallback = await page.request.get(coverPath, { maxRedirects: 0 });
  assert.equal(fallback.status(), 302);
  assert.equal(fallback.headers().location, chart.coverUrl);
  await image.scrollIntoViewIfNeeded();
  assert.equal(await image.evaluate(element => (element as HTMLImageElement).decode().then(() => true, () => false)), false);

  const settings = await openSettings(page);
  await settings.getByRole('button', { name: '下载封面' }).click();
  const progress = settings.getByRole('button', { name: '下载中 0/1' });
  await progress.waitFor();
  assert(await progress.isDisabled());
  const resumed = await page.context().newPage();
  await resumed.goto(page.url());
  const resumedSettings = await openSettings(resumed);
  const resumedProgress = resumedSettings.getByRole('button', { name: '下载中 0/1' });
  await resumedProgress.waitFor();
  assert(await resumedProgress.isDisabled());

  const localResponse = page.waitForResponse(response => new URL(response.url()).pathname === coverPath && response.status() === 200);
  allowCoverDownload.resolve();
  await settings.getByText('封面下载完成，已保存 1/1 张。').waitFor();
  await resumedSettings.getByText('封面下载完成，已保存 1/1 张。').waitFor();
  await resumed.close();
  await closeSettings(settings);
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
  await selectWorkspacePanel(page, 'records');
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

async function importNewSong(page: Page, settings: Locator) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), settings.getByRole('button', { name: '选择落雪 CSV / JSON', exact: true }).click(),
  ]);
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === '/api/workspace/actions' && res.request().method() === 'POST'),
    chooser.setFiles({ name: 'chunithm-scores.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      success: true, code: 0,
      data: newSong.scores.map((score, difficulty) => ({
        id: newSong.id, level_index: difficulty, score,
        ...(difficulty === 2 || difficulty === 4 ? { full_combo: 'alljustice' } : {}),
        ...(difficulty === 1 ? { clear: 'catastrophy', full_chain: 'gold' } : {}),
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
  await verifySongDetailsCardLayout(page, details);
  await details.getByRole('button', { name: '关闭歌曲详情', exact: true }).click();
}

async function verifySongDetailsCardLayout(page: Page, details: Locator) {
  assert.deepEqual(await details.locator('.song-details-adv .score-badge').allTextContents(),
    ['S+', 'CATASTROPHY', '金 FCHAIN']);
  const viewport = page.viewportSize();
  assert(viewport);
  const viewports = viewport.width < 600 ? [viewport, { width: 476, height: 736 }, { width: 320, height: 568 }] : [viewport];
  try {
    for (const size of viewports) {
      if (size !== viewport) await page.setViewportSize(size);
      await page.evaluate(async () => { await document.fonts.ready; });
      const layout = await details.locator('.song-details-chart').evaluateAll(cards => cards.map(card => {
        const bounds = card.getBoundingClientRect();
        const summary = card.querySelector('.song-details-chart-summary')!.getBoundingClientRect();
        const score = card.querySelector('.song-details-score')!.getBoundingClientRect();
        const date = card.querySelector('.song-details-release-date')!.getBoundingClientRect();
        const badges = Array.from(card.querySelectorAll('.score-badge'), badge => {
          const box = badge.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(badge);
          const text = range.getBoundingClientRect();
          return { box, fits: date.right <= box.left + 1 && box.right <= bounds.right + 1
            && text.left >= box.left - 1 && text.right <= box.right + 1 };
        });
        const firstBadge = badges[0].box;
        return {
          height: bounds.height,
          fits: card.scrollWidth <= card.clientWidth + 1 && summary.right <= score.left + 1
            && score.right <= bounds.right + 1 && badges.every(badge => badge.fits),
          scoreAlignment: Math.abs(summary.top + summary.height / 2 - score.top - score.height / 2),
          badgeAlignment: Math.abs(date.top + date.height / 2 - firstBadge.top - firstBadge.height / 2),
          summaryOffset: summary.top - bounds.top,
          dateOffset: date.top - bounds.top,
          badgeWidths: badges.map(badge => badge.box.width),
        };
      }));
      assert.equal(layout.length, DIFFICULTIES.length);
      const [first] = layout;
      const badgeWidths = layout.flatMap(card => card.badgeWidths);
      assert(badgeWidths.every(width => Math.abs(width - badgeWidths[0]) < 1),
        `song details badge widths differ at ${size.width}px`);
      for (const card of layout) {
        assert(card.fits, `song details contents overlap or overflow at ${size.width}px`);
        assert(Math.abs(card.height - first.height) < 1
          && Math.abs(card.summaryOffset - first.summaryOffset) < 1 && Math.abs(card.dateOffset - first.dateOffset) < 1,
        `song details rows differ between cards at ${size.width}px`);
        assert(card.scoreAlignment < 1 && card.badgeAlignment < 1,
          `song details score or badge rows misalign at ${size.width}px`);
      }
    }
  } finally {
    if (viewports.length > 1) await page.setViewportSize(viewport);
  }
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

async function verifyNewSongConstantTable(page: Page, gridColumns: { covers: number; scores: number }, extraWidths: number[] = []) {
  await selectWorkspacePanel(page, 'constants');
  const table = page.getByRole('region', { name: '定数表' });
  const showScores = table.getByRole('button', { name: '显示成绩', exact: true });
  const defaultGrid = table.getByRole('list', { name: '14.0 定数谱面', exact: true });
  const countColumns = () => defaultGrid.evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(/\s+/).length);
  const scorePanel = defaultGrid.locator('.constant-table-score-panel').first();
  const viewport = page.viewportSize();
  assert(viewport);
  for (const width of [viewport.width, ...extraWidths]) {
    if (width !== viewport.width) await page.setViewportSize({ ...viewport, width });
    assert.equal(await countColumns(), gridColumns.covers, `cover columns at ${width}px`);
    await showScores.click();
    await scorePanel.waitFor();
    assert.equal(await countColumns(), gridColumns.scores, `score columns at ${width}px`);
    await showScores.click();
    await scorePanel.waitFor({ state: 'detached' });
    assert.equal(await countColumns(), gridColumns.covers, `cover columns after toggling scores at ${width}px`);
  }
  if (extraWidths.length > 0) await page.setViewportSize(viewport);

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
  await selectWorkspacePanel(page, 'b30');
  await selectWorkspacePanel(page, 'constants');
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
  await selectWorkspacePanel(page, 'titles');
  const titles = page.getByRole('region', { name: '称号' });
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
    await group.getByText(`${expected}/${charts.length}`, { exact: true }).waitFor();
    assert.equal(await group.locator('[data-achieved="true"]').count(), expected);
    assert.equal(await group.locator('[data-level] [data-chart-key]').count(), charts.length);
  }

  await titles.locator('.title-plate').getByText('S 及以上', { exact: true }).waitFor();
  await checkProgress('MAS', 1);
  const levelGroups = titles.locator('[data-difficulty="MAS"] [data-level]');
  assert.deepEqual(await levelGroups.locator('h3 strong').allTextContents(), ['15+', '15', '14+', '14', '13+', '13', '12+']);
  const level15Keys = await titles.getByRole('list', { name: 'MAS 15 称号谱面', exact: true }).locator('[data-chart-key]')
    .evaluateAll(cards => cards.map(card => card.getAttribute('data-chart-key')));
  assert.deepEqual(level15Keys.map(key => catalog.charts.find(chart => chartKey(chart) === key)?.constant),
    [15.4, 15.1, 15, 15, 15]);
  const master = titles.locator(`[data-level="13+"] [data-chart-key="${newSong.id}:MAS"]`);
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
  await selectWorkspacePanel(page, 'b30');
  await selectWorkspacePanel(page, 'titles');
  assert.equal(await difficulty.inputValue(), 'EXP');
  assert.equal(await version.inputValue(), 'PLUS');
  assert.equal(await plate.inputValue(), 'TRIBUTE');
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

  const previewDesktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await verifyB30Preview(previewDesktop, running.origin, [[1440, 900], [1366, 768], [1280, 720], [859, 736], [768, 600]], true);
  const previewPhone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await verifyB30Preview(previewPhone, running.origin, [[430, 932], [390, 844], [386, 736], [360, 640], [320, 568], [320, 480], [844, 390], [568, 320]], false);

  const desktop = await browser.newContext({ baseURL: running.origin, viewport: { width: 1440, height: 900 } });
  await desktop.addInitScript(({ storageKey, snapshot }) => localStorage.setItem(storageKey, JSON.stringify(snapshot)), { storageKey: STORAGE_KEY, snapshot: legacy });
  const page = await desktop.newPage();
  const { unexpected } = await openWorkspace(page, running.origin);
  await verifyDesktopHeaderLayout(page);
  const migrated = await workspace(page);
  assert(migrated.legacyMigrated);
  assert.deepEqual(migrated.state.nicknameOverrides, legacy.nicknameOverrides);
  const initialSettings = await openSettings(page);
  const cards = initialSettings.locator('.source-card');
  assert.equal(await cards.count(), 1);
  const card = cards.locator('h3');
  assert.equal(await card.textContent(), '国服 · 落雪');
  await cards.getByText('未绑定', { exact: true }).waitFor();
  assert(await cards.getByRole('button', { name: '保存 Token', exact: true }).isDisabled());
  await closeSettings(initialSettings);

  const row = await chartRow(page);
  await page.getByRole('button', { name: '显示未游玩谱面' }).click();
  await row.getByRole('button', { name: '录入分数' }).click();
  const scoreDialog = page.getByRole('dialog', { name: '录入分数' });
  const score = 1_005_000;
  await scoreDialog.getByLabel('分数', { exact: true }).fill(String(score));
  await scoreDialog.getByRole('button', { name: '保存分数' }).click();
  await row.getByText(formatScore(score), { exact: true }).waitFor();
  assert.equal(await row.getByRole('button', { name: /^(修改分数|录入分数|删除)$/ }).count(), 0);
  assert.equal((await workspace(page)).state.scores[key].score, score);
  await verifyCoverDownload(page, row.locator('.record-cover img'));

  await verifyImageNickname(page, '神秘游客');

  const syncSettings = await openSettings(page);
  await syncSettings.getByLabel('个人 API Token', { exact: true }).fill('smoke-test-token');
  await syncSettings.getByRole('button', { name: '保存 Token', exact: true }).click();
  await syncSettings.getByText(lxnsNickname, { exact: true }).waitFor();
  lxnsNickname = '落雪改名玩家';
  await syncSettings.getByRole('button', { name: '同步成绩', exact: true }).click();
  await syncSettings.getByText(lxnsNickname, { exact: true }).waitFor();
  await closeSettings(syncSettings);
  await selectWorkspacePanel(page, 'records');
  assert.equal(await page.getByRole('searchbox', { name: '搜索' }).inputValue(), chart.title);
  await row.getByText(formatScore(1_006_000), { exact: true }).waitFor();
  assert.equal((await workspace(page)).state.scores[key].source, 'lxns');
  await verifyImageNickname(page, lxnsNickname);

  const importSettings = await openSettings(page);
  const [sourceChooser] = await Promise.all([
    page.waitForEvent('filechooser'), importSettings.getByRole('button', { name: '选择落雪 CSV / JSON', exact: true }).click(),
  ]);
  const [csvResponse] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/workspace/actions' && response.request().method() === 'POST'),
    sourceChooser.setFiles({ name: 'scores.csv', mimeType: 'text/csv', buffer: Buffer.from(
      `id,level_index,score,combo\n${basic.id},0,${basicScore},fc`,
    ) }),
  ]);
  assert(csvResponse.ok());
  await importNewSong(page, importSettings);
  await closeSettings(importSettings);
  await selectWorkspacePanel(page, 'records');
  await verifyBasicFilter(page);
  assert.equal((await workspace(page)).state.scores[basicKey].combo, 'fc');
  await verifyNewSongDetails(page);
  await verifyGroupedRecordsLevels(page);
  await verifyNewSongConstantTable(page, { covers: 10, scores: 5 });
  await verifyTitleProgress(page);
  assert.deepEqual(unexpected, []);
  await desktop.close();

  await running.close();
  running = undefined;
  running = await startServer();
  const phone = await browser.newPage({ baseURL: running.origin, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await openWorkspace(phone, running.origin);
  const cachedCover = await phone.request.get(coverPath, { maxRedirects: 0 });
  assert.equal(cachedCover.status(), 200);
  assert.deepEqual(await cachedCover.body(), coverPng);
  assert.equal(coverFetches, 1);
  const mobileRow = await chartRow(phone);
  await mobileRow.getByText(formatScore(1_006_000), { exact: true }).waitFor();
  assert.equal(await mobileRow.getByRole('button', { name: /^(修改分数|录入分数|删除)$/ }).count(), 0);
  const mobileSettings = await openSettings(phone);
  await mobileSettings.getByText(lxnsNickname, { exact: true }).waitFor();
  await closeSettings(mobileSettings);
  await verifyImageNickname(phone, lxnsNickname);
  await selectWorkspacePanel(phone, 'records');
  assert.equal(await phone.getByRole('searchbox', { name: '搜索' }).inputValue(), chart.title);
  await verifyBasicFilter(phone);
  await verifyNewSongDetails(phone);
  await verifyGroupedRecordsLevels(phone);
  await verifyNewSongConstantTable(phone, { covers: 4, scores: 2 }, [463]);
  await verifyTitleProgress(phone);
  assert.deepEqual((await workspace(phone)).state.nicknameOverrides, legacy.nicknameOverrides);
  assert.deepEqual(mobile.unexpected, []);
  console.log('PASS: all 30 B30 preview cards, scores and Ratings fit in the viewport on desktop and phone without scrolling, including landscape');
  console.log('PASS: desktop header keeps navigation and settings aligned, with four columns when space permits and a two-by-two grid when narrow; mobile navigation stays fixed with a two-by-two grid');
  console.log('PASS: desktop and floating mobile navigation switch one panel at a time, preserve filters and generated results, and keep downloads and syncing in Settings');
  console.log('PASS: desktop and mobile, legacy migration, score entry, BAS file import and filters, and persistence after SQLite restart');
  console.log('PASS: cover download is the only local data action; B30 exports only PNG, using the bound LXNS nickname or the unbound fallback');
  console.log('PASS: LXNS token binding, score sync and JSON import of all five chart difficulties, including ULT 15.0 with its release date');
  console.log('PASS: song details card heights and badge widths match, with aligned rows and no overflow down to 320px');
  console.log('PASS: difficulty-specific level options, stale filter reset and current 15+ constants on desktop and mobile');
  console.log('PASS: constant-table cover and score modes use the expected columns, open song details, and preserve filters and focus on desktop and mobile');
  console.log('PASS: title defaults, level groups sorted by constant, per-difficulty progress, official previews and cover overlay on desktop and mobile');
  console.log('PASS: cover download progress resumes on an open page, an existing image reloads from disk, and the PNG survives a service restart');
} finally {
  allowCoverDownload.resolve();
  try {
    await browser?.close();
  } finally {
    try { await running?.close(); } finally { await rm(dataDirectory, { recursive: true, force: true }); }
  }
}

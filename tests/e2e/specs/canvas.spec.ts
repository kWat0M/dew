// 操作画面の改訂(2026-10-16): ウィンドウ操作モード、複数選択、最小化・最大化、タスクバー、並べ替え
import { join } from 'node:path';
import { type Page } from '@playwright/test';
import { copyCsv, current, expect, start, test } from '../lib/dew';
import { openCsv } from '../lib/csv';

const FILES = ['h264_aac.mp4', 'image.jpg', 'image.png', 'mp4v.mp4'];

/** Home で4つを Space で選び、Enter でまとめて開く。2x2 のタイル(1 2 / 3 4) */
async function openFour(page: Page) {
  for (const name of FILES) {
    await current(page).getByRole('option', { name }).click();
    await page.keyboard.press(' ');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-window')).toHaveCount(4);
}

const win = (page: Page, name: string) => page.getByTestId('player-window').and(page.getByLabel(name, { exact: true }));
const focusedName = (page: Page) => page.locator('[data-testid="player-window"][data-focused="true"]').getAttribute('aria-label');
const paused = (page: Page, name: string) => win(page, name).locator('video').evaluate((v: HTMLVideoElement) => v.paused);
const taskbar = (page: Page) => page.getByTestId('taskbar').getByRole('tab');

test('ウィンドウ操作モードは q で抜けるまで続き、1打鍵ずつ操作できる', async ({ page, dew }) => {
  await start(page, dew);
  await openFour(page);
  expect(await focusedName(page)).toBe('mp4v.mp4');

  await page.keyboard.press('w');
  await expect(page.getByTestId('window-mode')).toBeVisible();
  for (const [key, name] of [['k', 'image.jpg'], ['h', 'h264_aac.mp4'], ['j', 'image.png'], ['l', 'mp4v.mp4'], ['1', 'h264_aac.mp4']]) {
    await page.keyboard.press(key!);
    expect(await focusedName(page)).toBe(name);
  }
  await page.keyboard.press('q');
  await expect(page.getByTestId('window-mode')).toBeHidden();
  // 抜けた後は、i で操作モードに入ってから k で再生 / 一時停止(ノーマルモードの k はフォーカスの移動。ADR 0030)
  await expect.poll(() => paused(page, 'h264_aac.mp4')).toBe(false);
  await page.keyboard.press('i');
  await page.keyboard.press('k');
  await expect.poll(() => paused(page, 'h264_aac.mp4')).toBe(true);
  expect(await focusedName(page)).toBe('h264_aac.mp4');
});

test('選んだ全ウィンドウに再生のキーが効き、X で全部閉じる', async ({ page, dew }) => {
  await start(page, dew);
  await openFour(page);
  await expect.poll(() => paused(page, 'mp4v.mp4')).toBe(false);

  // 開いた直後の操作モードを抜けてから、w で選ぶ
  await page.keyboard.press('Escape');
  await page.keyboard.press('w');
  await page.keyboard.press('1');
  await page.keyboard.press(' ');
  await page.keyboard.press('4');
  await page.keyboard.press(' ');
  await page.keyboard.press('q');
  await expect(page.locator('[data-testid="player-window"][data-selected="true"]')).toHaveCount(2);

  // i で、選んだ同じ種類(動画)のウィンドウがまとめて操作モードに入る
  await page.keyboard.press('i');
  await expect(page.locator('[data-testid="player-window"][data-op="true"]')).toHaveCount(2);
  await page.keyboard.press('k');
  await expect.poll(() => paused(page, 'h264_aac.mp4')).toBe(true);
  await expect.poll(() => paused(page, 'mp4v.mp4')).toBe(true);

  // マウスのチェックボックスでも選べる。a で全選択 / 解除
  await win(page, 'image.png').getByRole('checkbox').click();
  await expect(page.locator('[data-testid="player-window"][data-selected="true"]')).toHaveCount(3);
  await page.keyboard.press('w');
  await page.keyboard.press('a');
  await expect(page.locator('[data-testid="player-window"][data-selected="true"]')).toHaveCount(4);
  await page.keyboard.press('a');
  await expect(page.locator('[data-testid="player-window"][data-selected="true"]')).toHaveCount(0);

  await page.keyboard.press('X');
  await expect(page.getByTestId('player-window')).toHaveCount(0);
});

test('最小化したウィンドウはタスクバーから戻り、最大化は元の位置に戻せる', async ({ page, dew }) => {
  await start(page, dew);
  await openFour(page);
  const first = win(page, 'h264_aac.mp4');
  const before = await first.boundingBox();

  await first.getByRole('button', { name: '最小化' }).click();
  await expect(first).toBeHidden();
  await expect(win(page, 'image.jpg')).toBeVisible();
  await taskbar(page).filter({ hasText: 'h264_aac.mp4' }).click();
  await expect(first).toBeVisible();
  expect(await focusedName(page)).toBe('h264_aac.mp4');
  // フォーカス中のタブを押すと最小化する(Windows のタスクバーと同じ)
  await taskbar(page).filter({ hasText: 'h264_aac.mp4' }).click();
  await expect(first).toBeHidden();
  await taskbar(page).filter({ hasText: 'h264_aac.mp4' }).click();

  await first.getByRole('button', { name: '最大化' }).click();
  const area = await page.getByTestId('canvas-area').boundingBox();
  const max = await first.boundingBox();
  expect(max!.width).toBeGreaterThan(area!.width - 4);
  await first.getByRole('button', { name: '元に戻す' }).click();
  expect(await first.boundingBox()).toEqual(before);
});

// 最大化して操作モードのまま Home から開いたものは、隠れずに最大化して出し、操作モードで始まる(2026-12-16)
test('最大化中に Home から開いたファイルは、最大化して出して操作モードにする', async ({ page, dew }) => {
  await start(page, dew);
  for (const name of ['image.jpg', 'image.png']) {
    await current(page).getByRole('option', { name }).click();
    await page.keyboard.press(' ');
  }
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-window')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  await page.keyboard.press('i');
  await expect(win(page, 'image.png')).toHaveClass(/op-mode/);
  await page.keyboard.press('Tab');
  await current(page).getByRole('option', { name: 'mp4v.mp4' }).click();
  await page.keyboard.press('Enter');
  const opened = win(page, 'mp4v.mp4');
  await expect(opened).toHaveClass(/maximized/);
  await expect(opened).toHaveClass(/op-mode/);
  await expect(win(page, 'image.png')).not.toHaveClass(/maximized/);
  const area = (await page.getByTestId('canvas-area').boundingBox())!;
  expect((await opened.boundingBox())!.width).toBeGreaterThan(area.width - 4);
  // 操作モードのキーは開いたウィンドウに効く(k で一時停止)
  await expect.poll(() => paused(page, 'mp4v.mp4')).toBe(false);
  await page.keyboard.press('k');
  await expect.poll(() => paused(page, 'mp4v.mp4')).toBe(true);
});

test('ノーマルモードの m でフォーカス中のウィンドウを最小化する(操作モードの m はミュートのまま)', async ({ page, dew }) => {
  await start(page, dew);
  await openFour(page);
  const muted = (name: string) => win(page, name).locator('video').evaluate((v: HTMLVideoElement) => v.muted);

  // 操作モードの m はこのウィンドウのミュート。全体のミュート(キャンバスに入るとオン)を解いてから確かめる
  await page.getByTestId('global-mute').click();
  await expect.poll(() => muted('mp4v.mp4')).toBe(false);
  await page.keyboard.press('i');
  await expect(win(page, 'mp4v.mp4')).toHaveAttribute('data-op', 'true');
  await page.keyboard.press('m');
  await expect.poll(() => muted('mp4v.mp4')).toBe(true);
  await expect(win(page, 'mp4v.mp4')).toBeVisible();

  // ノーマルモードの m は最小化。フォーカスは表示中の別のウィンドウへ移る
  await page.keyboard.press('Escape');
  await page.keyboard.press('m');
  await expect(win(page, 'mp4v.mp4')).toBeHidden();
  await expect(taskbar(page).filter({ hasText: 'mp4v.mp4' })).toBeVisible();
  expect(await focusedName(page)).toBe('image.png');
  await page.keyboard.press('m');
  await expect(win(page, 'image.png')).toBeHidden();
  await expect(page.locator('[data-testid="player-window"]:visible')).toHaveCount(2);

  // 最大化中(最大画面モード)の m は、今のページを最小化して次のページを出す(21.2)。f でタイルに戻ると、最大化は解ける
  await page.keyboard.press('f');
  await page.keyboard.press('m');
  await expect(page.locator('[data-testid="player-window"]:visible')).toHaveCount(1);
  await expect(page.locator('[data-testid="player-window"]:visible')).toHaveClass(/maximized/);
  await page.keyboard.press('f');
  await expect(page.locator('[data-testid="player-window"]:visible')).toHaveCount(1);
  await taskbar(page).filter({ hasText: 'mp4v.mp4' }).click();
  const area = await page.getByTestId('canvas-area').boundingBox();
  expect((await win(page, 'mp4v.mp4').boundingBox())!.width).toBeLessThan(area!.width - 4);
});

test('タイル配置でタイトルバーをドラッグすると並び順と番号が入れ替わる', async ({ page, dew }) => {
  await start(page, dew);
  await openFour(page);
  const from = await win(page, 'h264_aac.mp4').getByTestId('window-title').boundingBox();
  const to = await win(page, 'mp4v.mp4').boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(taskbar(page)).toHaveText([/1.*mp4v\.mp4/, /2.*image\.jpg/, /3.*image\.png/, /4.*h264_aac\.mp4/]);

  // 配置の切替は操作パネルの設定のチェックボックスでもできる(21.1)
  await page.getByRole('button', { name: '設定 / 操作パネル' }).click();
  const free = page.getByTestId('ops-panel').getByRole('checkbox', { name: /^自由配置/ });
  await expect(free).not.toBeChecked();
  await free.check();
  await expect(page.getByTestId('canvas-area')).toHaveClass(/free/);
  const sync = page.getByTestId('ops-panel').getByRole('checkbox', { name: /^同期再生\(/ });
  await sync.check();
  await expect(page.getByTestId('sync-indicator')).toBeVisible();
  await sync.uncheck();
  await expect(page.getByTestId('sync-indicator')).toBeHidden();
});

test('キャンバスのバーの並び: 全体ミュート・スライド・スクリーンショット・履歴・キー一覧・操作パネル・停止(同期・配置のボタンはない)', async ({ page, dew }) => {
  await start(page, dew);
  await openFour(page);
  const bar = page.locator('.canvas-bar');
  const x = async (name: string) => (await bar.getByRole('button', { name, exact: true }).boundingBox())!.x;
  const order = ['ミュートを解除', 'スライドモード', 'スクリーンショット', '履歴', 'キー一覧', '設定 / 操作パネル', 'サーバを停止'];
  const xs = await Promise.all(order.map(x));
  expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  for (const name of ['同期再生', 'タイル配置', '自由配置']) await expect(bar.getByRole('button', { name })).toHaveCount(0);
});

// CSV の見出し・行番号は前に貼り付く(z-index)。ウィンドウの中だけで重なり、最大化した隣のウィンドウの上に残らない
test('CSV と並べたウィンドウを最大化すると、CSV の見出しと行番号は隠れる', async ({ page, dew }) => {
  copyCsv(dew, ['wide.csv']);
  await start(page, dew);
  const csv = await openCsv(page, dew, 'wide.csv');
  dew.run([join(dew.root, 'image.png')]);
  const image = page.locator('section.window').and(page.getByLabel('image.png', { exact: true }));
  await expect(image).toBeVisible();
  const head = (await csv.locator('[role="columnheader"]').first().boundingBox())!;
  const rownum = (await csv.locator('[role="row"][data-row="2"]').locator('.csv-rownum').boundingBox())!;
  await image.getByRole('button', { name: '最大化' }).click();
  await expect(image).toHaveClass(/maximized/);
  const owner = (x: number, y: number) => page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('section.window')?.getAttribute('aria-label') ?? null, [x, y]);
  for (const b of [head, rownum]) expect(await owner(b.x + b.width / 2, b.y + b.height / 2)).toBe('image.png');
});

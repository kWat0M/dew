// 20章: ウィンドウの名前・ウィンドウのセット・画像のコピーと保存(プレゼンの準備に使う)
import { cpSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Download, Page } from '@playwright/test';
import { copyCsv, copyMd, current, expect, start, test } from '../lib/dew';
import { openCsv } from '../lib/csv';

test.describe.configure({ timeout: 60_000 });

const snackbar = (page: Page) => page.getByRole('status');
const windows = (page: Page) => page.locator('section.window');
const win = (page: Page, name: string) => page.locator('section.window').and(page.getByLabel(name, { exact: true }));
const taskbar = (page: Page) => page.getByTestId('taskbar').getByRole('tab');
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'ウィンドウの名前' });

/** Home で選んでまとめて開く(c なら比較ウィンドウ) */
async function openTogether(page: Page, names: string[], key: 'Enter' | 'c' = 'Enter') {
  for (const name of names) {
    await current(page).getByRole('option', { name, exact: true }).click();
    await page.keyboard.press(' ');
  }
  await page.keyboard.press(key);
}

/** ファイルの選択画面を横取りしておく(キーで開くと、待ち始める前に開いてしまうことがあるため) */
async function startWithChooser(page: Page, dew: Parameters<typeof start>[1]) {
  page.on('filechooser', () => {});
  await start(page, dew);
}

async function downloadBy(page: Page, key: string): Promise<{ download: Download; data: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(key)]);
  return { download, data: readFileSync((await download.path())!) };
}

/** ウィンドウの画像を読み込み終えるまで待つ */
async function loaded(page: Page, n: number) {
  await expect
    .poll(() => page.locator('section.window img').evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0).length))
    .toBeGreaterThanOrEqual(n);
}

/** PNG の幅と高さ(IHDR) */
const pngSize = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

/** PNG の画素で、RGB の最大値 */
async function maxChannel(page: Page, png: Buffer) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let max = 0;
    for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i]!, d[i + 1]!, d[i + 2]!);
    return max;
  }, png.toString('base64'));
}

// 20.1: 名前はウィンドウだけのもの。ファイル名は変えず、閉じると消える
test('n でウィンドウの名前を変え、空にすると元に戻り、閉じると消える', async ({ page, dew }) => {
  await start(page, dew);
  await openTogether(page, ['image.png', 'image.jpg']);
  await expect(windows(page)).toHaveCount(2);
  await page.keyboard.press('Escape');

  await page.keyboard.press('n');
  await expect(nameBox(page)).toHaveValue('image.jpg');
  await nameBox(page).fill('改善後');
  await nameBox(page).press('Enter');
  await expect(win(page, '改善後').getByTestId('window-title')).toContainText('改善後');
  await expect(taskbar(page).nth(1)).toContainText('改善後');
  expect(readFileSync(join(dew.root, 'image.jpg')).length).toBeGreaterThan(0);

  // ウィンドウ操作モードの n でも変えられる。空にすると元の名前に戻る
  await page.keyboard.press('w');
  await page.keyboard.press('n');
  await expect(nameBox(page)).toHaveValue('改善後');
  await nameBox(page).fill('');
  await nameBox(page).press('Enter');
  await expect(win(page, 'image.jpg')).toBeVisible();

  // 閉じて開き直すと、付けた名前は残らない
  await page.keyboard.press('n');
  await nameBox(page).fill('一時的な名前');
  await nameBox(page).press('Enter');
  await expect(win(page, '一時的な名前')).toBeVisible();
  await page.keyboard.press('w');
  await page.keyboard.press('x');
  await page.keyboard.press('q');
  await expect(windows(page)).toHaveCount(1);
  await page.keyboard.press('Tab');
  await current(page).getByRole('option', { name: 'image.jpg', exact: true }).click();
  await page.keyboard.press('Enter');
  await expect(win(page, 'image.jpg')).toBeVisible();
});

// 20.2: 書き出したセットを読み込むと、開いていたファイル・付けた名前・並び・比較の表示・配置が戻る
test('E で書き出したセットを O と ドラッグ&ドロップで読み込み直す', async ({ page, dew }) => {
  await startWithChooser(page, dew);
  await openTogether(page, ['image.png', 'image.jpg'], 'c');
  await expect(page.getByTestId('compare-window')).toBeVisible();
  await page.getByRole('radio', { name: '差分' }).click();
  await page.keyboard.press('Tab');
  await openTogether(page, ['h264_aac.mp4']);
  await expect(windows(page)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await nameBox(page).fill('元の動画');
  await nameBox(page).press('Enter');
  // 自由配置にして、比較ウィンドウを最小化する
  await page.getByRole('button', { name: 'タイル配置' }).click();
  await page.getByTestId('compare-window').getByRole('button', { name: '最小化' }).click();

  const { download, data } = await downloadBy(page, 'E');
  expect(download.suggestedFilename()).toMatch(/^dew-canvas-\d{8}-\d{6}\.json$/);
  await expect(snackbar(page)).toContainText('ウィンドウ 2 個のセットを書き出しました');
  const set = JSON.parse(data.toString('utf8'));
  expect(set).toMatchObject({ format: 'dew-canvas', version: 1, layout: 'free', focused: 1 });
  expect(set.windows[0]).toMatchObject({ compareMode: 'diff', minimized: true });
  expect(set.windows[0].members.map((m: { path: string }) => m.path)).toEqual([join(dew.root, 'image.png'), join(dew.root, 'image.jpg')]);
  expect(set.windows[1]).toMatchObject({ path: join(dew.root, 'h264_aac.mp4'), media: 'video', title: '元の動画' });
  expect(set.windows[1].rect.w).toBeGreaterThan(0);

  // 全部閉じてから O で読み込む
  await page.keyboard.press('w');
  await page.keyboard.press('X');
  await expect(windows(page)).toHaveCount(0);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('O')]);
  await chooser.setFiles(await download.path());
  await expect(snackbar(page)).toContainText('ウィンドウ 2 個のセットを読み込みました');
  await expect(taskbar(page)).toHaveText([/1.*image\.png.*image\.jpg/, /2.*元の動画/]);
  await expect(page.getByTestId('compare-window')).toBeHidden();
  await expect(win(page, '元の動画')).toBeVisible();
  await expect(page.getByRole('button', { name: '自由配置' })).toBeVisible();
  await taskbar(page).first().click();
  await expect(page.getByRole('radio', { name: '差分' })).toHaveAttribute('aria-checked', 'true');

  // 見つからないファイルは開かずに知らせる。比較は2つ未満になれば開かない。キャンバスに落としても読み込める
  rmSync(join(dew.root, 'image.jpg'));
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'set.json', { type: 'application/json' }));
    for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, data.toString('utf8'));
  await expect(snackbar(page)).toContainText('ウィンドウ 1 個のセットを読み込みました');
  await expect(snackbar(page)).toContainText('見つからないファイルのウィンドウは開きませんでした: image.jpg');
  await expect(taskbar(page)).toHaveText([/1.*元の動画/]);

  // ほかのファイルを落としたときは、読み込まずに知らせる
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'x.txt', { type: 'text/plain' }));
    for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await expect(snackbar(page)).toContainText('キャンバスに置けるのは、書き出したウィンドウのセット(JSON)1つだけです');
});

// 20.2: ページを読み直しても、直前のキャンバスが戻る
test('ページを読み直すと、直前のキャンバスのウィンドウと名前が戻る', async ({ page, dew }) => {
  await start(page, dew);
  await openTogether(page, ['image.png', 'image.jpg']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await nameBox(page).fill('スライド1');
  await nameBox(page).press('Enter');
  await expect(win(page, 'スライド1')).toBeVisible();

  await page.reload();
  await expect(snackbar(page)).toContainText('前回のキャンバス(ウィンドウ 2 個)を戻しました');
  await expect(taskbar(page)).toHaveText([/1.*image\.png/, /2.*スライド1/]);
  await expect(page.locator('section.window[data-focused="true"]')).toHaveAttribute('aria-label', 'スライド1');

  // 全部閉じてから読み直すと、空のまま
  await expect(async () => {
    await page.keyboard.press('Shift');
    await expect(page.getByTestId('start-overlay')).toBeHidden({ timeout: 500 });
  }).toPass();
  await page.keyboard.press('w');
  await page.keyboard.press('X');
  await expect(windows(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('start-overlay')).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(windows(page)).toHaveCount(0);
});

// 20.3: 表示しているとおりの画像にする(比較の差分も、そのまま)
test('p でウィンドウを、P でキャンバス全体を PNG で保存する', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'twin.png'));
  await start(page, dew);
  await openTogether(page, ['image.png', 'twin.png'], 'c');
  await page.getByRole('radio', { name: '差分' }).click();
  await page.keyboard.press('Escape');
  await loaded(page, 2);
  // 同じ画像の差分は真っ黒
  const diff = await downloadBy(page, 'p');
  expect(diff.download.suggestedFilename()).toMatch(/^image\.png_twin\.png.*-\d{8}-\d{6}\.png$|^.+-\d{8}-\d{6}\.png$/);
  expect(await maxChannel(page, diff.data)).toBeLessThanOrEqual(2);
  // 並べる表示なら、黒ではない
  await page.getByRole('radio', { name: '並べる' }).click();
  await page.keyboard.press('Escape');
  const side = await downloadBy(page, 'p');
  expect(await maxChannel(page, side.data)).toBeGreaterThan(50);

  // 画像のウィンドウ: 縦横比は元の画像と同じ
  await page.keyboard.press('Tab');
  await openTogether(page, ['image.jpg']);
  await page.keyboard.press('Escape');
  await loaded(page, 3);
  const natural = await win(page, 'image.jpg').locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth / i.naturalHeight);
  const one = await downloadBy(page, 'p');
  expect(one.download.suggestedFilename()).toMatch(/^image-\d{8}-\d{6}\.png$/);
  const s = pngSize(one.data);
  expect(Math.abs(s.w / s.h - natural)).toBeLessThan(0.02);
  await expect(snackbar(page)).toContainText(`${one.download.suggestedFilename()} を保存しました`);

  // 動画のウィンドウ: 表示中のフレーム
  await page.keyboard.press('Tab');
  await openTogether(page, ['h264_aac.mp4']);
  await expect.poll(() => win(page, 'h264_aac.mp4').locator('video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Escape');
  const video = await downloadBy(page, 'p');
  const vs = pngSize(video.data);
  expect(Math.abs(vs.w / vs.h - 16 / 9)).toBeLessThan(0.02);
  expect(await maxChannel(page, video.data)).toBeGreaterThan(50);

  // キャンバス全体: キャンバスの大きさの2倍で、画面と同じ並び
  const area = (await page.getByTestId('canvas-area').boundingBox())!;
  const all = await downloadBy(page, 'P');
  expect(all.download.suggestedFilename()).toMatch(/^dew-canvas-\d{8}-\d{6}\.png$/);
  const a = pngSize(all.data);
  expect(Math.abs(a.w - area.width * 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(a.h - area.height * 2)).toBeLessThanOrEqual(2);
});

// 20.3: クリップボードへ画像を入れる。CSV は見えている範囲を表としても入れられる。Markdown・CSV も画像にできる
test('y で画像をコピーし、CSV は T で表としてコピーする', async ({ page, dew, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  copyCsv(dew, ['wide.csv']);
  const md = copyMd(dew);
  await start(page, dew);
  await openTogether(page, ['image.png']);
  await page.keyboard.press('Escape');
  await loaded(page, 1);
  await page.keyboard.press('y');
  await expect(snackbar(page)).toContainText('「image.png」を画像としてコピーしました');
  if (browserName === 'chromium') expect(await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types)).toContain('image/png');
  await page.keyboard.press('Y');
  await expect(snackbar(page)).toContainText('キャンバス全体を画像としてコピーしました');

  // CSV: 開いた直後は操作モード。T で見えている範囲を表として
  const csv = await openCsv(page, dew, 'wide.csv');
  await page.keyboard.press('T');
  await expect(snackbar(page)).toContainText(/見えている \d+ 行 × \d+ 列を表としてコピーしました/);
  if (browserName === 'chromium') {
    const text = await page.evaluate(() => navigator.clipboard.readText());
    const lines = text.split('\n');
    expect(lines[0]!.startsWith('c1\tc2\tc3')).toBe(true);
    expect(lines[1]!.startsWith('r1c1\tr1c2')).toBe(true);
    const html = await page.evaluate(async () => (await (await navigator.clipboard.read())[0]!.getType('text/html')).text());
    expect(html).toContain('<th>c1</th>');
  }
  // CSV の画像は、見えている範囲の2倍の大きさ
  await page.keyboard.press('Escape');
  const grid = await csv.getByTestId('csv-grid').evaluate((e) => ({ w: e.clientWidth, h: e.clientHeight }));
  const csvPng = (await downloadBy(page, 'p')).data;
  const shot = pngSize(csvPng);
  expect(shot).toEqual({ w: grid.w * 2, h: grid.h * 2 });

  // Markdown も、見えている範囲を画像にする
  dew.run([join(md, 'a.md')]);
  const doc = page.getByTestId('document-window');
  await expect(doc).toContainText('A の段落 1');
  await page.keyboard.press('Escape');
  const scroll = await doc.locator('.doc-scroll').evaluate((e) => ({ w: e.clientWidth, h: e.clientHeight }));
  const mdShot = await downloadBy(page, 'p');
  expect(pngSize(mdShot.data)).toEqual({ w: scroll.w * 2, h: scroll.h * 2 });
  expect(await maxChannel(page, mdShot.data)).toBeGreaterThan(50);
  // スクロールした位置のまま描く
  await doc.locator('.doc-scroll').evaluate((e) => e.scrollTo(0, 150));
  const scrolled = await downloadBy(page, 'p');
  expect(scrolled.data.equals(mdShot.data)).toBe(false);
});

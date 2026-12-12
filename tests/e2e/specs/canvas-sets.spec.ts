// 20章: ウィンドウの名前・ウィンドウのセット・画像のコピーと保存(プレゼンの準備に使う)
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Download, Locator, Page } from '@playwright/test';
import { copyCsv, copyMd, current, expect, start, test } from '../lib/dew';
import { openCsv } from '../lib/csv';

test.describe.configure({ timeout: 90_000 });

const snackbar = (page: Page) => page.getByRole('status');
const windows = (page: Page) => page.locator('section.window');
const win = (page: Page, name: string) => page.locator('section.window').and(page.getByLabel(name, { exact: true }));
const taskbar = (page: Page) => page.getByTestId('taskbar').getByRole('tab');
const nameBox = (page: Page) => page.getByRole('textbox', { name: 'ウィンドウの名前' });
const saveDialog = (page: Page) => page.getByRole('dialog', { name: /画像を保存|ウィンドウのセットを書き出す/ });
const openDialog = (page: Page) => page.getByRole('dialog', { name: 'ウィンドウのセットを読み込む' });
const windowMode = (page: Page) => page.getByTestId('window-mode');
const shotBar = (page: Page) => page.getByTestId('shot-bar');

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

/** 保存先を選ぶ画面で「このパソコン」を選んで保存し、ダウンロードしたものを返す */
async function saveLocal(page: Page): Promise<{ download: Download; data: Buffer }> {
  await expect(saveDialog(page)).toBeVisible();
  await saveDialog(page).getByRole('button', { name: 'このパソコン' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), saveDialog(page).getByRole('button', { name: '保存', exact: true }).click()]);
  await expect(saveDialog(page)).toBeHidden();
  return { download, data: readFileSync((await download.path())!) };
}

/** スクリーンショットモードで、範囲のキーを押して(Enter で)撮り、このパソコンに保存する */
async function shoot(page: Page, scope: 'a' | 'w' | 'v') {
  await page.keyboard.press('p');
  await expect(shotBar(page)).toBeVisible();
  await page.keyboard.press(scope);
  if (scope !== 'a') await page.keyboard.press('Enter');
  await expect(shotBar(page)).toBeHidden();
  return saveLocal(page);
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

/** PNG の、上から skip 画素より下で暗い画素の数(文字が描けているか) */
async function darkPixels(page: Page, png: Buffer, skip = 0) {
  return page.evaluate(
    async ([b64, skip]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, Number(skip), c.width, c.height - Number(skip)).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! < 128 && d[i + 1]! < 128 && d[i + 2]! < 128) n++;
      return n;
    },
    [png.toString('base64'), skip] as const,
  );
}

/** ファイルをキャンバスに落とす(dragover で受け付けるか(dropEffect)も返す) */
async function dropFile(page: Page, text: string, name: string) {
  return page.evaluate(
    ([text, name]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text!], name!, { type: name!.endsWith('.json') ? 'application/json' : 'text/plain' }));
      // 作った DataTransfer への dropEffect の書き込みは Chrome では残らないので、書き込まれた値を覚える
      let effect = 'none';
      Object.defineProperty(dt, 'dropEffect', { get: () => effect, set: (v: string) => void (effect = v) });
      document.body.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
      const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true });
      document.body.dispatchEvent(over);
      const accepted = over.defaultPrevented && effect === 'copy';
      document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      return accepted;
    },
    [text, name],
  );
}

// 20.1: 名前はウィンドウだけのもの。ウィンドウ操作モードの n か、タイトルバーの名前のダブルクリックで変える
test('w n とタイトルバーの名前のダブルクリックで名前を変え、空にすると元に戻り、閉じると消える', async ({ page, dew }) => {
  await start(page, dew);
  await openTogether(page, ['image.png', 'image.jpg']);
  await expect(windows(page)).toHaveCount(2);
  await page.keyboard.press('Escape');

  // ノーマルモードの n では変えない
  await page.keyboard.press('n');
  await expect(nameBox(page)).toHaveCount(0);

  await page.keyboard.press('w');
  await page.keyboard.press('n');
  await expect(nameBox(page)).toHaveValue('image.jpg');
  await nameBox(page).fill('改善後');
  await nameBox(page).press('Enter');
  await expect(win(page, '改善後').getByTestId('window-title')).toContainText('改善後');
  // 名前を変えたあとも、ウィンドウ操作モードのまま(q で抜ける)
  await expect(windowMode(page)).toBeVisible();
  await page.keyboard.press('q');
  await expect(windowMode(page)).toBeHidden();
  await expect(taskbar(page).nth(1)).toContainText('改善後');
  expect(readFileSync(join(dew.root, 'image.jpg')).length).toBeGreaterThan(0);

  // 名前の文字をダブルクリックしても変えられる。Esc で取り消す
  await win(page, '改善後').locator('.window-name').dblclick();
  await expect(nameBox(page)).toHaveValue('改善後');
  await nameBox(page).fill('取り消す名前');
  await nameBox(page).press('Escape');
  await expect(nameBox(page)).toHaveCount(0);
  await expect(win(page, '改善後')).toBeVisible();
  // バーの名前のない所のダブルクリックは、名前の変更ではなく最大化
  await win(page, '改善後').locator('.window-title-space').dblclick();
  await expect(nameBox(page)).toHaveCount(0);
  await expect(win(page, '改善後')).toHaveClass(/maximized/);
  await win(page, '改善後').locator('.window-title-space').dblclick();

  // 空にすると元の名前に戻る
  await win(page, '改善後').locator('.window-name').dblclick();
  await nameBox(page).fill('');
  await nameBox(page).press('Enter');
  await expect(win(page, 'image.jpg')).toBeVisible();

  // 閉じて開き直すと、付けた名前は残らない
  await page.keyboard.press('w');
  await page.keyboard.press('n');
  await nameBox(page).fill('一時的な名前');
  await nameBox(page).press('Enter');
  await expect(win(page, '一時的な名前')).toBeVisible();
  await page.keyboard.press('x');
  await page.keyboard.press('q');
  await expect(windows(page)).toHaveCount(1);
  await page.keyboard.press('Tab');
  await current(page).getByRole('option', { name: 'image.jpg', exact: true }).click();
  await page.keyboard.press('Enter');
  await expect(win(page, 'image.jpg')).toBeVisible();
});

// 20.2: 書き出したセットを読み込むと、開いていたファイル・付けた名前・並び・比較の表示・配置が戻る
test('w E で書き出したセットを w O と ドラッグ&ドロップで読み込み直す', async ({ page, dew }) => {
  await startWithChooser(page, dew);
  await openTogether(page, ['image.png', 'image.jpg'], 'c');
  await expect(page.getByTestId('compare-window')).toBeVisible();
  await page.getByRole('radio', { name: '差分' }).click();
  await page.keyboard.press('Tab');
  await openTogether(page, ['h264_aac.mp4']);
  await expect(windows(page)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('w');
  await page.keyboard.press('n');
  await nameBox(page).fill('元の動画');
  await nameBox(page).press('Enter');
  await page.keyboard.press('q');
  // 自由配置にして、比較ウィンドウを最小化する
  await page.keyboard.press('w');
  await page.keyboard.press('t');
  await page.keyboard.press('q');
  await page.getByTestId('compare-window').getByRole('button', { name: '最小化' }).click();

  // ノーマルモードの E では書き出さない
  await page.keyboard.press('E');
  await expect(saveDialog(page)).toHaveCount(0);
  await page.keyboard.press('w');
  await page.keyboard.press('E');
  const { download, data } = await saveLocal(page);
  expect(download.suggestedFilename()).toMatch(/^dew-canvas-\d{8}-\d{6}\.json$/);
  await expect(snackbar(page)).toContainText('ウィンドウ 2 個のセットを書き出しました');
  await expect(snackbar(page)).toContainText('をダウンロードしました');
  const set = JSON.parse(data.toString('utf8'));
  // 先頭に dew のセットであることを示す印
  expect(Object.keys(set).slice(0, 2)).toEqual(['format', 'version']);
  expect(set).toMatchObject({ format: 'dew-canvas', version: 1, layout: 'free', focused: 1 });
  expect(set.windows[0]).toMatchObject({ compareMode: 'diff', minimized: true });
  expect(set.windows[0].members.map((m: { path: string }) => m.path)).toEqual([join(dew.root, 'image.png'), join(dew.root, 'image.jpg')]);
  expect(set.windows[1]).toMatchObject({ path: join(dew.root, 'h264_aac.mp4'), media: 'video', title: '元の動画' });
  expect(set.windows[1].rect.w).toBeGreaterThan(0);

  // 書き出したあともウィンドウ操作モードのまま。全部閉じてから w O で読み込む
  await expect(windowMode(page)).toBeVisible();
  await page.keyboard.press('X');
  await expect(windows(page)).toHaveCount(0);
  await page.keyboard.press('O');
  await expect(openDialog(page)).toHaveCount(0);
  await page.keyboard.press('w');
  await page.keyboard.press('O');
  // 読み込み元を選ぶ画面: 「ファイルを選ぶ」を選んでいて、Enter で選ぶ画面が開く
  await expect(openDialog(page).getByRole('button', { name: 'ファイルを選ぶ' })).toBeFocused();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await expect(openDialog(page)).toBeHidden();
  await chooser.setFiles(await download.path());
  await expect(snackbar(page)).toContainText('ウィンドウ 2 個のセットを読み込みました');
  await expect(taskbar(page)).toHaveText([/1.*image\.png.*image\.jpg/, /2.*元の動画/]);
  await expect(page.getByTestId('compare-window')).toBeHidden();
  await expect(win(page, '元の動画')).toBeVisible();
  await expect(page.getByTestId('canvas-area')).toHaveClass(/free/);
  await taskbar(page).first().click();
  await expect(page.getByRole('radio', { name: '差分' })).toHaveAttribute('aria-checked', 'true');

  // 見つからないファイルは開かずに知らせる。比較は2つ未満になれば開かない。キャンバスに落としても読み込める
  // (ドラッグ中にブラウザへ「置ける」と答える。'none' だとブラウザは drop を送らない)
  rmSync(join(dew.root, 'image.jpg'));
  expect(await dropFile(page, data.toString('utf8'), 'set.json')).toBe(true);
  await expect(snackbar(page)).toContainText('ウィンドウ 1 個のセットを読み込みました');
  await expect(snackbar(page)).toContainText('見つからないファイルのウィンドウは開きませんでした: image.jpg');
  await expect(taskbar(page)).toHaveText([/1.*元の動画/]);

  // ほかのファイルや、dew のセットでない JSON は読み込まずに知らせる
  await dropFile(page, 'x', 'x.txt');
  await expect(snackbar(page)).toContainText('キャンバスに置けるのは、書き出したウィンドウのセット(JSON)1つだけです');
  await dropFile(page, '{"windows":[]}', 'other.json');
  await expect(snackbar(page)).toContainText('dew のウィンドウのセットではありません');
});

// 20.4: サーバー側に保存する。同じ名前があれば _1 を付ける。操作パネルのボタンでも書き出せる
test('セットと画像をサーバー側のディレクトリに保存し、同じ名前なら _1 を付ける', async ({ page, dew }) => {
  const out = join(dew.root, 'out');
  mkdirSync(out);
  await start(page, dew);
  await openTogether(page, ['image.png']);
  await page.keyboard.press('Escape');
  await loaded(page, 1);

  // 操作パネルの一番上のボタンで書き出す
  await page.getByRole('button', { name: '設定 / 操作パネル' }).click();
  await page.getByTestId('ops-actions').getByRole('button', { name: 'エクスポート' }).click();
  await expect(saveDialog(page)).toBeVisible();
  await saveDialog(page).getByRole('button', { name: 'サーバー側' }).click();
  await saveDialog(page).getByLabel('保存先のディレクトリ').fill(out);
  await saveDialog(page).getByLabel('ファイル名').fill('slides.json');
  await saveDialog(page).getByLabel('ファイル名').press('Enter');
  await expect(saveDialog(page)).toBeHidden();
  await expect(snackbar(page)).toContainText(`サーバー側の ${join(out, 'slides.json')} に保存しました`);
  expect(JSON.parse(readFileSync(join(out, 'slides.json'), 'utf8')).format).toBe('dew-canvas');
  await page.getByRole('button', { name: '設定 / 操作パネル' }).click();
  await expect(page.getByTestId('ops-panel')).toBeHidden();

  // 次は前回の保存先(サーバー側・同じディレクトリ)から始まる。同じ名前なら _1
  await page.keyboard.press('w');
  await page.keyboard.press('E');
  await expect(saveDialog(page).getByLabel('保存先のディレクトリ')).toHaveValue(out);
  await saveDialog(page).getByLabel('ファイル名').fill('slides.json');
  await saveDialog(page).getByRole('button', { name: '保存', exact: true }).click();
  await expect(snackbar(page)).toContainText(`サーバー側の ${join(out, 'slides_1.json')} に保存しました`);
  expect(existsSync(join(out, 'slides_1.json'))).toBe(true);

  // 画像も同じ画面で保存する。ないディレクトリなら画面に出して開いたまま
  // (スクリーンショットモードは、バーで「ウィンドウ全体」を選んで Enter、フォーカス中のウィンドウで Enter)
  await page.keyboard.press('q');
  await page.keyboard.press('p');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(saveDialog(page)).toBeVisible();
  await expect(saveDialog(page).getByLabel('ファイル名')).toHaveValue(/^image-\d{8}-\d{6}\.png$/);
  await saveDialog(page).getByLabel('保存先のディレクトリ').fill(join(dew.root, 'nothing'));
  await saveDialog(page).getByLabel('ファイル名').fill('shot.png');
  await saveDialog(page).getByLabel('ファイル名').press('Enter');
  await expect(saveDialog(page).getByRole('alert')).toBeVisible();
  await saveDialog(page).getByLabel('保存先のディレクトリ').fill(out);
  await saveDialog(page).getByLabel('ファイル名').press('Enter');
  await expect(snackbar(page)).toContainText(`サーバー側の ${join(out, 'shot.png')} に保存しました`);
  const png = readFileSync(join(out, 'shot.png'));
  const natural = await win(page, 'image.png').locator('img').evaluate((i: HTMLImageElement) => ({ w: i.naturalWidth, h: i.naturalHeight }));
  expect(pngSize(png)).toEqual(natural);
});

// 20.4: 保存先・読み込み元の画面は、欄を hjkl で選んで Enter(CSV の小さな画面と同じ)。サーバー側のセットも読み込める
test('保存先・読み込み元の画面を hjkl で操作し、サーバー側のセットを読み込む', async ({ page, dew }) => {
  const out = join(dew.root, 'out');
  mkdirSync(out);
  writeFileSync(join(out, 'other.json'), '{"windows":[]}');
  await start(page, dew);
  await openTogether(page, ['image.png']);
  await page.keyboard.press('Escape');

  // 開いたときは「保存」を選んでいる。k で上の「サーバー側」へ移り、Enter で選ぶ
  await page.keyboard.press('w');
  await page.keyboard.press('E');
  const save = saveDialog(page);
  await expect(save.getByRole('button', { name: '保存', exact: true })).toBeFocused();
  await page.keyboard.press('k');
  await expect(save.getByRole('button', { name: 'サーバー側' })).toBeFocused();
  // キーの位置は内側の太い枠で示す(選んでいる方とは別に見える)
  await expect(save.getByRole('button', { name: 'サーバー側' })).toHaveCSS('box-shadow', /inset/);
  await expect(save.getByRole('button', { name: 'このパソコン' })).toHaveCSS('box-shadow', 'none');
  await page.keyboard.press('Enter');
  await expect(save.getByRole('button', { name: 'サーバー側' })).toHaveAttribute('aria-pressed', 'true');
  // j で欄へ。Enter で打てるようになり、Esc で欄に戻る(画面は閉じない)
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  const dirBox = save.getByRole('textbox', { name: '保存先のディレクトリ' });
  await expect(dirBox).toBeFocused();
  await dirBox.fill(out);
  await page.keyboard.press('Escape');
  await expect(save).toBeVisible();
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await save.getByRole('textbox', { name: 'ファイル名' }).fill('keys.json');
  await page.keyboard.press('Enter');
  await expect(snackbar(page)).toContainText(`サーバー側の ${join(out, 'keys.json')} に保存しました`);
  await expect(windowMode(page)).toBeVisible();

  // 全部閉じてから読み込む。サーバー側を選ぶと、前回の保存先の JSON が並び、新しいものを選んでいる
  await page.keyboard.press('X');
  await expect(windows(page)).toHaveCount(0);
  await page.keyboard.press('w');
  await page.keyboard.press('O');
  const open = openDialog(page);
  await expect(open.getByRole('button', { name: 'ファイルを選ぶ' })).toBeFocused();
  await page.keyboard.press('k');
  await expect(open.getByRole('button', { name: 'サーバー側' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(open.getByRole('button', { name: /keys\.json/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(open).toBeHidden();
  await expect(snackbar(page)).toContainText('ウィンドウ 1 個のセットを読み込みました');
  await expect(win(page, 'image.png')).toBeVisible();
  await expect(windowMode(page)).toBeVisible();

  // 次はサーバー側の同じディレクトリから。マウスで上のディレクトリへ移って戻れる。dew のセットでなければ画面に出す
  await page.keyboard.press('O');
  await expect(open.getByRole('button', { name: /keys\.json/ })).toBeFocused();
  await open.getByRole('button', { name: '上のディレクトリ' }).click();
  await open.getByRole('button', { name: 'out', exact: true }).click();
  await open.getByRole('button', { name: /other\.json/ }).click();
  await expect(open.getByRole('alert')).toContainText('dew のウィンドウのセットではありません');
  await page.keyboard.press('Escape');
  await expect(open).toBeHidden();
});

// 20.2: ページを読み直しても、直前のキャンバスが戻る
test('ページを読み直すと、直前のキャンバスのウィンドウと名前が戻る', async ({ page, dew }) => {
  await start(page, dew);
  await openTogether(page, ['image.png', 'image.jpg']);
  await page.keyboard.press('Escape');
  await page.keyboard.press('w');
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

// 20.3: スクリーンショットモード。表示範囲は表示しているとおり(比較の差分も)、ウィンドウ全体は元の画像の大きさ
test('p のスクリーンショットモードで、表示範囲・ウィンドウ全体・キャンバス全体を保存する', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'twin.png'));
  await start(page, dew);
  await openTogether(page, ['image.png', 'twin.png'], 'c');
  await page.getByRole('radio', { name: '差分' }).click();
  await page.keyboard.press('Escape');
  await loaded(page, 2);
  // 同じ画像の差分は真っ黒
  const diff = await shoot(page, 'v');
  expect(diff.download.suggestedFilename()).toMatch(/-\d{8}-\d{6}\.png$/);
  expect(await maxChannel(page, diff.data)).toBeLessThanOrEqual(2);
  // 並べる表示なら、黒ではない
  await page.getByRole('radio', { name: '並べる' }).click();
  await page.keyboard.press('Escape');
  const side = await shoot(page, 'v');
  expect(await maxChannel(page, side.data)).toBeGreaterThan(50);

  // 画像のウィンドウ: ウィンドウ全体は、元の画像の大きさのまま
  await page.keyboard.press('Tab');
  await openTogether(page, ['image.jpg']);
  await page.keyboard.press('Escape');
  await loaded(page, 3);
  const natural = await win(page, 'image.jpg').locator('img').evaluate((i: HTMLImageElement) => ({ w: i.naturalWidth, h: i.naturalHeight }));
  const one = await shoot(page, 'w');
  expect(one.download.suggestedFilename()).toMatch(/^image-\d{8}-\d{6}\.png$/);
  expect(pngSize(one.data)).toEqual(natural);
  await expect(snackbar(page)).toContainText(`${one.download.suggestedFilename()} をダウンロードしました`);

  // 動画のウィンドウ: 表示中のフレームを、動画の大きさのまま
  await page.keyboard.press('Tab');
  await openTogether(page, ['h264_aac.mp4']);
  const video = win(page, 'h264_aac.mp4').locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Escape');
  const size = await video.evaluate((v: HTMLVideoElement) => ({ w: v.videoWidth, h: v.videoHeight }));
  const frame = await shoot(page, 'w');
  expect(pngSize(frame.data)).toEqual(size);
  expect(await maxChannel(page, frame.data)).toBeGreaterThan(50);

  // キャンバス全体(a は選んだらすぐ撮る): キャンバスの大きさの2倍で、画面と同じ並び
  const area = (await page.getByTestId('canvas-area').boundingBox())!;
  const all = await shoot(page, 'a');
  expect(all.download.suggestedFilename()).toMatch(/^dew-canvas-\d{8}-\d{6}\.png$/);
  const a = pngSize(all.data);
  expect(Math.abs(a.w - area.width * 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(a.h - area.height * 2)).toBeLessThanOrEqual(2);

  // マウス: 上部のカメラのボタンで入り、ウィンドウをクリックして撮る。× で抜ける
  await page.getByRole('button', { name: 'スクリーンショット' }).click();
  await expect(shotBar(page)).toBeVisible();
  await shotBar(page).getByRole('button', { name: 'ウィンドウ全体' }).click();
  await shotBar(page).getByRole('button', { name: 'コピー' }).click();
  await shotBar(page).getByRole('button', { name: 'スクリーンショットをやめる' }).click();
  await expect(shotBar(page)).toBeHidden();
  await page.getByRole('button', { name: 'スクリーンショット' }).click();
  // 切り替えた保存 / コピーと範囲は覚えている
  await expect(shotBar(page).getByRole('button', { name: 'コピー' })).toHaveAttribute('aria-pressed', 'true');
  await expect(shotBar(page).getByRole('button', { name: 'ウィンドウ全体' })).toHaveAttribute('aria-pressed', 'true');
  const box = (await win(page, 'image.jpg').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(shotBar(page)).toBeHidden();
  await expect(snackbar(page)).toContainText('「image.jpg」を画像としてコピーしました');
});

// 20.3: スクリーンショットモードは、まず画面を暗くして上部のバーを h/l と Enter で操作する。撮る範囲を決めてから撮るものを hjkl で選ぶ
test('スクリーンショットモードは、バーを h/l で選んで Enter、範囲を決めてからウィンドウを選ぶ', async ({ page, dew, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await start(page, dew);
  await openTogether(page, ['image.png', 'image.jpg']);
  await page.keyboard.press('Escape');
  await loaded(page, 2);
  await page.keyboard.press('p');
  const bar = shotBar(page);
  const at = bar.locator('.kbd');
  // 入ったときは「ウィンドウ全体」を選んでいて、撮るものはまだ示さない(画面全体が暗い)
  await expect(at).toHaveText('ウィンドウ全体');
  await expect(page.getByTestId('shot-hole')).toHaveCount(0);
  await page.keyboard.press('h');
  await page.keyboard.press('h');
  await expect(at).toHaveText('コピー');
  await page.keyboard.press('Enter');
  await expect(bar.getByRole('button', { name: 'コピー' })).toHaveAttribute('aria-pressed', 'true');
  for (const k of ['l', 'l', 'l']) await page.keyboard.press(k);
  await expect(at).toHaveText('表示範囲');
  // Enter で範囲を決めると、撮るもの(フォーカス中のウィンドウ)を示す。Esc でバーに戻る
  await page.keyboard.press('Enter');
  await expect(bar.getByRole('button', { name: '表示範囲' })).toHaveAttribute('aria-pressed', 'true');
  await expect(at).toHaveCount(0);
  await expect(page.getByTestId('shot-hole')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(at).toHaveText('表示範囲');
  await expect(page.getByTestId('shot-hole')).toHaveCount(0);
  // もう一度入って、h で左のウィンドウを選び、Enter で撮る
  await page.keyboard.press('Enter');
  await page.keyboard.press('h');
  const hole = page.getByTestId('shot-hole');
  const left = (await win(page, 'image.png').boundingBox())!;
  await expect.poll(async () => Math.round((await hole.boundingBox())!.x)).toBe(Math.round(left.x));
  await page.keyboard.press('Enter');
  await expect(bar).toBeHidden();
  await expect(snackbar(page)).toContainText('「image.png」を画像としてコピーしました');
  // バーで Esc を押すと抜ける
  await page.keyboard.press('p');
  await expect(bar).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
});

// 20.3: y とタイトルバーのボタンで、ウィンドウ全体をコピーする。操作モードでは効かない。CSV は T で表としても
test('y とタイトルバーのボタンでウィンドウ全体をコピーし、CSV は T で表としてコピーする', async ({ page, dew, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  copyCsv(dew, ['wide.csv']);
  await start(page, dew);
  await openTogether(page, ['image.png']);
  await loaded(page, 1);
  // 開いた直後の操作モードでは y・p は効かない
  await page.keyboard.press('y');
  await page.keyboard.press('p');
  await expect(shotBar(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(snackbar(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('y');
  await expect(snackbar(page)).toContainText('「image.png」を画像としてコピーしました');
  if (browserName === 'chromium') expect(await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types)).toContain('image/png');
  await win(page, 'image.png').getByRole('button', { name: 'ウィンドウ全体を画像としてコピー' }).click();
  await expect(snackbar(page)).toContainText('「image.png」を画像としてコピーしました');

  // CSV: 開いた直後は操作モード。T で見えている範囲を表として
  await openCsv(page, dew, 'wide.csv');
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
});

/** CSV のウィンドウの、見出しの高さ・行の間隔・行番号と列の幅(先頭から n 列)。上端までスクロールした状態で測る */
async function csvGeometry(w: Locator, n: number) {
  return w.evaluate((el, n) => {
    const inner = el.querySelector<HTMLElement>('.csv-inner')!.getBoundingClientRect();
    const rows = [...el.querySelectorAll<HTMLElement>('[role="row"][data-pos]')].map((r) => r.getBoundingClientRect().top).sort((a, b) => a - b);
    const rownum = el.querySelector<HTMLElement>('.csv-corner')!.getBoundingClientRect().width;
    const cols = [...el.querySelectorAll<HTMLElement>('[role="columnheader"]')].slice(0, n).map((c) => c.getBoundingClientRect().width);
    return { head: rows[0]! - inner.top, row: rows[1]! - rows[0]!, rownum, cols };
  }, n);
}

// 20.3: CSV は表のすべて・ドラッグで選んだ範囲を、Markdown は冒頭から末尾までを画像にする
test('CSV の範囲・表全体と、Markdown の全文を画像にする', async ({ page, dew }) => {
  copyCsv(dew, ['wide.csv', 'quoted.csv', 'rows10k.csv']);
  const md = copyMd(dew);
  await start(page, dew);

  // 範囲: r を押してから、セルをドラッグする(放すと撮る)
  const wide = await openCsv(page, dew, 'wide.csv');
  await page.keyboard.press('Escape');
  const g = await csvGeometry(wide, 2);
  await page.keyboard.press('p');
  await page.keyboard.press('r');
  await expect(shotBar(page).getByRole('button', { name: '範囲を選ぶ' })).toHaveAttribute('aria-pressed', 'true');
  const from = (await wide.locator('[role="row"][data-row="1"] [role="gridcell"][data-col="0"]').boundingBox())!;
  const to = (await wide.locator('[role="row"][data-row="3"] [role="gridcell"][data-col="1"]').boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(to.x + 5, to.y + 5, { steps: 5 });
  await expect(page.getByTestId('shot-hole')).toBeVisible();
  await page.mouse.up();
  const part = await saveLocal(page);
  expect(pngSize(part.data)).toEqual({ w: Math.round((g.rownum + g.cols[0]! + g.cols[1]!) * 2), h: Math.round((g.head + 3 * g.row) * 2) });

  // キーで範囲を選ぶ途中で Esc を押すとバーに戻り、h/l はバーの項目を選ぶ(CSV には届かない)。もう一度 r で選び直す
  await page.keyboard.press('p');
  await page.keyboard.press('r');
  await page.keyboard.press('l');
  await page.keyboard.press('j');
  await expect(page.getByTestId('shot-hole')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shotBar(page).locator('.kbd')).toHaveText('範囲を選ぶ');
  await expect(shotBar(page)).toHaveClass(/active/);
  await expect(page.getByTestId('shot-hole')).toHaveCount(0);
  await page.keyboard.press('h');
  await expect(shotBar(page).locator('.kbd')).toHaveText('表示範囲');
  await page.keyboard.press('l');
  await page.keyboard.press('Enter');
  await expect(shotBar(page)).toHaveClass(/picking/);
  // キーで範囲を選ぶ: 選択中のセルから l / j で広げて Enter
  await page.keyboard.press('l');
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  const keyed = await saveLocal(page);
  expect(pngSize(keyed.data).h).toBe(Math.round((g.head + 2 * g.row) * 2));

  // 表全体: 見えていない行も入る
  const quoted = await openCsv(page, dew, 'quoted.csv');
  await page.keyboard.press('Escape');
  const rows = await quoted.locator('[role="row"][data-row]').count();
  const qg = await csvGeometry(quoted, 0);
  const whole = await shoot(page, 'w');
  expect(pngSize(whole.data).h).toBe(Math.round((qg.head + rows * qg.row) * 2));

  // 行が多い表は、先頭から入るところまで
  const big = await openCsv(page, dew, 'rows10k.csv');
  await page.keyboard.press('Escape');
  const bg = await csvGeometry(big, 0);
  const bigShot = await shoot(page, 'w');
  expect(pngSize(bigShot.data).h).toBeGreaterThan(bg.head + 499 * bg.row);
  await expect(snackbar(page)).toContainText('先頭の 500 行までを画像にしました');

  // Markdown: ウィンドウ全体は冒頭から末尾まで(見えている範囲より長い)。表示範囲は見えているまま
  dew.run([join(md, 'a.md')]);
  const doc = page.getByTestId('document-window');
  await expect(doc).toContainText('A の段落 1');
  await page.keyboard.press('Escape');
  const scroll = await doc.locator('.doc-scroll').evaluate((e) => ({ w: e.clientWidth, h: e.clientHeight, full: e.scrollHeight }));
  const mdVisible = await shoot(page, 'v');
  expect(pngSize(mdVisible.data)).toEqual({ w: scroll.w * 2, h: scroll.h * 2 });
  expect(await maxChannel(page, mdVisible.data)).toBeGreaterThan(50);
  const mdWhole = await shoot(page, 'w');
  expect(scroll.full).toBeGreaterThan(scroll.h);
  const ws = pngSize(mdWhole.data);
  expect(ws.w).toBe(scroll.w * 2);
  expect(ws.h).toBeGreaterThan(scroll.h * 2);
  // 末尾の段落まで入る(最後の見出しを上端まで送るための末尾の余白は入れない)
  expect(ws.h).toBeLessThan(scroll.full * 2);
  expect(await darkPixels(page, mdWhole.data, ws.h - scroll.h)).toBeGreaterThan(100);

  // 先頭にメタデータ(frontmatter)がある文書も、本文まで描く
  dew.run([join(md, 'all.md')]);
  await expect(page.locator('section.window[data-focused="true"]')).toHaveAttribute('aria-label', 'all.md');
  await expect(page.getByTestId('doc-frontmatter')).toBeVisible();
  await page.keyboard.press('Escape');
  const front = await shoot(page, 'v');
  expect(await darkPixels(page, front.data, 200)).toBeGreaterThan(1000);
});

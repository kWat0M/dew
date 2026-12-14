// フェーズ8(テーマ・スマホの画面・ダウンロード。spec 18 章)の受け入れ基準
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Download, Page } from '@playwright/test';
import { copyMd, current, expect, pick, start, test } from '../lib/dew';

test.describe.configure({ timeout: 60_000 });

const LIGHT_SURFACE = '#faf8ff';
const DARK_SURFACE = '#121318';
const token = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

async function chooseTheme(page: Page, label: string) {
  await page.getByRole('button', { name: '操作パネル' }).click();
  await page.getByTestId('theme').getByText(label, { exact: true }).click();
  await page.getByRole('button', { name: '操作パネル' }).click();
}

// 18.1: ライト・ダークに固定でき、読み直しても最初の描画から選んだ色で出る
test('テーマをライト・ダーク・ブラウザに合わせるで切り替えられる', async ({ page, dew }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await start(page, dew);
  expect(await token(page, '--md-sys-color-surface')).toBe(LIGHT_SURFACE);

  await chooseTheme(page, 'ダーク');
  await expect.poll(() => token(page, '--md-sys-color-surface')).toBe(DARK_SURFACE);
  expect(await token(page, '--dew-frame-focus')).toBe('#7aa2f7');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark');

  // 読み直しても、画面のスクリプトを読む前からダーク(index.html のスクリプトが付ける)
  await page.route('**/assets/*.js', (r) => r.abort());
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await token(page, '--md-sys-color-surface')).toBe(DARK_SURFACE);
  await page.unroute('**/assets/*.js');

  // ブラウザに合わせると、ブラウザの設定で変わる
  await start(page, dew);
  await chooseTheme(page, 'ブラウザに合わせる');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  expect(await token(page, '--md-sys-color-surface')).toBe(LIGHT_SURFACE);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await token(page, '--md-sys-color-surface')).toBe(DARK_SURFACE);

  // ブラウザがダークでも、ライトに固定できる
  await chooseTheme(page, 'ライト');
  await expect.poll(() => token(page, '--md-sys-color-surface')).toBe(LIGHT_SURFACE);
  expect(await token(page, '--dew-frame-focus')).toBe('#2e7de9');
});

/** 保存したファイル。zip なら中のパスと中身(python3 の zipfile で読む) */
async function saved(download: Download) {
  const path = await download.path();
  return { name: download.suggestedFilename(), path };
}
function zipEntries(path: string): Record<string, string> {
  const script = 'import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n: z.read(n).decode("utf-8","replace") for n in z.namelist()}))';
  return JSON.parse(execFileSync('python3', ['-I', '-c', script, path], { encoding: 'utf8' })) as Record<string, string>;
}
async function press(page: Page, key: string) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.keyboard.press(key)]);
  return saved(d);
}

// 18.3: 1つのファイルはそのまま、ディレクトリと複数は zip。範囲の外は保存しない
test('ファイル・ディレクトリ・選んだ複数を保存できる', async ({ page, dew }) => {
  const dir = join(dew.root, 'dl');
  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, '日本語 メモ.md'), '# メモ\n');
  writeFileSync(join(dir, 'b.txt'), 'b\n');
  writeFileSync(join(dir, 'data', 'a.csv'), 'x,y\n1,2\n');
  const outside = mkdtempSync(join(tmpdir(), 'dew-outside-'));
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  symlinkSync(join(outside, 'secret.txt'), join(dir, 'data', 'secret.txt'));
  symlinkSync(outside, join(dir, 'out'));

  await start(page, dew);
  dew.run([dir]);
  const md = current(page).getByRole('option', { name: '日本語 メモ.md' });
  await expect(md).toBeVisible();

  // ファイル1つは D でそのまま。日本語の名前も崩れない
  await md.click();
  const one = await press(page, 'D');
  expect(one.name).toBe('日本語 メモ.md');
  expect(readFileSync(one.path, 'utf8')).toBe('# メモ\n');

  // ディレクトリは zip。範囲の外を指すリンクは入らない
  await current(page).getByRole('option', { name: 'data' }).click();
  const data = await press(page, 'D');
  expect(data.name).toBe('data.zip');
  expect(zipEntries(data.path)).toEqual({ 'data/': '', 'data/a.csv': 'x,y\n1,2\n' });

  // Space で選んだ複数はまとめて zip
  await pick(page, ['b.txt', '日本語 メモ.md']);
  const many = await press(page, 'D');
  expect(many.name).toMatch(/^dew-\d{8}-\d{6}\.zip$/);
  expect(zipEntries(many.path)).toEqual({ 'b.txt': 'b\n', '日本語 メモ.md': '# メモ\n' });
  await page.keyboard.press('Escape');

  // 範囲の外は 403
  for (const url of ['/api/download?path=..', `/api/download?path=${encodeURIComponent(join(dir, 'out', 'secret.txt'))}`, '/api/download/size?path=..']) {
    expect((await page.request.get(new URL(url, page.url()).href)).status(), url).toBe(403);
  }

  // Home の保存ボタンは選んでいなくても出ていて、カーソルの位置のものを保存する
  await md.click();
  const save = page.locator('.home-status').getByRole('button', { name: '保存', exact: true });
  const [d] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(d.suggestedFilename()).toBe('日本語 メモ.md');

  // 保存は Home だけ: キャンバスには保存のボタンがなく、D でも保存しない
  await md.dblclick();
  const win = page.getByTestId('document-window');
  await expect(win.getByTestId('doc-body')).toBeVisible();
  await expect(win.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  let downloaded = false;
  page.on('download', () => (downloaded = true));
  await page.keyboard.press('D');
  await page.waitForTimeout(500);
  expect(downloaded).toBe(false);
});

// 18.3: 合計が 1 GB を超えるときは、保存する前に確かめる(合計の応答を差し替えて確かめる)
test('大きな zip は保存する前に確かめる', async ({ page, dew }) => {
  // 閲覧範囲の起点にない名前にする(dew <ディレクトリ> で移る前に、起点の同じ名前を押さないように)
  const dir = join(dew.root, 'big');
  mkdirSync(join(dir, 'payload'), { recursive: true });
  writeFileSync(join(dir, 'payload', 'a.txt'), 'a');
  await page.route('**/api/download/size?*', (r) => r.fulfill({ json: { bytes: 2 * 1024 ** 3, files: 12345 } }));
  await start(page, dew);
  dew.run([dir]);
  await current(page).getByRole('option', { name: 'payload' }).click();
  await page.keyboard.press('D');
  const dialog = page.getByRole('dialog', { name: '大きなファイルの保存' });
  await expect(dialog).toContainText('2.0 GB');
  await expect(dialog).toContainText('12,345 ファイル');
  // キャンセルでは保存しない
  await dialog.getByRole('button', { name: 'キャンセル' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('D');
  const [d] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: '保存する' }).click()]);
  expect(d.suggestedFilename()).toBe('payload.zip');
});

// 18.2: 幅の狭い画面(スマホ)。タップで操作し、押す部品は 48px 以上
test.describe('幅の狭い画面', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /** 見えているボタンが全部 48px 以上か */
  async function touchSized(page: Page, scope: string) {
    const sizes = await page.locator(`${scope} button`).evaluateAll((els) =>
      els
        .filter((e) => (e as HTMLElement).offsetParent !== null)
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { label: e.getAttribute('aria-label') ?? e.textContent, w: Math.round(r.width), h: Math.round(r.height) };
        }),
    );
    expect(sizes.length, scope).toBeGreaterThan(0);
    for (const s of sizes) expect(Math.min(s.w, s.h), `${scope} ${s.label}`).toBeGreaterThanOrEqual(48);
  }

  test('Home は1カラムで、タップで中へ入り、戻るボタンで親へ戻る', async ({ page, dew }) => {
    copyMd(dew);
    await start(page, dew);
    const md = current(page).getByRole('option', { name: 'md', exact: true });
    await expect(md).toBeVisible();
    await expect(page.getByTestId('col-parent')).toHaveCount(0);
    await expect(page.getByTestId('hint-bar')).toHaveCount(0);
    expect((await current(page).boundingBox())!.width).toBeGreaterThan(380);
    await touchSized(page, '.home-bar');
    expect((await md.boundingBox())!.height).toBeGreaterThanOrEqual(48);

    await md.tap();
    await expect(current(page).getByRole('option', { name: 'a.md' })).toBeVisible();
    await page.getByRole('button', { name: '親のディレクトリへ' }).tap();
    await expect(md).toBeVisible();
    await md.tap();
    await current(page).getByRole('option', { name: 'a.md' }).tap();
    await expect(page.getByTestId('document-window').getByTestId('doc-body')).toBeVisible();
  });

  test('キャンバスはウィンドウを1つずつ全画面で出し、タブで切り替える', async ({ page, dew }) => {
    copyMd(dew);
    await start(page, dew);
    for (const name of ['all.md', 'a.md']) {
      dew.run([join(dew.root, 'md', name)]);
      await expect(page.getByTestId('document-window').and(page.getByLabel(name, { exact: true })).getByTestId('doc-body')).toBeVisible();
    }
    const win = (name: string) => page.getByTestId('document-window').and(page.getByLabel(name, { exact: true }));
    // 後から開いた a.md だけが、画面の幅いっぱいに出る
    await expect(win('all.md')).toBeHidden();
    const box = (await win('a.md').boundingBox())!;
    expect(box.width).toBeGreaterThan(380);
    await expect(page.getByTestId('hint-bar')).toHaveCount(0);
    await touchSized(page, '.canvas-bar');
    await touchSized(page, '.window.focused .window-title');
    await touchSized(page, '.window.focused .doc-status');
    // 上部のバー: スライドモードとスクリーンショットは出さず、タブを押せる幅を残す
    const bar = page.locator('.canvas-bar');
    await expect(bar.getByRole('button', { name: 'スライドモード' })).toHaveCount(0);
    await expect(bar.getByRole('button', { name: 'スクリーンショット' })).toHaveCount(0);
    for (const tab of await page.getByTestId('taskbar').getByRole('tab').all()) expect((await tab.boundingBox())!.width).toBeGreaterThanOrEqual(48);
    // タイトルバー: コピーはなく、最小化と下部のバーの切り替えがある
    const title = win('a.md').getByTestId('window-title');
    await expect(title.getByRole('button', { name: 'ウィンドウ全体を画像としてコピー' })).toHaveCount(0);
    await expect(title.getByRole('button', { name: '最小化' })).toBeVisible();
    // 右詰めで 下部のバー → 最小化 → 閉じる の順
    expect(await title.getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(['下部のバー', '最小化', '閉じる']);
    // 下部のバーは 戻る・進む・その他 の1段。ほかのボタンはその他のメニューの中
    const status = win('a.md').getByTestId('doc-status');
    await expect(win('a.md').locator('.doc-nav')).toBeVisible();
    expect((await status.boundingBox())!.height).toBeLessThan(60);
    await expect(status.getByRole('button')).toHaveCount(3);
    await status.getByTestId('doc-more').tap();
    const menu = page.getByRole('menu');
    for (const item of ['ソース / 描いた表示(Markdown・HTML)', 'ページ内を検索', '目次', '文字を小さく', '文字を大きく']) await expect(menu.getByRole('menuitem', { name: item })).toBeVisible();
    await expect(menu.getByRole('menuitemradio', { name: 'UTF-8' })).toBeVisible();
    await menu.getByRole('menuitem', { name: '文字を大きく' }).tap();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /文字の大きさを元に戻す/ })).toContainText('115%');
    await page.keyboard.press('Escape');
    await status.getByTestId('doc-more').tap();
    await page.getByRole('menu').getByRole('menuitem', { name: '目次' }).tap();
    await expect(page.getByTestId('doc-toc')).toBeVisible();
    await win('a.md').getByTestId('doc-body').tap();
    // 下部のバーを隠す・出す
    await title.getByRole('button', { name: '下部のバー' }).tap();
    await expect(status).toBeHidden();
    await title.getByRole('button', { name: '下部のバー' }).tap();
    await expect(status).toBeVisible();

    // タブで切り替える(フォーカス中のタブを押しても最小化しない)
    const tabs = page.getByTestId('taskbar').getByRole('tab');
    await tabs.filter({ hasText: 'all.md' }).tap();
    await expect(win('all.md')).toBeVisible();
    await expect(win('a.md')).toBeHidden();
    await tabs.filter({ hasText: 'all.md' }).tap();
    await expect(win('all.md')).toBeVisible();
    await tabs.filter({ hasText: 'a.md' }).tap();
    await expect(win('a.md')).toBeVisible();
    // 最小化すると、ほかのウィンドウを出す。タブで戻せる
    await title.getByRole('button', { name: '最小化' }).tap();
    await expect(win('a.md')).toBeHidden();
    await expect(win('all.md')).toBeVisible();
    await tabs.filter({ hasText: 'a.md' }).tap();
    await expect(win('a.md')).toBeVisible();

    // 文書は指でスクロールできる(縦に流れ、タッチの操作を止めていない)
    const scroll = win('a.md').getByTestId('doc-scroll');
    const style = await scroll.evaluate((el) => ({
      overflow: getComputedStyle(el).overflowY,
      touch: getComputedStyle(el).touchAction,
      scrollable: el.scrollHeight > el.clientHeight,
    }));
    expect(style).toEqual({ overflow: 'auto', touch: 'auto', scrollable: true });
    // リンクをタップすると移る
    await win('a.md').getByRole('link', { name: '全要素の見本へ' }).tap();
    await expect(page.locator('.window.focused').getByTestId('doc-body')).toContainText('全要素');
  });
});

// 18.4: キャンバスの上部のバーを s で隠し、上端にマウスを寄せたときだけ出す。同期再生は S
test('キャンバスの上部のバーを隠し、上端に寄せると出る', async ({ page, dew }) => {
  copyMd(dew);
  await start(page, dew);
  for (const name of ['all.md', 'a.md']) {
    dew.run([join(dew.root, 'md', name)]);
    await expect(page.getByTestId('document-window').and(page.getByLabel(name, { exact: true })).getByTestId('doc-body')).toBeVisible();
  }
  await page.keyboard.press('Escape');
  const bar = page.locator('.canvas-bar');
  const area = page.getByTestId('canvas-area');
  const before = (await area.boundingBox())!;
  const inView = async () => ((await bar.boundingBox())!.y + (await bar.boundingBox())!.height) > 1;

  // s で隠すと、バーは画面の外へ出て、ウィンドウの並ぶ領域が上まで広がる
  await page.keyboard.press('s');
  await expect(page.getByText('上部のバーを隠しました', { exact: false })).toBeVisible();
  await expect.poll(inView).toBe(false);
  await expect.poll(async () => (await area.boundingBox())!.y).toBeLessThan(before.y);
  expect((await area.boundingBox())!.height).toBeGreaterThan(before.height);

  // 上端に寄せると出て、離すと隠れる
  await page.mouse.move(400, 300);
  await page.mouse.move(400, 2);
  await expect.poll(inView).toBe(true);
  await page.mouse.move(400, 400);
  await expect.poll(inView).toBe(false);

  // 読み直しても隠したまま。操作パネルのスイッチでも戻せる
  await start(page, dew);
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('top-edge')).toBeAttached();
  await page.mouse.move(400, 300);
  await page.mouse.move(400, 2);
  await expect.poll(inView).toBe(true);
  await bar.getByRole('button', { name: '設定 / 操作パネル', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: '上部のバーを隠す(s)' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(page.getByTestId('top-edge')).toHaveCount(0);
  await page.mouse.move(400, 400);
  expect(await inView()).toBe(true);
  await page.getByRole('button', { name: '設定 / 操作パネル', exact: true }).first().click();

});

// ヒントの帯は、状態で変わるキーに、今押したら何が起きるかを出す(0.2.1)
test('ヒントの帯は状態に合わせて変わる', async ({ page, dew }) => {
  copyMd(dew);
  await start(page, dew);
  const hints = page.getByTestId('hint-bar');
  // Home とキャンバスの帯は両方あり、見えている方だけを見る
  const item = (key: string) => hints.locator('.hint:visible').filter({ has: page.locator('kbd').getByText(key, { exact: true }) });

  // Home: 隠しファイル・追従
  await expect(current(page).getByRole('option', { name: 'md', exact: true })).toBeVisible();
  await expect(item('.')).toHaveText(/隠しファイル$/);
  await page.keyboard.press('.');
  await expect(item('.')).toHaveText(/隠しファイルを隠す/);
  await page.keyboard.press('.');
  await expect(item('n')).toHaveText(/追従$/);
  await page.keyboard.press('n');
  await expect(item('n')).toHaveText(/追従をやめる/);
  await page.keyboard.press('n');

  // キャンバス: 入った直後はミュート中
  dew.run([join(dew.root, 'md', 'a.md')]);
  await expect(page.getByTestId('document-window').getByTestId('doc-body')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(item('M')).toHaveText(/ミュート解除/);
  await page.keyboard.press('M');
  await expect(item('M')).toHaveText(/全体ミュート/);
  await page.keyboard.press('s');
  await expect(item('s')).toHaveText(/バーを出す/);
  await page.keyboard.press('s');
  await expect(item('s')).toHaveText(/バーを隠す/);
  await page.keyboard.press('f');
  await expect(item('f')).toHaveText(/元に戻す/);
  await page.keyboard.press('f');
  await expect(item('f')).toHaveText(/最大化/);
});

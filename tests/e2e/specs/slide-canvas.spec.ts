// 21.7: スライド用 Markdown をキャンバスに広げる(md の操作モードの E・Home の S)のと、キャンバスをスライド用 Markdown に書き出す(w M)
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { current, expect, start, test } from '../lib/dew';

test.describe.configure({ timeout: 90_000 });

const win = (page: Page, name: string) => page.locator('section.window').and(page.getByLabel(name, { exact: true }));
const taskbar = (page: Page) => page.getByTestId('taskbar').getByRole('tab');
const press = async (page: Page, ...keys: string[]) => {
  for (const k of keys) await page.keyboard.press(k);
};
const saveDialog = (page: Page) => page.getByRole('dialog', { name: /スライド用 Markdown に書き出す/ });

const talk = [
  '<!-- dew: slide -->',
  '',
  '# 表紙',
  '',
  '---',
  '',
  '![](../image.png)',
  '',
  '---',
  '',
  '<!-- dew: layout 3x1 -->',
  '## 比べる',
  '',
  '![前](../image.png) ![](../b.png)<!-- dew: zoom 2 -->',
  '',
  '---',
  '',
  '<!-- dew: compare -->',
  '![](../image.png) ![](../b.png)',
  '',
  '---',
  '',
  '[データ](../t.csv)',
  '',
  '![](../nothing.png) [バイナリ](../x.bin)',
].join('\n');

function prepare(root: string) {
  cpSync(join(root, 'image.png'), join(root, 'b.png'));
  writeFileSync(join(root, 't.csv'), 'a,b\n1,2\n');
  writeFileSync(join(root, 'x.bin'), Buffer.from([0, 1, 2, 3]));
  mkdirSync(join(root, 'talk'));
  writeFileSync(join(root, 'talk', 'slides.md'), talk);
}

test('md の操作モードの E でスライド用 Markdown をキャンバスに広げ、S で送る', async ({ page, dew }) => {
  prepare(dew.root);
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(dew.root, 'image.jpg')]);
  await expect(win(page, 'image.jpg')).toBeVisible();
  dew.run([join(dew.root, 'talk', 'slides.md')]);
  await expect(win(page, 'slides.md').getByTestId('doc-body')).toContainText('表紙');
  await page.keyboard.press('E');
  // 今開いていたファイルのウィンドウは閉じ、ページごとにウィンドウを作る。表示できないファイルは開かない
  await expect(page.getByRole('status')).toContainText('スライドをキャンバスに広げました(5 ページ、7 ウィンドウ)');
  await expect(page.getByRole('status')).toContainText('nothing.png');
  await expect(page.getByRole('status')).toContainText('x.bin');
  await expect(page.locator('section.window')).toHaveCount(7);
  await expect(win(page, 'image.jpg')).toHaveCount(0);
  // 最初のページ(表紙のスライドのウィンドウ)を出している。スライドのウィンドウはそのページの文章だけを描く
  const cover = win(page, 'slides.md 1枚目');
  await expect(cover).toHaveClass(/maximized/);
  await expect(cover.getByTestId('slide-frame')).toContainText('表紙');
  await expect(cover.getByTestId('slide-page')).toHaveText('1 / 5');
  // リンクの文字は名前にする
  await expect(taskbar(page)).toHaveText([/^1slides\.md 1枚目$/, /^2image\.png$/, /^3slides\.md 3枚目 \+ 前 \+ b\.png$/, /^4/, /^5データ$/]);
  // 次のページ: 画像だけのページ
  await press(page, 'l');
  await expect(win(page, 'image.png').first()).toHaveClass(/maximized/);
  // グループのページ: スライドのウィンドウ(文章だけ。ファイルの行は除く)と画像2つを横に3つ並べる。alt は名前、zoom は倍率
  await press(page, 'l');
  const text = win(page, 'slides.md 3枚目');
  await expect(text.getByTestId('slide-frame')).toContainText('比べる');
  await expect(text.getByTestId('slide-frame').locator('img')).toHaveCount(0);
  await expect(win(page, '前')).toBeVisible();
  const ys = await Promise.all([text, win(page, '前'), win(page, 'b.png').first()].map(async (w) => Math.round((await w.boundingBox())!.y)));
  expect(new Set(ys).size).toBe(1);
  // 比較ウィンドウのページ
  await press(page, 'l');
  await expect(page.getByTestId('compare-window')).toHaveClass(/maximized/);
  await press(page, 'l');
  await expect(win(page, 'データ')).toHaveClass(/maximized/);
  // スライドモードで最初から送れる
  await press(page, 'S', 'g', 'g');
  await expect(cover).toHaveClass(/maximized/);
  await press(page, 'ArrowRight', 'ArrowRight');
  await expect(text).toBeVisible();
  await press(page, 'Escape');
  // 読み直しても戻る
  await page.reload();
  await expect(page.locator('section.window')).toHaveCount(7);
  await expect(win(page, 'slides.md 3枚目').getByTestId('slide-frame')).toContainText('比べる');
});

test('Home の S でスライド用 Markdown をキャンバスに広げる', async ({ page, dew }) => {
  prepare(dew.root);
  await start(page, dew);
  // Markdown でないものでは知らせる
  await current(page).getByRole('option', { name: 'image.png', exact: true }).click();
  await page.keyboard.press('S');
  await expect(page.getByRole('status')).toContainText('スライド用の Markdown ファイルを選んでから');
  await current(page).getByRole('option', { name: 'talk', exact: true }).dblclick();
  await current(page).getByRole('option', { name: 'slides.md', exact: true }).click();
  await page.keyboard.press('S');
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.locator('section.window')).toHaveCount(7);
  await expect(win(page, 'slides.md 1枚目')).toHaveClass(/maximized/);
});

test('w M でキャンバスをスライド用 Markdown に書き出し、広げ直すと同じページに戻る', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'b.png'));
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'c.png'));
  mkdirSync(join(dew.root, 'out'));
  await start(page, dew);
  for (const name of ['image.png', 'b.png', 'c.png']) {
    await current(page).getByRole('option', { name, exact: true }).click();
    await page.keyboard.press(' ');
  }
  await page.keyboard.press('Enter');
  await expect(page.locator('section.window')).toHaveCount(3);
  // b と c をグループにする
  await press(page, 'Escape', 'w', '2', ' ', '3', ' ', 'g', 'M');
  await expect(saveDialog(page)).toBeVisible();
  await saveDialog(page).getByRole('button', { name: 'サーバー側' }).click();
  await expect(saveDialog(page).getByLabel('ファイル名')).toHaveValue(/^dew-slides-\d{8}-\d{6}\.md$/);
  await saveDialog(page).getByLabel('保存先のディレクトリ').fill(join(dew.root, 'out'));
  await saveDialog(page).getByLabel('ファイル名').fill('talk.md');
  await saveDialog(page).getByLabel('ファイル名').press('Enter');
  await expect(page.getByRole('status')).toContainText('スライド用 Markdown に書き出しました');
  // 画像だけなら ![]() を並べ、グループは同じ行に。パスは保存先からの相対パス
  expect(readFileSync(join(dew.root, 'out', 'talk.md'), 'utf8')).toBe('<!-- dew: slide -->\n\n![](../image.png)\n\n---\n\n![](../b.png) ![](../c.png)\n');
  // 文章を書き足して広げる
  writeFileSync(join(dew.root, 'out', 'talk.md'), readFileSync(join(dew.root, 'out', 'talk.md'), 'utf8').replace('![](../b.png)', '# 比べる\n\n![](../b.png)'));
  await press(page, 'q');
  dew.run([join(dew.root, 'out', 'talk.md')]);
  await expect(win(page, 'talk.md').getByTestId('doc-body')).toContainText('比べる');
  await page.keyboard.press('E');
  await expect(page.getByRole('status')).toContainText('2 ページ、4 ウィンドウ');
  await expect(page.locator('section.window')).toHaveCount(4);
  await expect(win(page, 'image.png')).toHaveClass(/maximized/);
  await press(page, 'l');
  await expect(win(page, 'talk.md 2枚目').getByTestId('slide-frame')).toContainText('比べる');
  await expect(win(page, 'c.png')).toBeVisible();
});

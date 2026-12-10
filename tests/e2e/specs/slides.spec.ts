// 21章: ページ送り(H / L)・グループ・表示倍率・スライドモード・スライド用 Markdown・テキストと PDF の表示
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { current, expect, start, test } from '../lib/dew';
import { makePdf } from '../lib/pdf';

test.describe.configure({ timeout: 90_000 });

const win = (page: Page, name: string) => page.locator('section.window').and(page.getByLabel(name, { exact: true }));
const taskbar = (page: Page) => page.getByTestId('taskbar').getByRole('tab');
const press = async (page: Page, ...keys: string[]) => {
  for (const k of keys) await page.keyboard.press(k);
};

/** Home で選んでまとめて開き、ノーマルモードにする */
async function openAll(page: Page, names: string[]) {
  for (const name of names) {
    await current(page).getByRole('option', { name, exact: true }).click();
    await page.keyboard.press(' ');
  }
  await page.keyboard.press('Enter');
  await expect(page.locator('section.window')).toHaveCount(names.length);
  await page.keyboard.press('Escape');
}

// 21.2: H / L で前後のウィンドウを最大化して出す。最小化していたものは、別のページへ移ると最小化に戻る。端では回り込む
test('H / L でウィンドウを切り替え、最小化していたものは戻す', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'c.png'));
  await start(page, dew);
  await openAll(page, ['image.png', 'image.jpg', 'c.png']);
  const [a, b, c] = [win(page, 'image.png'), win(page, 'image.jpg'), win(page, 'c.png')];
  // フォーカス中は c(最後)。次は回り込んで a
  await press(page, 'L');
  await expect(a).toHaveClass(/maximized/);
  await press(page, 'L');
  await expect(b).toHaveClass(/maximized/);
  await expect(a).not.toHaveClass(/maximized/);
  await press(page, 'H', 'H');
  await expect(c).toHaveClass(/maximized/);
  await press(page, 'f');
  await expect(c).not.toHaveClass(/maximized/);

  // b を最小化しておくと、出したときだけ出て、次へ移ると最小化に戻る
  await press(page, 'w', '2', 'm', 'q');
  await expect(b).toBeHidden();
  await press(page, 'L', 'L');
  await expect(b).toBeVisible();
  await expect(b).toHaveClass(/maximized/);
  await press(page, 'L');
  await expect(c).toHaveClass(/maximized/);
  await expect(b).toBeHidden();
  await press(page, 'H');
  await expect(b).toBeVisible();
  await press(page, 'f');
  await expect(b).toBeHidden();
});

// 21.3: グループ。グループに入れたウィンドウは単独のページにならない。1つのウィンドウを2つのグループに入れられる
test('グループを作ると並べて出し、H / L ではグループごとに送る', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'c.png'));
  await start(page, dew);
  await openAll(page, ['image.png', 'image.jpg', 'c.png']);
  const [a, b, c] = [win(page, 'image.png'), win(page, 'image.jpg'), win(page, 'c.png')];
  // a と c を選んで g
  await press(page, 'w', '1', ' ', '3', ' ', 'g');
  await expect(page.getByRole('status')).toContainText('グループ「image.png + c.png」を作りました');
  await expect(taskbar(page)).toHaveText([/1.*image\.png/, /2.*image\.jpg/, /3.*c\.png/, /image\.png \+ c\.png/]);
  await expect(a).toBeVisible();
  await expect(c).toBeVisible();
  await expect(b).toBeHidden();
  // ウィンドウ操作モードのまま。ページは b とグループの2つ
  await press(page, 'q', 'L');
  await expect(b).toBeVisible();
  await expect(b).toHaveClass(/maximized/);
  await press(page, 'L');
  await expect(b).toBeHidden();
  await expect(a).toBeVisible();
  await expect(c).toBeVisible();
  await press(page, 'L');
  await expect(b).toHaveClass(/maximized/);

  // a だけのグループも作れる(a は2つのグループに入る)。タスクバーでは a の次に入る
  await press(page, 'w', '1', 'g');
  await expect(taskbar(page)).toHaveText([/1.*image\.png/, /image\.png$/, /2.*image\.jpg/, /3.*c\.png/, /image\.png \+ c\.png/]);
  await expect(a).toBeVisible();
  await expect(b).toBeHidden();
  await expect(c).toBeHidden();
  // > で今のページ(a だけのグループ)を後ろへ
  await press(page, '>');
  await expect(taskbar(page)).toHaveText([/1.*image\.png/, /2.*image\.jpg/, /image\.png$/, /3.*c\.png/, /image\.png \+ c\.png/]);
  // 名前を変える
  await press(page, 'n');
  await page.getByRole('textbox', { name: 'グループの名前' }).fill('a だけ');
  await page.keyboard.press('Enter');
  await expect(taskbar(page).nth(2)).toHaveText(/a だけ/);
  // G で解く
  await press(page, 'G');
  await expect(taskbar(page)).toHaveCount(4);
  await press(page, 'q');

  // グループのタブを押すと出し、もう一度押すと元に戻す
  await page.getByRole('tab', { name: /グループ: image\.png \+ c\.png/ }).click();
  await expect(b).toBeHidden();
  await page.getByRole('tab', { name: /グループ: image\.png \+ c\.png/ }).click();
  await expect(b).toBeVisible();

  // グループはページを読み直しても戻る。グループのウィンドウを閉じると外れ、空になると消える
  await page.reload();
  await expect(page.getByRole('tab', { name: /グループ: image\.png \+ c\.png/ })).toBeVisible();
  await expect(async () => {
    await page.keyboard.press('Shift');
    await expect(page.getByTestId('start-overlay')).toBeHidden({ timeout: 500 });
  }).toPass();
  await win(page, 'image.png').getByRole('button', { name: '閉じる' }).click();
  await expect(page.getByRole('tab', { name: /グループ: c\.png/ })).toBeVisible();
  await win(page, 'c.png').getByRole('button', { name: '閉じる' }).click();
  await expect(taskbar(page)).toHaveCount(1);
});

// 21.2: 表示倍率。どのウィンドウにも効き、元に戻せる
test('ノーマルモードの + / - / = でウィンドウの表示倍率を変える', async ({ page, dew }) => {
  await start(page, dew);
  await openAll(page, ['image.png']);
  const zoomOf = () => win(page, 'image.png').locator('.window-zoom').evaluate((e) => (e as HTMLElement).style.zoom).catch(() => '');
  await press(page, '+');
  await expect(page.getByRole('status')).toContainText('表示倍率 110%');
  await expect.poll(zoomOf).toBe('1.1');
  await press(page, '-', '-');
  await expect.poll(zoomOf).toBe('0.91');
  await press(page, '=');
  await expect(win(page, 'image.png').locator('.window-zoom')).toHaveCount(0);
});

// 21.6: テキスト・ログ・JSON・設定はドキュメントウィンドウで開く。JSON は整形する。Home ではプレビューを出す
test('txt・log・json・yaml・.env を開き、JSON は整形して出す', async ({ page, dew }) => {
  const t = join(dew.root, 'text');
  mkdirSync(t);
  writeFileSync(join(t, 'notes.txt'), 'メモの1行目\n2行目 ```x```\n');
  writeFileSync(join(t, 'run.log'), 'INFO start\nERROR boom\n');
  writeFileSync(join(t, 'data.json'), '{"name":"dew","list":[1,2]}');
  writeFileSync(join(t, 'conf.yaml'), 'key: value\n');
  writeFileSync(join(t, '.env'), 'TOKEN=abc\n');
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(t, 'data.json')]);
  const doc = page.getByTestId('document-window');
  await expect(doc.getByTestId('doc-body')).toContainText('"name": "dew"');
  // 整形して複数行になり、色分けされる
  await expect(doc.locator('pre code')).toHaveClass(/language-json/);
  expect((await doc.locator('pre code').innerText()).split('\n').length).toBeGreaterThan(3);
  for (const [name, text] of [['notes.txt', '2行目 ```x```'], ['run.log', 'ERROR boom'], ['conf.yaml', 'key: value'], ['.env', 'TOKEN=abc']] as const) {
    dew.run([join(t, name)]);
    await expect(page.locator('section.window').and(page.getByLabel(name, { exact: true })).getByTestId('doc-body')).toContainText(text);
  }
  // Home のプレビュー: テキストの先頭の行
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  dew.run([t]);
  await current(page).getByRole('option', { name: 'run.log', exact: true }).click();
  await expect(page.getByTestId('text-preview')).toContainText('ERROR boom');
});

// 21.6: PDF を pdf.js で描く。操作モードの ] で次のページへ、+ で拡大。下部のバーにページ番号
test('PDF を開いてページを送り、拡大する', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'deck.pdf'), makePdf(['First', 'Second', 'Third']));
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(dew.root, 'deck.pdf')]);
  const pdf = page.getByTestId('pdf-window');
  await expect(pdf.getByTestId('pdf-page')).toHaveText('1 / 3');
  // 1ページ目の canvas に何か描かれている
  await expect
    .poll(() =>
      pdf.locator('.pdf-page[data-page="1"] canvas').evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let dark = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i]! < 100) dark++;
        return dark;
      }),
    )
    .toBeGreaterThan(100);
  // 開いた直後は操作モード
  await page.keyboard.press(']');
  await expect(pdf.getByTestId('pdf-page')).toHaveText('2 / 3');
  await page.keyboard.press('G');
  await expect(pdf.getByTestId('pdf-page')).toHaveText('3 / 3');
  await page.keyboard.press('+');
  await expect(pdf.getByRole('button', { name: '幅に合わせる' })).toHaveText('125%');
  await page.keyboard.press('=');
  await expect(pdf.getByRole('button', { name: '幅に合わせる' })).toHaveText('100%');
});

// 21.5: スライド用 Markdown。16:9 のページに分けて描き、操作モードの h / l でページを送る(スクロールしない)
test('marp: true の Markdown をページに分けて描き、h / l で送る', async ({ page, dew }) => {
  writeFileSync(
    join(dew.root, 'deck.md'),
    ['---', 'marp: true', 'paginate: true', '---', '![bg](image.png)', '# 表紙', '', '---', '# 2ページ目', '', '![w:200](image.jpg)', '', '---', '# 最後', '', '- まとめ'].join('\n'),
  );
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(dew.root, 'deck.md')]);
  const doc = page.getByTestId('document-window');
  const frame = doc.getByTestId('slide-frame');
  await expect(frame).toContainText('表紙');
  await expect(doc.getByTestId('slide-page')).toHaveText('1 / 3');
  await expect(doc.getByTestId('slide-number')).toHaveText('1');
  await expect(doc.getByTestId('slide-bg')).toHaveCount(1);
  // 16:9 で、ウィンドウに収まる
  const box = (await frame.boundingBox())!;
  expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02);
  // 開いた直後は操作モード。ヒントの帯はスクロールではなくページ送りのキー
  await expect(page.locator('.canvas-hints')).toContainText('前 / 次のページ');
  await expect(page.locator('.canvas-hints')).not.toContainText('スクロール');
  // 開いた直後は操作モード。l / j で次へ、h で前へ、g で最初へ。端では止まる
  await page.keyboard.press('l');
  await expect(doc.getByTestId('slide-page')).toHaveText('2 / 3');
  await expect(frame.locator('img')).toHaveAttribute('style', /width: 200px/);
  await page.keyboard.press('j');
  await page.keyboard.press('l');
  await expect(doc.getByTestId('slide-page')).toHaveText('3 / 3');
  await expect(frame).toContainText('まとめ');
  await page.keyboard.press('h');
  await expect(doc.getByTestId('slide-page')).toHaveText('2 / 3');
  await page.keyboard.press('g');
  await expect(doc.getByTestId('slide-page')).toHaveText('1 / 3');
  // スクロールしない(d は何もしない)
  await page.keyboard.press('d');
  expect(await doc.getByTestId('doc-scroll').evaluate((e) => e.scrollTop)).toBe(0);
  // + は表示倍率(枠の中の文字が大きくなる)
  const size = () => frame.locator('h1').evaluate((h) => h.getBoundingClientRect().height);
  const before = await size();
  await page.keyboard.press('+');
  await expect.poll(size).toBeGreaterThan(before);
});

// 21.4: スライドモード。バーとタイトルバーを隠し、→ / PageDown / Space で送る。スライド用 Markdown と PDF は中のページも送る。端で止まる
test('S のスライドモードで、ウィンドウ・スライドのページ・PDF のページを順に送る', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'deck.md'), ['---', 'marp: true', '---', '# S1', '---', '# S2'].join('\n'));
  writeFileSync(join(dew.root, 'deck.pdf'), makePdf(['P1', 'P2']));
  await start(page, dew);
  await page.keyboard.press('Escape');
  for (const name of ['image.png', 'deck.md', 'deck.pdf']) {
    dew.run([join(dew.root, name)]);
    await expect(win(page, name)).toBeVisible();
  }
  await press(page, 'Escape', 'w', '1', 'q');
  await press(page, 'S');
  const canvas = page.getByTestId('canvas');
  await expect(canvas).toHaveClass(/slide-mode/);
  await expect(page.locator('.canvas-bar')).toBeHidden();
  await expect(win(page, 'image.png').getByTestId('window-title')).toBeHidden();
  await expect(win(page, 'image.png')).toHaveClass(/maximized/);
  const slideFrame = win(page, 'deck.md').getByTestId('slide-frame');
  await press(page, 'ArrowRight');
  await expect(win(page, 'deck.md')).toHaveClass(/maximized/);
  await expect(slideFrame).toHaveAttribute('data-page', '1');
  await press(page, 'PageDown');
  await expect(slideFrame).toHaveAttribute('data-page', '2');
  await press(page, ' ');
  await expect(win(page, 'deck.pdf')).toHaveClass(/maximized/);
  await expect(win(page, 'deck.pdf').locator('.pdf-page')).toHaveAttribute('data-page', '1');
  await press(page, 'l');
  await expect(win(page, 'deck.pdf').locator('.pdf-page')).toHaveAttribute('data-page', '2');
  // 最後で止まる
  await press(page, 'ArrowRight');
  await expect(page.getByRole('status')).toContainText('最後のページです');
  await expect(win(page, 'deck.pdf').locator('.pdf-page')).toHaveAttribute('data-page', '2');
  // 戻ると、前のスライドの最後のページから
  await press(page, 'ArrowLeft', 'PageUp');
  await expect(win(page, 'deck.md')).toHaveClass(/maximized/);
  await expect(slideFrame).toHaveAttribute('data-page', '2');
  // Esc で抜けると、元の表示(最大化していない)に戻る
  await press(page, 'Escape');
  await expect(canvas).not.toHaveClass(/slide-mode/);
  await expect(page.locator('.canvas-bar')).toBeVisible();
  await expect(win(page, 'deck.md')).not.toHaveClass(/maximized/);
  // 上部のバーの再生のボタンでも入れる
  await page.getByRole('button', { name: 'スライドモード' }).click();
  await expect(canvas).toHaveClass(/slide-mode/);
  await press(page, 'q');
  await expect(canvas).not.toHaveClass(/slide-mode/);
});

// グループを出している間に開いたウィンドウは隠れない
test('グループを出している間に新しく開いたウィンドウは見える', async ({ page, dew }) => {
  await start(page, dew);
  await openAll(page, ['image.png', 'image.jpg']);
  await press(page, 'w', '1', 'g', 'q');
  await expect(win(page, 'image.jpg')).toBeHidden();
  dew.run([join(dew.root, 'h264_aac.mp4')]);
  await expect(win(page, 'h264_aac.mp4')).toBeVisible();
  await expect(win(page, 'image.jpg')).toBeVisible();
});

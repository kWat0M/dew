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

// 21.2: H / L で前後のウィンドウを最大化して出す(最大画面モード)。最小化していたものも出すが、最小化は解かない。端では回り込む
test('H / L でウィンドウを切り替え、最小化していたものも出す', async ({ page, dew }) => {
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

  // b を最小化しておくと、H / L では出すが最小化は解かない(次へ移ると隠れたまま)
  await press(page, 'w', '2', 'm', 'q');
  await expect(b).toBeHidden();
  await press(page, 'L', 'L');
  await expect(b).toBeVisible();
  await expect(b).toHaveClass(/maximized/);
  await expect(taskbar(page).nth(1)).toHaveClass(/minimized/);
  await press(page, 'L');
  await expect(c).toHaveClass(/maximized/);
  await expect(b).toBeHidden();
  await press(page, 'H');
  await expect(b).toBeVisible();
  await press(page, 'f');
  await expect(b).toBeHidden();
});

// 21.2: 最大画面モード(最大化・グループを出しているとき)。タスクバーはページを並べ、h / l で最小化していないページを送る。
// m は今のページを最小化して次へ。数字 + G は、タイルモードではその番号のウィンドウ、最大画面モードではその番号のページ
test('最大画面モードの h / l・m・数字 + G とタスクバー', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'c.png'));
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'd.png'));
  await start(page, dew);
  await openAll(page, ['image.png', 'image.jpg', 'c.png', 'd.png']);
  const [a, b, c, d] = [win(page, 'image.png'), win(page, 'image.jpg'), win(page, 'c.png'), win(page, 'd.png')];
  // c と d のグループ。タイルモードのタスクバーはウィンドウを並べ、グループに入っているものに印を付ける
  await press(page, 'w', '3', ' ', '4', ' ', 'g', 'f', 'q');
  await expect(a).toBeVisible();
  await expect(taskbar(page)).toHaveText([/^1image\.png$/, /^2image\.jpg$/, /^3c\.png/, /^4d\.png/]);
  await expect(page.locator('.chip-group-mark')).toHaveCount(2);
  // タイルモードの数字 + G: その番号のウィンドウを選ぶ
  await press(page, '2', 'G');
  await expect(b).toHaveClass(/focused/);
  await expect(b).not.toHaveClass(/maximized/);
  // f で最大画面モード。タスクバーはページ(a・b・グループ)を並べ、番号もページに振る
  await press(page, 'f');
  await expect(taskbar(page)).toHaveText([/^1image\.png$/, /^2image\.jpg$/, /^3c\.png \+ d\.png$/]);
  await expect(page.locator('.chip-group-mark')).toHaveCount(0);
  // l で次のページ(グループ)、j / k でグループの中のウィンドウを選ぶ
  await press(page, 'l');
  await expect(c).toBeVisible();
  await expect(d).toBeVisible();
  await expect(a).toBeHidden();
  await expect(c).toHaveClass(/focused/);
  await press(page, 'j');
  await expect(d).toHaveClass(/focused/);
  await press(page, 'k');
  await expect(c).toHaveClass(/focused/);
  // 端では回り込む
  await press(page, 'l');
  await expect(a).toHaveClass(/maximized/);
  // m は今のページを最小化して次のページへ。h / l は最小化しているページを飛ばし、H / L は飛ばさない
  await press(page, 'm');
  await expect(b).toHaveClass(/maximized/);
  await expect(taskbar(page).nth(0)).toHaveClass(/minimized/);
  await press(page, 'l', 'l');
  await expect(b).toHaveClass(/maximized/);
  await press(page, 'H');
  await expect(a).toHaveClass(/maximized/);
  await expect(taskbar(page).nth(0)).toHaveClass(/minimized/);
  // グループも最小化できる
  await press(page, '3', 'G', 'm');
  await expect(taskbar(page).nth(2)).toHaveClass(/minimized/);
  await expect(b).toHaveClass(/maximized/);
  await press(page, 'l');
  await expect(page.getByRole('status')).toContainText('ほかに出せるページがありません');
  // 最小化しているページを H / L で出して m を押すと、最小化を解く(m は最小化の切り替え)
  await press(page, 'L');
  await expect(c).toBeVisible();
  await expect(taskbar(page).nth(2)).toHaveClass(/minimized/);
  await expect(page.locator('.canvas-hints')).toContainText('最小化を解く');
  await press(page, 'm');
  await expect(page.getByRole('status')).toContainText('最小化を解きました');
  await expect(taskbar(page).nth(2)).not.toHaveClass(/minimized/);
  await expect(c).toBeVisible();
  await press(page, 'm');
  await expect(taskbar(page).nth(2)).toHaveClass(/minimized/);
  await expect(b).toHaveClass(/maximized/);
  // タブを押すとそのページを出し、最小化していれば戻す。出しているページのタブを押すと最小化する
  await taskbar(page).nth(2).click();
  await expect(c).toBeVisible();
  await expect(taskbar(page).nth(2)).not.toHaveClass(/minimized/);
  await taskbar(page).nth(2).click();
  await expect(b).toHaveClass(/maximized/);
  // 番号のないページは知らせる
  await press(page, '9', 'G');
  await expect(page.getByRole('status')).toContainText('9 番はありません');
  // f でタイルモードへ。最小化した a は隠れる
  await press(page, 'f');
  await expect(a).toBeHidden();
  await expect(taskbar(page)).toHaveCount(4);
  // 最大化中の w H / J / K / L(入れ替え)はしない
  await press(page, 'f', 'w', 'L', 'q');
  await expect(page.getByRole('status')).toContainText('入れ替えできません');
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
  // グループを出している(最大画面モード): タスクバーはページ(b とグループ)
  await expect(taskbar(page)).toHaveText([/^1image\.jpg$/, /^2image\.png \+ c\.png$/]);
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
  await press(page, 'f', 'w', '1', 'g');
  await expect(taskbar(page)).toHaveText([/^1image\.png$/, /^2image\.jpg$/, /^3image\.png \+ c\.png$/]);
  await expect(a).toBeVisible();
  await expect(b).toBeHidden();
  await expect(c).toBeHidden();
  // > で今のページ(a だけのグループ)を後ろへ
  await press(page, '>');
  await expect(taskbar(page)).toHaveText([/^1image\.jpg$/, /^2image\.png$/, /^3image\.png \+ c\.png$/]);
  // 名前を変える
  await press(page, 'n');
  await page.getByRole('textbox', { name: 'グループの名前' }).fill('a だけ');
  await page.keyboard.press('Enter');
  await expect(taskbar(page).nth(1)).toHaveText(/a だけ/);
  // G で解く。タイルモードに戻り、タスクバーはウィンドウを並べる
  await press(page, 'G');
  await expect(taskbar(page)).toHaveCount(3);
  await press(page, 'q');

  // 最大画面モードでグループのタブを押すと最小化して次のページへ、もう一度押すと出す
  await press(page, 'w', '2', 'q', 'L');
  await expect(a).toBeVisible();
  await expect(b).toBeHidden();
  await page.getByRole('tab', { name: /グループ: image\.png \+ c\.png/ }).click();
  await expect(b).toHaveClass(/maximized/);
  await page.getByRole('tab', { name: /グループ: image\.png \+ c\.png/ }).click();
  await expect(b).toBeHidden();

  // グループ(出していること)はページを読み直しても戻る。グループのウィンドウを閉じると外れ、空になると消える
  await page.reload();
  await expect(page.getByRole('tab', { name: /グループ: image\.png \+ c\.png/ })).toBeVisible();
  await expect(b).toBeHidden();
  await expect(async () => {
    await page.keyboard.press('Shift');
    await expect(page.getByTestId('start-overlay')).toBeHidden({ timeout: 500 });
  }).toPass();
  await win(page, 'image.png').getByRole('button', { name: '閉じる' }).click();
  await expect(page.getByRole('tab', { name: /グループ: c\.png/ })).toBeVisible();
  await win(page, 'c.png').getByRole('button', { name: '閉じる' }).click();
  await expect(taskbar(page)).toHaveCount(1);
});

// 21.2: 表示倍率。ウィンドウごとの拡大・縮小(文書は文字の大きさ、画像・PDF は倍率)を使い、セットに入れる
test('ノーマルモードの + / - / = で、ウィンドウごとの拡大・縮小を使う', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'note.md'), '# 見出し\n\n本文\n');
  writeFileSync(join(dew.root, 't.csv'), 'a,b\n1,2\n3,4\n');
  await start(page, dew);
  await openAll(page, ['image.png', 'note.md', 'h264_aac.mp4', 't.csv']);
  // 文書: 文字の大きさを1段ずつ。下部のバーの表示も変わる
  await press(page, 'w', '2', 'q', '+');
  await expect(page.getByRole('status')).toContainText('表示倍率 115%');
  const doc = win(page, 'note.md');
  await expect(doc.getByRole('button', { name: '文字の大きさを元に戻す' })).toHaveText('115%');
  // 操作モードの - と同じもの
  await press(page, 'i', '-', '-', 'Escape');
  await expect(doc.getByRole('button', { name: '文字の大きさを元に戻す' })).toHaveText('90%');
  await press(page, '=');
  await expect(doc.getByRole('button', { name: '文字の大きさを元に戻す' })).toHaveText('100%');
  await press(page, '+');
  // 画像: 倍率を変え、= でフィットに戻す
  const level = win(page, 'image.png').locator('.zoom-level');
  await expect(level).not.toHaveText('');
  const fit = await level.innerText();
  await press(page, 'w', '1', 'q', '+');
  await expect(level).not.toHaveText(fit);
  const zoomed = await level.innerText();
  await press(page, '=');
  await expect(level).toHaveText(fit);
  await press(page, '+');
  await expect(level).toHaveText(zoomed);
  // 動画は拡大・縮小できないと知らせる
  await press(page, 'w', '3', 'q', '+');
  await expect(page.getByRole('status')).toContainText('拡大・縮小できません');
  // CSV は文字の大きさ(行の高さも変わる)
  const row = win(page, 't.csv').locator('.csv-tr').first();
  await expect(row).toBeVisible();
  const h0 = (await row.boundingBox())!.height;
  await press(page, 'w', '4', 'q', '+', '+');
  await expect(page.getByRole('status')).toContainText('表示倍率 130%');
  await expect.poll(async () => (await row.boundingBox())!.height).toBeGreaterThan(h0 * 1.2);
  // 読み直しても戻る(画像はフィットに対する倍率で戻す)
  await page.reload();
  await expect(async () => {
    await page.keyboard.press('Shift');
    await expect(page.getByTestId('start-overlay')).toBeHidden({ timeout: 500 });
  }).toPass();
  await expect(win(page, 'note.md').getByRole('button', { name: '文字の大きさを元に戻す' })).toHaveText('115%');
  await expect(win(page, 'image.png').locator('.zoom-level')).toHaveText(zoomed);
  await expect.poll(async () => (await win(page, 't.csv').locator('.csv-tr').first().boundingBox())?.height ?? 0).toBeGreaterThan(h0 * 1.2);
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

// 21.5: スライド用 Markdown。まずふつうの Markdown として出し、操作モードの s でスライドとして描く。
// 16:9 のページに分けて描き、操作モードの h / l でページを送る(スクロールしない)
test('dew: slide の Markdown を s でスライドにし、h / l で送る', async ({ page, dew }) => {
  writeFileSync(
    join(dew.root, 'deck.md'),
    ['---', 'dew: slide', 'paginate: true', '---', '![bg](image.png)', '# 表紙', '', '---', '# 2ページ目', '', '![w:200](image.jpg)', '', '---', '# 最後', '', '- まとめ'].join('\n'),
  );
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(dew.root, 'deck.md')]);
  const doc = page.getByTestId('document-window');
  const frame = doc.getByTestId('slide-frame');
  await expect(doc.getByTestId('doc-body')).toContainText('表紙');
  await expect(frame).toHaveCount(0);
  await expect(page.locator('.canvas-hints')).toContainText('スライド表示');
  await page.keyboard.press('s');
  await expect(page.getByRole('status')).toContainText('スライドとして表示します');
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
  // + は文字の大きさ(枠の中の文字が大きくなる)
  const size = () => frame.locator('h1').evaluate((h) => h.getBoundingClientRect().height);
  const before = await size();
  await page.keyboard.press('+');
  await expect.poll(size).toBeGreaterThan(before);
  // s でふつうの表示に戻す。読み直してもスライドの表示は覚えている
  await page.keyboard.press('s');
  await expect(frame).toHaveCount(0);
  await page.keyboard.press('s');
  await page.reload();
  await expect(page.getByTestId('document-window').getByTestId('slide-frame')).toBeVisible();
});

// 21.5: <!-- dew: slide --> の印(HTML のコメントなので、ふつうの Markdown の表示には出ない)。印がなければ s は知らせるだけ
// コードの中に書いた印(書き方の説明)は印として読まない。スライド用でなければ、ヒントの帯にスライドの表示と展開を出さない
test('<!-- dew: slide --> の印でもスライドになり、印がなければ s は知らせる', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'c.md'), ['<!-- dew: slide; paginate -->', '', '# 1枚目', '', '---', '', '# 2枚目'].join('\n'));
  writeFileSync(join(dew.root, 'plain.md'), '# ふつう\n\n先頭に `<!-- dew: slide -->` と書くとスライドになる\n\n---\n\n本文\n');
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(dew.root, 'c.md')]);
  const doc = win(page, 'c.md');
  await expect(doc.getByTestId('doc-body')).toContainText('1枚目');
  await expect(doc.getByTestId('doc-body')).not.toContainText('dew');
  await page.keyboard.press('s');
  await expect(doc.getByTestId('slide-page')).toHaveText('1 / 2');
  await expect(doc.getByTestId('slide-number')).toHaveText('1');
  dew.run([join(dew.root, 'plain.md')]);
  await expect(win(page, 'plain.md').getByTestId('doc-body')).toContainText('<!-- dew: slide -->');
  await expect(page.locator('.canvas-hints')).toContainText('ソース / 描画');
  await expect(page.locator('.canvas-hints')).not.toContainText('スライド表示');
  await page.keyboard.press('s');
  await expect(win(page, 'plain.md').getByTestId('slide-frame')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('スライド用の Markdown ではありません');
  await page.keyboard.press('E');
  await expect(page.getByRole('status')).toContainText('スライド用の Markdown ではありません');
});

// 21.4: スライドモード。バーとタイトルバーを隠し、→ / PageDown / Space で送る。スライド用 Markdown と PDF は中のページも送る。端で止まる
test('S のスライドモードで、ウィンドウ・スライドのページ・PDF のページを順に送る', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'deck.md'), ['---', 'dew: slide', '---', '# S1', '---', '# S2'].join('\n'));
  writeFileSync(join(dew.root, 'deck.pdf'), makePdf(['P1', 'P2']));
  await start(page, dew);
  await page.keyboard.press('Escape');
  for (const name of ['image.png', 'deck.md', 'deck.pdf']) {
    dew.run([join(dew.root, name)]);
    await expect(win(page, name)).toBeVisible();
    // スライド用 Markdown は、開いた直後の操作モードの s でスライドとして出す
    if (name === 'deck.md') {
      await expect(win(page, name).getByTestId('doc-body')).toContainText('S1');
      await page.keyboard.press('s');
      await expect(win(page, name).getByTestId('slide-frame')).toBeVisible();
    }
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
  // 数字 + G でその枚目へ(画像・スライド2枚・PDF 2ページの5枚)、gg で最初へ、G で最後へ、数字 + gg でもその枚目へ
  await press(page, '4', 'G');
  await expect(page.getByRole('status')).toContainText('4 / 5 枚目');
  await expect(win(page, 'deck.pdf')).toHaveClass(/maximized/);
  await expect(win(page, 'deck.pdf').locator('.pdf-page')).toHaveAttribute('data-page', '1');
  await press(page, 'g', 'g');
  await expect(win(page, 'image.png')).toHaveClass(/maximized/);
  await press(page, 'G');
  await expect(win(page, 'deck.pdf').locator('.pdf-page')).toHaveAttribute('data-page', '2');
  await press(page, '3', 'g', 'g');
  await expect(win(page, 'deck.md')).toHaveClass(/maximized/);
  await expect(slideFrame).toHaveAttribute('data-page', '2');
  await press(page, 'Home');
  await expect(win(page, 'image.png')).toHaveClass(/maximized/);
  await press(page, '9', '9', 'G');
  await expect(page.getByRole('status')).toContainText('5 / 5 枚目');
  await press(page, '3', 'G');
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

// ウィンドウ操作モードは右下の小さな札で示し、キーはヒントの帯に出す
test('ウィンドウ操作モードの表示は小さな札とヒントの帯だけ', async ({ page, dew }) => {
  await start(page, dew);
  await openAll(page, ['image.png']);
  await press(page, 'w');
  const badge = page.getByTestId('window-mode');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText('ウィンドウ操作モード');
  expect((await badge.boundingBox())!.height).toBeLessThan(60);
  await expect(page.locator('.canvas-hints')).toContainText('グループ');
  await press(page, 'q');
  await expect(badge).toBeHidden();
});

// 比較ウィンドウの操作モードの h / l で、並べる・スライダー・差分を切り替える
test('比較ウィンドウの h / l で表示を切り替える', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'b.png'));
  await start(page, dew);
  for (const name of ['image.png', 'b.png']) {
    await current(page).getByRole('option', { name, exact: true }).click();
    await page.keyboard.press(' ');
  }
  await page.keyboard.press('c');
  const cmp = page.getByTestId('compare-window');
  await expect(cmp.getByRole('radio', { name: '並べる' })).toHaveAttribute('aria-checked', 'true');
  // 開いた直後は操作モード
  await press(page, 'l');
  await expect(cmp.getByRole('radio', { name: 'スライダー' })).toHaveAttribute('aria-checked', 'true');
  await press(page, 'l');
  await expect(cmp.getByRole('radio', { name: '差分' })).toHaveAttribute('aria-checked', 'true');
  await press(page, 'h', 'h', 'h');
  await expect(cmp.getByRole('radio', { name: '差分' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.canvas-hints')).toContainText('比較の表示');
  // スライダーの表示では、← / → で境目を動かす
  await press(page, 'h');
  await expect(cmp.getByRole('radio', { name: 'スライダー' })).toHaveAttribute('aria-checked', 'true');
  const handle = cmp.getByTestId('compare-handle');
  await expect(handle).toHaveAttribute('style', /left: 50%/);
  await press(page, 'ArrowRight', 'ArrowRight');
  await expect(handle).toHaveAttribute('style', /left: 60%/);
  await press(page, 'ArrowLeft');
  await expect(handle).toHaveAttribute('style', /left: 55%/);
});

// 21.9: キャンバスで Space で選んだウィンドウから、w c で比較ウィンドウを作る(画像・動画だけ。元のウィンドウは残る)
test('キャンバスで選んだウィンドウを w c で比較する', async ({ page, dew }) => {
  cpSync(join(dew.root, 'image.png'), join(dew.root, 'b.png'));
  writeFileSync(join(dew.root, 'note.md'), '# メモ\n');
  await start(page, dew);
  await openAll(page, ['image.png', 'b.png', 'note.md']);
  // 1つだけでは作らない
  await press(page, 'w', '1', ' ', 'c');
  await expect(page.getByRole('status')).toContainText('2つ以上選んでください');
  await press(page, '2', ' ', '3', ' ', 'c');
  const cmp = page.getByTestId('compare-window');
  await expect(cmp).toBeVisible();
  await expect(page.getByRole('status')).toContainText('画像・動画でない 1 件は、比較に入れていません');
  await expect(page.locator('section.window')).toHaveCount(4);
  await expect(page.getByTestId('window-mode')).toBeHidden();
});

// 21.8: w # でタイルの列と行の数を決める(グループを出しているときは、そのグループ)。空欄は自動
test('w # でタイルを横に3つ並べる', async ({ page, dew }) => {
  for (const n of [1, 2, 3, 4]) cpSync(join(dew.root, 'image.png'), join(dew.root, `p${n}.png`));
  await start(page, dew);
  await openAll(page, ['p1.png', 'p2.png', 'p3.png']);
  const tops = async (names: string[]) => Promise.all(names.map(async (n) => Math.round((await win(page, n).boundingBox())!.y)));
  // 自動では 2 列(2 段)
  expect(new Set(await tops(['p1.png', 'p2.png', 'p3.png'])).size).toBe(2);
  await press(page, 'w', '#');
  await page.getByRole('textbox', { name: '列(横に並べる数)' }).fill('3');
  await page.getByRole('textbox', { name: '行(縦に並べる数)' }).fill('1');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText('列 3 × 行 1');
  await expect.poll(async () => new Set(await tops(['p1.png', 'p2.png', 'p3.png'])).size).toBe(1);
  // 読めない数は知らせて閉じない
  await press(page, '#');
  await page.getByRole('textbox', { name: '列(横に並べる数)' }).fill('0');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText('1〜12 の数');
  await page.getByRole('textbox', { name: '列(横に並べる数)' }).fill('');
  await page.getByRole('textbox', { name: '行(縦に並べる数)' }).fill('');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText('自動に戻しました');
  await expect.poll(async () => new Set(await tops(['p1.png', 'p2.png', 'p3.png'])).size).toBe(2);
  // グループを出しているときは、そのグループだけ
  await press(page, 'a', 'g', '#');
  await page.getByRole('textbox', { name: '列(横に並べる数)' }).fill('1');
  await page.keyboard.press('Enter');
  await expect.poll(async () => new Set((await Promise.all(['p1.png', 'p2.png', 'p3.png'].map(async (n) => Math.round((await win(page, n).boundingBox())!.x))))).size).toBe(1);
  // 読み直しても戻る
  await page.reload();
  await expect.poll(async () => new Set((await Promise.all(['p1.png', 'p2.png', 'p3.png'].map(async (n) => Math.round((await win(page, n).boundingBox())!.x))))).size).toBe(1);
});

// Markdown の操作モードの H は、ウィンドウの中で前に見ていた文書へだけ戻る(Home へは戻らない)
test('Markdown の H は、ウィンドウの中の前の文書がなければ何もしない', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'a.md'), '# A\n\n[b](b.md)\n');
  writeFileSync(join(dew.root, 'b.md'), '# B\n');
  await start(page, dew);
  await current(page).getByRole('option', { name: 'a.md', exact: true }).click();
  await page.keyboard.press('Enter');
  const doc = page.getByTestId('document-window');
  await expect(doc.getByTestId('doc-body')).toContainText('A');
  await expect(doc.getByRole('button', { name: /^戻る/ })).toBeDisabled();
  await press(page, 'H');
  await expect(page.getByRole('status')).toContainText('前に見ていた文書はありません');
  await expect(page.getByTestId('canvas')).toBeVisible();
  // リンクで移ったあとは戻れる
  await press(page, 'f');
  const hint = doc.getByTestId('link-hint').and(doc.locator('[data-href="b.md"]'));
  await expect(hint).toBeVisible();
  for (const ch of (await hint.textContent())!) await page.keyboard.press(ch);
  await expect(doc.getByTestId('doc-body').locator('h1')).toHaveText('B');
  await press(page, 'H');
  await expect(doc.getByTestId('doc-body').locator('h1')).toHaveText('A');
  await expect(page.getByTestId('canvas')).toBeVisible();
});

// タイルで小さくなった Markdown の下部のバーは、折り返してはみ出さない。文字コードはアイコンのボタン
test('狭い Markdown のウィンドウでも下部のバーがはみ出さない', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'note.md'), '# 見出し\n');
  for (const n of [1, 2, 3, 4, 5]) cpSync(join(dew.root, 'image.png'), join(dew.root, `p${n}.png`));
  await page.setViewportSize({ width: 1000, height: 700 });
  await start(page, dew);
  await openAll(page, ['note.md', 'p1.png', 'p2.png', 'p3.png', 'p4.png', 'p5.png']);
  const bar = win(page, 'note.md').getByTestId('doc-status');
  await expect(bar).toBeVisible();
  expect((await win(page, 'note.md').boundingBox())!.width).toBeLessThan(460);
  expect(await bar.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  // 戻る・進むは左に寄せる
  const back = (await bar.getByRole('button', { name: /^戻る/ }).boundingBox())!;
  expect(back.x - (await bar.boundingBox())!.x).toBeLessThan(16);
  const enc = win(page, 'note.md').getByTestId('doc-encoding');
  await expect(enc).toHaveAttribute('data-encoding', 'UTF-8');
  await expect(enc).toHaveText('');
  // ボタンが重ならない
  const boxes = await bar.locator('button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]));
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i]!, boxes[j]!];
      expect(a[0]! < b[2]! - 1 && b[0]! < a[2]! - 1 && a[1]! < b[3]! - 1 && b[1]! < a[3]! - 1).toBe(false);
    }
});

// 中くらいの幅(2 x 2 のタイル)でも、戻る・進むとほかのボタンが重ならない
test('2 x 2 のタイルの Markdown の下部のバーのボタンが重ならない', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'note.md'), '# 見出し\n');
  for (const n of [1, 2, 3]) cpSync(join(dew.root, 'image.png'), join(dew.root, `p${n}.png`));
  for (const width of [1000, 1200, 1400]) {
    await page.setViewportSize({ width, height: 800 });
    if (width === 1000) {
      await start(page, dew);
      await openAll(page, ['note.md', 'p1.png', 'p2.png', 'p3.png']);
    }
    const bar = win(page, 'note.md').getByTestId('doc-status');
    await expect(bar).toBeVisible();
    expect(await bar.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    const boxes = await bar.locator('button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i]!, boxes[j]!];
        expect(a[0]! < b[2]! - 1 && b[0]! < a[2]! - 1 && a[1]! < b[3]! - 1 && b[1]! < a[3]! - 1).toBe(false);
      }
  }
});

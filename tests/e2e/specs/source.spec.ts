// 21.6: ソースコードを色分けして開く。Markdown・HTML は描いて出し、操作モードの c でソースの表示と切り替える(ADR 0044)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, start, test } from '../lib/dew';

// .ts が MPEG-TS の動画なら動画として開く(中身での見分けはサーバの単体テスト)
test('ソースコードは言語ごとに色分けし、動画でない .ts は TypeScript として開く', async ({ page, dew }) => {
  const t = join(dew.root, 'src');
  mkdirSync(t);
  writeFileSync(join(t, 'main.py'), 'def hello():\n    return 1\n');
  writeFileSync(join(t, 'Makefile'), 'all:\n\techo hi\n');
  writeFileSync(join(t, 'app.ts'), 'export const answer: number = 42;\n');
  await start(page, dew);
  await page.keyboard.press('Escape');
  for (const [name, lang, text] of [['main.py', 'python', 'def hello'], ['Makefile', 'makefile', 'echo hi'], ['app.ts', 'typescript', 'answer']] as const) {
    dew.run([join(t, name)]);
    const win = page.locator('section.window').and(page.getByLabel(name, { exact: true }));
    await expect(win.getByTestId('doc-body')).toContainText(text);
    await expect(win.locator('pre code')).toHaveClass(new RegExp(`language-${lang}`));
    await expect(win.locator('pre code span[class^="hljs-"]').first()).toBeVisible();
    // ソースコードには、描いた表示との切り替えはない
    await expect(win.getByRole('button', { name: /^ソース/ })).toHaveCount(0);
  }
});

// 色分けできない Dockerfile などは、文字だけで開いて知らせる。.txt はもともと色分けがないので知らせない
test('Dockerfile などの色分けできないファイルも開き、色分けに対応していないと知らせる', async ({ page, dew }) => {
  const t = join(dew.root, 'docker');
  mkdirSync(t);
  writeFileSync(join(t, 'Dockerfile'), 'FROM debian:bookworm\nRUN apt-get update\n');
  writeFileSync(join(t, '.dockerignore'), 'node_modules\ntarget\n');
  writeFileSync(join(t, 'memo.txt'), 'ただのメモ\n');
  await start(page, dew);
  await page.keyboard.press('Escape');
  for (const [name, text, plain] of [['Dockerfile', 'FROM debian', true], ['.dockerignore', 'node_modules', true], ['memo.txt', 'ただのメモ', false]] as const) {
    dew.run([join(t, name)]);
    const win = page.locator('section.window').and(page.getByLabel(name, { exact: true }));
    await expect(win.getByTestId('doc-body')).toContainText(text);
    await expect(win.locator('pre code span[class^="hljs-"]')).toHaveCount(0);
    await expect(win.getByTestId('doc-plain')).toHaveCount(plain ? 1 : 0);
    if (plain) await expect(win.getByTestId('doc-plain')).toHaveText('色分けに対応していない形式です');
  }
});

test('HTML は描いて出し(スクリプトは動かさない)、c でソースと切り替える', async ({ page, dew }) => {
  const site = join(dew.root, 'site');
  mkdirSync(site);
  const filler = Array.from({ length: 80 }, (_, i) => `<p>行 ${i}</p>`).join('\n');
  writeFileSync(
    join(site, 'index.html'),
    `<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body>
<h1 id="title">見出し</h1><p id="js">スクリプトなし</p><script>document.getElementById('js').textContent = '動いた';</script>
${filler}
<p><a href="next.md">次の文書</a></p><p>末尾の目印</p></body></html>`,
  );
  writeFileSync(join(site, 'style.css'), 'h1 { color: rgb(255, 0, 0); }');
  writeFileSync(join(site, 'next.md'), '# 次の文書\n');
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(site, 'index.html')]);
  const doc = page.getByTestId('document-window');
  const inner = doc.frameLocator('[data-testid="html-frame"]');
  // 相対パスの CSS が効き、スクリプトは動かない
  await expect(inner.locator('h1')).toHaveText('見出し');
  await expect(inner.locator('h1')).toHaveCSS('color', 'rgb(255, 0, 0)');
  await expect(inner.locator('#js')).toHaveText('スクリプトなし');
  // 高さを中身に合わせ、スクロールはウィンドウの側(j で動く)
  const scroll = doc.getByTestId('doc-scroll');
  await page.keyboard.press('j');
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  // 検索は描いた HTML の中も探す
  await page.keyboard.press('/');
  await page.keyboard.type('末尾の目印');
  await page.keyboard.press('Enter');
  await expect(doc.getByTestId('doc-status')).toContainText('1 / 1');
  // ヒントの帯と下部のバーに切り替えが出る
  await expect(page.locator('.canvas-hints')).toContainText('ソース / 描画');
  const toggle = doc.getByRole('button', { name: /^ソース/ });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  // c でソース(色分けしたコード)へ、もう一度で描いた表示へ
  await page.keyboard.press('c');
  await expect(page.getByRole('status')).toContainText('ソースを表示します');
  await expect(doc.locator('pre code')).toHaveClass(/language-xml/);
  await expect(doc.locator('pre code')).toContainText('<h1 id="title">');
  await expect(doc.getByTestId('html-frame')).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(inner.locator('h1')).toHaveText('見出し');
  // 中を押してフォーカスが移っても、キーは dew のキーとして効く
  await inner.locator('h1').click();
  await page.keyboard.press('G');
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2)).toBe(true);
  // 中のリンクは dew で開く(Markdown はこのウィンドウの中で移る)
  await inner.getByRole('link', { name: '次の文書' }).click();
  await expect(doc.getByTestId('doc-body').locator('h1')).toHaveText('次の文書');
});

test('Markdown も c でソースを出し、スライド用 Markdown ではスライドの表示より優先する', async ({ page, dew }) => {
  writeFileSync(join(dew.root, 'note.md'), '<!-- dew: slide -->\n\n# 表紙\n\n**太字**\n');
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(dew.root, 'note.md')]);
  const doc = page.getByTestId('document-window');
  await expect(doc.getByTestId('doc-body').locator('h1')).toHaveText('表紙');
  await page.keyboard.press('c');
  await expect(doc.locator('pre code')).toHaveClass(/language-markdown/);
  await expect(doc.locator('pre code')).toContainText('**太字**');
  // スライドにしても、ソースのまま。c で戻すとスライドで出す
  await page.keyboard.press('s');
  await expect(doc.locator('pre code')).toContainText('# 表紙');
  await page.keyboard.press('c');
  await expect(doc.getByTestId('slide-frame')).toContainText('表紙');
  await page.keyboard.press('c');
  await expect(doc.locator('pre code')).toContainText('# 表紙');
});

// 試験版: J で HTML の JS を動かす。dew と別のオリジンで描き、使えない保存は知らせる。Esc で dew にキーが戻る(ADR 0045)
test('J で HTML の JS を動かし、localStorage は使えないと知らせ、Esc で dew に戻る', async ({ page, dew }) => {
  const filler = Array.from({ length: 80 }, (_, i) => `<p>行 ${i}</p>`).join('\n');
  writeFileSync(
    join(dew.root, 'app.html'),
    `<!doctype html><html><head><script src="app.js"></script></head><body><p id="out">止まっている</p><button id="save">保存</button>${filler}</body></html>`,
  );
  writeFileSync(
    join(dew.root, 'app.js'),
    `addEventListener('DOMContentLoaded', () => {
  document.getElementById('out').textContent = '動いた';
  document.getElementById('save').onclick = () => localStorage.setItem('a', '1');
});`,
  );
  await start(page, dew);
  await page.keyboard.press('Escape');
  dew.run([join(dew.root, 'app.html')]);
  const doc = page.getByTestId('document-window');
  const frame = doc.locator('[data-testid="html-frame"]');
  const inner = doc.frameLocator('[data-testid="html-frame"]');
  await expect(inner.locator('#out')).toHaveText('止まっている');
  await expect(page.locator('.canvas-hints')).toContainText('JS(試験版)');
  await page.keyboard.press('J');
  await expect(page.getByRole('status')).toContainText('JS を動かします');
  await expect(frame).toHaveAttribute('data-scripts', 'true');
  await expect(inner.locator('#out')).toHaveText('動いた');
  // j のスクロールは中へ送る。検索などは使えないと知らせる
  const top = () => inner.locator('html').evaluate((el) => el.ownerDocument.scrollingElement!.scrollTop);
  await page.keyboard.press('G');
  await expect.poll(top).toBeGreaterThan(0);
  await page.keyboard.press('g');
  await page.keyboard.press('g');
  await expect.poll(top).toBe(0);
  await page.keyboard.press('/');
  await expect(page.getByRole('status')).toContainText('JS を動かしている間は使えません');
  // localStorage を使うと、固まらずに知らせる
  await inner.locator('#save').click();
  await expect(page.getByRole('status')).toContainText('localStorage を使おうとしましたが');
  // 中を押したあとは、Esc で dew に戻ってキーが効く
  await page.keyboard.press('Escape');
  await page.keyboard.press('J');
  await expect(page.getByRole('status')).toContainText('JS を止めました');
  await expect(inner.locator('#out')).toHaveText('止まっている');
});

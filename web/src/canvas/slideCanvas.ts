// スライド用 Markdown とキャンバス(21.7)。スライド用 Markdown をキャンバスのウィンドウに広げる(ウィンドウのセットにする)のと、
// その逆の、キャンバスのページをスライド用 Markdown に書き出すのを受け持つ。書き出したものを広げると、同じページの並びに戻る
import { basename } from '../format';
import { resolvePath } from '../doc/links';
import type { SlidePlan } from '../doc/slides';
import { gridText, parseGrid, type Grid } from './layout';
import { SET_FORMAT, SET_VERSION, type SetGroup, type SetWindow, type WindowSet } from './sets';

/**
 * スライド用 Markdown を、キャンバスに広げるウィンドウのセットにする。ページごとに、文章があればスライドのウィンドウ(そのページの
 * 文章だけを描く)を先に置き、続けてファイルのウィンドウを置く。ウィンドウが2つ以上のページはグループにする。
 * ファイルの種類はまだ分からないので other にしておく(開くときに確かめる)。最初のページを出した状態にする
 */
export function slideSet(plan: SlidePlan, path: string, now = new Date()): WindowSet {
  const windows: SetWindow[] = [];
  const groups: SetGroup[] = [];
  let first: { window?: number; group?: number } | null = null;
  plan.pages.forEach((page, i) => {
    const wins: SetWindow[] = [];
    if (page.hasText) wins.push({ path, media: 'markdown', slide: i, ...(page.zoom !== undefined && { zoom: page.zoom }) });
    for (const block of page.blocks) {
      const files = block.files.map((f) => {
        const target = resolvePath(path, f.src.replace(/[?#].*$/, ''));
        return { ...f, target, title: f.label && f.label !== basename(target) ? f.label : undefined };
      });
      if (block.compare && files.length >= 2) {
        wins.push({ path: files[0]!.target, media: 'other', members: files.map((f) => ({ path: f.target, media: 'other' })) });
        continue;
      }
      for (const f of files) wins.push({ path: f.target, media: 'other', ...(f.title && { title: f.title }), ...(f.zoom !== undefined && { zoom: f.zoom }) });
    }
    if (!wins.length) return;
    const start = windows.length;
    windows.push(...wins);
    if (wins.length === 1) {
      first ??= { window: start };
      return;
    }
    const grid = page.grid ? parseGrid(page.grid) : null;
    first ??= { group: groups.length };
    groups.push({ at: windows.length, members: wins.map((_, k) => start + k), ...(grid && (grid.cols || grid.rows) && { grid }) });
  });
  const f = first as { window?: number; group?: number } | null;
  return {
    format: SET_FORMAT,
    version: SET_VERSION,
    savedAt: now.toISOString(),
    layout: 'tile',
    maximized: f?.window ?? null,
    focused: f?.window ?? (f?.group !== undefined ? groups[f.group]!.members[0]! : null),
    windows,
    ...(groups.length && { groups }),
    ...(f?.group !== undefined && { stage: f.group }),
  };
}

/** 書き出すときのウィンドウ(キャンバスのタスクバーの並び。グループも入る) */
export type SlideSource = {
  id: number;
  path: string;
  media: string;
  members?: { path: string; media: string }[];
  title?: string;
  zoom?: number;
  slide?: number;
  group?: number[];
  grid?: Grid;
};

/** `from` のディレクトリから見た `to` の相対パス */
export function relativePath(from: string, to: string): string {
  const a = from.split('/').filter(Boolean);
  const b = to.split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.';
}

/** Markdown に書くパス。% は %25 にし、空白や括弧があれば <> で囲む */
function mdPath(p: string): string {
  const s = p.replace(/%/g, '%25');
  return /[\s()<>]/.test(s) ? `<${s}>` : s;
}

/** 表示倍率の指示(1 なら書かない) */
const zoomNote = (z: number | undefined) => (z !== undefined && z !== 1 ? `<!-- dew: zoom ${Math.round(z * 1000) / 1000} -->` : '');

/**
 * キャンバスのページ(グループと、グループに入っていないウィンドウ。タスクバーの並び)を、スライド用 Markdown にする(21.7)。
 * 画像は `![](a.png)`、ほかのファイルは `[a.csv](a.csv)` の行にし、グループのファイルは同じ行に並べる(ふつうの Markdown の
 * 表示でも横に並ぶ)。比較ウィンドウは `<!-- dew: compare -->` の次の行に、スライドのウィンドウはそのページの文章を書く。
 * dir は書き出す先のディレクトリ(サーバー側に保存するとき。パスをそこからの相対パスにする。なければ絶対パス)。
 * sectionText はスライドのウィンドウのページの文章(読めなければ null。ファイルへのリンクにする)。ライブウィンドウは渡さない
 */
export function slidesMarkdown(items: SlideSource[], dir: string | null, sectionText: (path: string, index: number) => string | null): string {
  const ws = items.filter((w) => !w.group);
  const grouped = new Set(items.flatMap((g) => g.group ?? []));
  const pages = items.filter((w) => (w.group ? w.group.length > 0 : !grouped.has(w.id)));
  const ref = (p: string) => mdPath(dir ? relativePath(dir, p) : p);
  const file = (path: string, media: string, title?: string) =>
    media === 'image' ? `![${title ?? ''}](${ref(path)})` : `[${title || basename(path)}](${ref(path)})`;
  const out = pages.map((page) => {
    const members = page.group ? page.group.map((id) => ws.find((w) => w.id === id)).filter((w): w is SlideSource => !!w) : [page];
    const blocks: string[] = [];
    if (page.group && page.grid && gridText(page.grid)) blocks.push(`<!-- dew: layout ${gridText(page.grid)} -->`);
    let line: string[] = [];
    const flush = () => {
      if (line.length) blocks.push(line.join(' '));
      line = [];
    };
    let textZoom = false;
    for (const w of members) {
      if (w.slide !== undefined) {
        const text = sectionText(w.path, w.slide);
        if (text !== null) {
          flush();
          if (!textZoom && zoomNote(w.zoom)) blocks.push(zoomNote(w.zoom));
          textZoom = true;
          blocks.push(text.trim());
          continue;
        }
      }
      if (w.members) {
        flush();
        blocks.push(`<!-- dew: compare -->\n${w.members.map((m) => file(m.path, m.media)).join(' ')}`);
        continue;
      }
      line.push(file(w.path, w.media, w.title) + zoomNote(w.zoom));
    }
    flush();
    return blocks.filter(Boolean).join('\n\n');
  });
  // 印は最初のページの先頭に(印だけのページを作らない)
  return `<!-- dew: slide -->\n\n${out.filter((x) => x !== '').join('\n\n---\n\n')}\n`;
}

/** 書き出す名前: dew-slides-年月日-時分秒.md */
export function slidesFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `dew-slides-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.md`;
}

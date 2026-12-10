// CSV の表全体・選んだ範囲を画像にする(20.3)。画面の表は見えている行と列しか作らないので、同じクラスの表を
// 画面の外(透明)に組み立て、見えている範囲を描くときと同じ描き方(snapshot.ts の drawBoxes)で描く。
// 並べ替え・フィルター・隠した列・固定・表示名・小数の桁・マーク・条件付き強調は画面のとおり。選択中のセルと検索の強調は入れない
import { drawBoxes, fitLong, newCanvas, opaque } from '../canvas/snapshot';

/** 画像にする行の上限(これより多ければ先頭から) */
export const SHOT_MAX_ROWS = 500;

export type ShotColumn = { col: number; label: string; width: number; numeric: boolean; pinned: boolean; sort?: string };
/** 1行。cells は表示する文字(空のセルは null)。rule は条件付き強調の色 */
export type ShotRow = { row: number; cells: (string | null)[]; marked: boolean; rule?: string };
export type TableSizes = { row: number; head: number; rownum: number };

/** 範囲: 並べ替え・フィルター後の位置 p0〜p1 と、表示している並びの列 */
export type ShotRange = { p0: number; p1: number; cols: number[] };

/** CSV のウィンドウが、スクリーンショットモードと「ウィンドウ全体」のコピーに渡す入口 */
export type CsvShot = {
  /** 表示している列の並び(元の列番号。固定した列が先) */
  order: () => number[];
  /** 選択中のセル(位置と元の列番号) */
  current: () => { pos: number; col: number };
  /** 並べ替え・フィルター後の行数 */
  total: () => number;
  /** そのセルが見えるようにスクロールする(選択中のセルは変えない) */
  reveal: (pos: number, col: number) => void;
  /** 範囲(なければ表全体)を画像にする。行が多すぎて切ったときは note に伝える文 */
  capture: (range?: ShotRange) => Promise<{ canvas: HTMLCanvasElement; note?: string }>;
};

function div(className: string, style: Partial<CSSStyleDeclaration>, text?: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = className;
  Object.assign(d.style, style);
  if (text !== undefined) d.textContent = text;
  return d;
}

/** 画面の表と同じクラスの表を組み立てる(見出し、行番号、セル) */
export function buildTable(cols: ShotColumn[], rows: ShotRow[], z: TableSizes): HTMLDivElement {
  const width = z.rownum + cols.reduce((s, c) => s + c.width, 0);
  const height = z.head + rows.length * z.row;
  const root = div('csv-scroll csv-shot', {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${width}px`,
    height: `${height}px`,
    overflow: 'visible',
    opacity: '0',
    pointerEvents: 'none',
    zIndex: '-1',
  });
  const inner = div('csv-inner', { width: `${width}px`, height: `${height}px` });
  const head = div('csv-head', { width: `${width}px` });
  head.append(div('csv-corner', { width: `${z.rownum}px` }));
  for (const c of cols) {
    const th = div(`csv-th${c.numeric ? ' num' : ''}${c.pinned ? ' pinned' : ''}`, { width: `${c.width}px` });
    const name = document.createElement('span');
    name.className = 'csv-th-name';
    name.textContent = c.label;
    th.append(name);
    if (c.sort) {
      const s = document.createElement('span');
      s.className = 'csv-th-sort';
      s.textContent = c.sort;
      th.append(s);
    }
    head.append(th);
  }
  inner.append(head);
  rows.forEach((r, i) => {
    const tr = div(`csv-tr${r.marked ? ' marked' : ''}${r.rule ? ` rule-${r.rule}` : ''}`, { top: `${z.head + i * z.row}px`, width: `${width}px` });
    tr.append(div('csv-rownum', { width: `${z.rownum}px` }, String(r.row)));
    cols.forEach((c, j) => {
      const v = r.cells[j] ?? null;
      tr.append(div(`csv-td${c.numeric ? ' num' : ''}${v === null ? ' null' : ''}${c.pinned ? ' pinned' : ''}`, { width: `${c.width}px` }, v ?? '—'));
    });
    inner.append(tr);
  });
  root.append(inner);
  return root;
}

/** 組み立てた表を host の中に置いて描き、すぐに外す。大きすぎれば右と下を切る(cut) */
export function drawTable(host: HTMLElement, cols: ShotColumn[], rows: ShotRow[], z: TableSizes): { canvas: HTMLCanvasElement; cut: boolean } {
  const root = buildTable(cols, rows, z);
  host.append(root);
  try {
    const r = root.getBoundingClientRect();
    const fit = fitLong(r.width, r.height);
    const [canvas, ctx] = newCanvas(fit.w * fit.k, fit.h * fit.k);
    const bg = getComputedStyle(root).backgroundColor;
    ctx.fillStyle = opaque(bg) ? bg : getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const clip = { x: r.left, y: r.top, w: fit.w, h: fit.h };
    drawBoxes(ctx, root, clip, clip, fit.k);
    return { canvas, cut: fit.cut };
  } finally {
    root.remove();
  }
}

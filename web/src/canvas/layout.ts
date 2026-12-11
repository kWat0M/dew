// キャンバス上のウィンドウ配置(4.2)。1つなら最大化、2つ以上はタイル(左右・グリッド)か自由配置

export type Rect = { x: number; y: number; w: number; h: number };
export type Dir = 'h' | 'j' | 'k' | 'l';

const GAP = 8;

/** タイルの列と行の数(決めたものだけ。決めていなければ自動)。キャンバス全体かグループごとに決める */
export type Grid = { cols?: number; rows?: number };

/**
 * タイル配置。自動では、2つは左右、それ以上は列数 ceil(√n) のグリッド。
 * 列と行を決めていれば、その数のマスに並べる(足りなければ列の数を保って行を増やす。列だけ・行だけでもよい)
 */
export function tile(n: number, width: number, height: number, grid?: Grid): Rect[] {
  if (n === 0) return [];
  const cols = grid?.cols ?? (grid?.rows ? Math.ceil(n / grid.rows) : n === 2 ? 2 : Math.ceil(Math.sqrt(n)));
  const rows = Math.max(grid?.cols ? (grid.rows ?? 1) : 1, Math.ceil(n / cols));
  const w = (width - GAP * (cols + 1)) / cols;
  const h = (height - GAP * (rows + 1)) / rows;
  return Array.from({ length: n }, (_, i) => ({
    x: GAP + (i % cols) * (w + GAP),
    y: GAP + Math.floor(i / cols) * (h + GAP),
    w,
    h,
  }));
}

/** 列と行の数として読む範囲 */
export const GRID_MAX = 12;

/** 「3x1」のような書き方(列 x 行。片方は空でもよい。x は × や * でもよい)を読む。読めなければ null */
export function parseGrid(s: string): Grid | null {
  const m = /^\s*(\d*)\s*[x×*]\s*(\d*)\s*$/i.exec(s);
  if (!m) return null;
  const read = (v: string) => (v === '' ? undefined : Number(v));
  const cols = read(m[1]!);
  const rows = read(m[2]!);
  const ok = (v: number | undefined) => v === undefined || (Number.isInteger(v) && v >= 1 && v <= GRID_MAX);
  if (!ok(cols) || !ok(rows)) return null;
  return { ...(cols && { cols }), ...(rows && { rows }) };
}

/** 決めた列と行の数を「3x1」の形にする(自動なら空) */
export function gridText(g: Grid | undefined): string {
  return g && (g.cols || g.rows) ? `${g.cols ?? ''}x${g.rows ?? ''}` : '';
}

/** 自由配置の初期位置。少しずつずらして重ねる */
export function cascade(index: number, width: number, height: number): Rect {
  const w = Math.max(320, width * 0.5);
  const h = Math.max(240, height * 0.55);
  const step = 32 * (index % 8);
  return { x: GAP + step, y: GAP + step, w, h };
}

/** `from` から見て `dir` の方向にある、いちばん近いウィンドウの番号 */
export function neighbor(rects: readonly Rect[], from: number, dir: Dir): number | null {
  const a = rects[from];
  if (!a) return null;
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  let best: number | null = null;
  let bestScore = Infinity;
  rects.forEach((b, i) => {
    if (i === from) return;
    const dx = b.x + b.w / 2 - ca.x;
    const dy = b.y + b.h / 2 - ca.y;
    const along = { h: -dx, l: dx, k: -dy, j: dy }[dir];
    const across = dir === 'h' || dir === 'l' ? Math.abs(dy) : Math.abs(dx);
    if (along <= 1) return;
    const score = along + across * 2;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

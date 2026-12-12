// ウィンドウのセット(20.2): キャンバスで開いているウィンドウ(ファイル・比較の組み合わせ・付けた名前・並び順・配置)を
// JSON にして書き出し、読み込んで開き直す。ページを読み直したときの自動の復元にも同じ形を使う。
// ライブウィンドウはアプリが動いている間だけのものなので入れない
import { api } from '../api/http';
import { basename, dirname, join } from '../format';
import type { MediaKind } from '../protocol/MediaKind';
import type { Win } from './Canvas';
import type { CompareMode, Member } from './CompareWindow';
import { GRID_MAX, type Grid, type Rect } from './layout';

export const SET_FORMAT = 'dew-canvas';
export const SET_VERSION = 1;

/** セットの中の1つのウィンドウ */
export type SetWindow = {
  path: string;
  media: MediaKind;
  /** 比較ウィンドウのファイル(先頭が基準) */
  members?: Member[];
  /** 付けた名前(20.1) */
  title?: string;
  /** 比較ウィンドウの表示 */
  compareMode?: CompareMode;
  /** 自由配置の位置と大きさ(キャンバスの幅・高さに対する割合) */
  rect?: Rect;
  minimized?: boolean;
  /** 表示倍率(21.2。文書・CSV は文字の大きさ、PDF は幅に合わせた大きさ、画像はフィットに対する倍率)。1 なら入れない */
  zoom?: number;
  /** スライド用 Markdown の1ページだけを出すウィンドウ(キャンバスに広げたもの。21.7)。ページの番号(0 始まり) */
  slide?: number;
  /** スライド用 Markdown をスライドとして出す(21.5) */
  deck?: boolean;
  /** Markdown・HTML をソースで出す(21.6) */
  source?: boolean;
};

/** グループ(21.3)。at はグループのタブの前にあるウィンドウの数、members は windows の番号。grid は列と行の数(21.8) */
export type SetGroup = { at: number; members: number[]; title?: string; minimized?: boolean; grid?: Grid };

/** 表示倍率として読む範囲(21.2。細かい範囲はウィンドウの種類ごとに、ウィンドウが決める) */
export const ZOOM_MIN = 1 / 32;
export const ZOOM_MAX = 64;

export type WindowSet = {
  format: typeof SET_FORMAT;
  version: number;
  savedAt: string;
  layout: 'tile' | 'free';
  /** 最大化しているウィンドウ・フォーカスしているウィンドウの番号(0 始まり) */
  maximized: number | null;
  focused: number | null;
  windows: SetWindow[];
  /** グループ(21.3)。グループを知らない版の dew では無視される */
  groups?: SetGroup[];
  /** 出しているグループ(groups の番号) */
  stage?: number;
  /** タイルの列と行の数(21.8)。なければ自動 */
  grid?: Grid;
};

const MEDIA: MediaKind[] = ['image', 'video', 'audio', 'markdown', 'csv', 'text', 'pdf', 'other'];
const MODES: CompareMode[] = ['side', 'slider', 'diff'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

function readRect(v: unknown): Rect | undefined {
  if (!isObj(v) || ![v.x, v.y, v.w, v.h].every(num)) return undefined;
  const r = v as Rect;
  return r.w > 0 && r.h > 0 ? { x: r.x, y: r.y, w: r.w, h: r.h } : undefined;
}

/** 列と行の数。読めない数は自動にする */
export function readGrid(v: unknown): Grid | undefined {
  if (!isObj(v)) return undefined;
  const ok = (x: unknown) => num(x) && Number.isInteger(x) && (x as number) >= 1 && (x as number) <= GRID_MAX;
  const g: Grid = { ...(ok(v.cols) && { cols: v.cols as number }), ...(ok(v.rows) && { rows: v.rows as number }) };
  return g.cols || g.rows ? g : undefined;
}

function readMember(v: unknown): Member | null {
  if (!isObj(v) || typeof v.path !== 'string' || !v.path) return null;
  return { path: v.path, media: MEDIA.includes(v.media as MediaKind) ? (v.media as MediaKind) : 'other' };
}

function readWindow(v: unknown): SetWindow | null {
  const head = readMember(v);
  if (!head || !isObj(v)) return null;
  const w: SetWindow = { ...head };
  if (Array.isArray(v.members)) {
    const members = v.members.map(readMember).filter((m): m is Member => m !== null);
    if (members.length < 2) return null;
    w.members = members;
  }
  if (typeof v.title === 'string' && v.title.trim()) w.title = v.title.trim();
  if (MODES.includes(v.compareMode as CompareMode)) w.compareMode = v.compareMode as CompareMode;
  const rect = readRect(v.rect);
  if (rect) w.rect = rect;
  if (v.minimized === true) w.minimized = true;
  if (num(v.zoom) && (v.zoom as number) !== 1) w.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom as number));
  if (!w.members && num(v.slide) && Number.isInteger(v.slide) && (v.slide as number) >= 0) w.slide = v.slide as number;
  if (!w.members && v.deck === true) w.deck = true;
  if (!w.members && v.source === true) w.source = true;
  return w;
}

function readGroup(v: unknown, count: number): SetGroup | null {
  if (!isObj(v) || !Array.isArray(v.members)) return null;
  const members = [...new Set(v.members.filter((x): x is number => num(x) && Number.isInteger(x) && (x as number) >= 0 && (x as number) < count))];
  if (!members.length) return null;
  const at = num(v.at) ? Math.max(0, Math.min(count, Math.round(v.at as number))) : count;
  const grid = readGrid(v.grid);
  return {
    at,
    members,
    ...(typeof v.title === 'string' && v.title.trim() && { title: v.title.trim() }),
    ...(v.minimized === true && { minimized: true }),
    ...(grid && { grid }),
  };
}

/** 読み込んだ JSON を確かめてセットにする。形が違えば Error(文言は画面に出す) */
export function parseSet(text: string): WindowSet {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error('JSON として読めません');
  }
  if (!isObj(v) || v.format !== SET_FORMAT) throw new Error('dew のウィンドウのセットではありません');
  if (!num(v.version) || (v.version as number) > SET_VERSION) throw new Error('新しい版の dew で書き出したセットです。dew を更新してください');
  if (!Array.isArray(v.windows)) throw new Error('ウィンドウの一覧がありません');
  const windows = v.windows.map(readWindow).filter((w): w is SetWindow => w !== null);
  const index = (x: unknown, n = windows.length) => (num(x) && Number.isInteger(x) && (x as number) >= 0 && (x as number) < n ? (x as number) : null);
  const groups = Array.isArray(v.groups) ? v.groups.map((g) => readGroup(g, windows.length)).filter((g): g is SetGroup => g !== null) : undefined;
  const stage = groups ? index(v.stage, groups.length) : null;
  const grid = readGrid(v.grid);
  return {
    format: SET_FORMAT,
    version: SET_VERSION,
    savedAt: typeof v.savedAt === 'string' ? v.savedAt : '',
    layout: v.layout === 'free' ? 'free' : 'tile',
    maximized: index(v.maximized),
    focused: index(v.focused),
    windows,
    ...(groups && { groups }),
    ...(stage !== null && { stage }),
    ...(grid && { grid }),
  };
}

/** 書き出す名前: dew-canvas-年月日-時分秒.json */
export function setFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `dew-canvas-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.json`;
}

/** セットに入れる側の材料: ウィンドウ(ライブは除いて渡す)とキャンバスの配置 */
export type CanvasLayout = {
  mode: 'tile' | 'free';
  /** 自由配置の位置と大きさ(ウィンドウの ID ごと。キャンバスの大きさに対する割合) */
  rects: Map<number, Rect>;
  /** 最小化しているウィンドウとグループ(21.2) */
  minimized: Set<number>;
  maximized: number | null;
  /** 出しているグループの ID */
  stage: number | null;
  /** タイルの列と行の数(21.8) */
  grid?: Grid;
};

export type SetSource = {
  id: number;
  path: string;
  media: MediaKind;
  members?: Member[];
  title?: string;
  compareMode?: CompareMode;
  group?: number[];
  zoom?: number;
  slide?: number;
  deck?: boolean;
  source?: boolean;
  grid?: Grid;
};

/** items はタスクバーの並び(ウィンドウとグループ。ライブは除いて渡す) */
export function buildSet(items: SetSource[], layout: CanvasLayout, focused: number | null, now = new Date()): WindowSet {
  const wins = items.filter((w) => !w.group);
  const at = (id: number | null) => {
    const i = wins.findIndex((w) => w.id === id);
    return i < 0 ? null : i;
  };
  const groups: SetGroup[] = [];
  let stage: number | null = null;
  let before = 0;
  for (const x of items) {
    if (!x.group) {
      before++;
      continue;
    }
    const members = x.group.map((id) => at(id)).filter((i): i is number => i !== null);
    if (!members.length) continue;
    if (x.id === layout.stage) stage = groups.length;
    groups.push({
      at: before,
      members,
      ...(x.title && { title: x.title }),
      ...(layout.minimized.has(x.id) && { minimized: true }),
      ...(x.grid && (x.grid.cols || x.grid.rows) && { grid: x.grid }),
    });
  }
  return {
    format: SET_FORMAT,
    version: SET_VERSION,
    savedAt: now.toISOString(),
    layout: layout.mode,
    maximized: at(layout.maximized),
    focused: at(focused),
    windows: wins.map((w) => ({
      path: w.path,
      media: w.media,
      ...(w.members && { members: w.members.map((m) => ({ path: m.path, media: m.media })) }),
      ...(w.title && { title: w.title }),
      ...(w.compareMode && w.compareMode !== 'side' && { compareMode: w.compareMode }),
      ...(layout.rects.has(w.id) && { rect: layout.rects.get(w.id) }),
      ...(layout.minimized.has(w.id) && { minimized: true }),
      ...(w.zoom !== undefined && w.zoom !== 1 && { zoom: w.zoom }),
      ...(w.slide !== undefined && { slide: w.slide }),
      ...(w.deck && { deck: true }),
      ...(w.source && { source: true }),
    })),
    ...(groups.length && { groups }),
    ...(stage !== null && { stage }),
    ...(layout.grid && (layout.grid.cols || layout.grid.rows) && { grid: layout.grid }),
  };
}

type GroupItem = { id: number; path: string; media: MediaKind; group: number[]; title?: string; grid?: Grid };

/**
 * セットのウィンドウ(ID を振ったもの。セットの番号 index 付き)とグループを、タスクバーの並びにする。
 * グループは、セットでその前にあったウィンドウのうち、開けた最後のものの次に置く。開けなかったウィンドウはグループから外す。
 * groupIds には、セットのグループの番号ごとに振った ID を入れる(開けるウィンドウがなく消したグループは undefined)
 */
export function withGroups<T extends { id: number }>(
  wins: { index: number; win: T }[],
  groups: SetGroup[] | undefined,
  ids: (number | undefined)[],
  newId: () => number,
  groupIds: (number | undefined)[] = [],
): (T | GroupItem)[] {
  const out: { key: number; item: T | GroupItem }[] = wins.map(({ index, win }) => ({ key: index, item: win }));
  for (const [gi, g] of (groups ?? []).entries()) {
    const members = g.members.map((i) => ids[i]).filter((id): id is number => id !== undefined);
    groupIds[gi] = undefined;
    if (!members.length) continue;
    const id = newId();
    groupIds[gi] = id;
    out.push({ key: g.at - 0.5, item: { id, path: '', media: 'other', group: members, ...(g.title && { title: g.title }), ...(g.grid && { grid: g.grid }) } });
  }
  // 同じ位置のグループは、セットの順のまま(sort は安定)
  return out.sort((a, b) => a.key - b.key).map((x) => x.item);
}

/** セットのウィンドウとグループに ID を振ったときの、キャンバスの配置 */
export function layoutOf(set: WindowSet, ids: number[], groupIds: (number | undefined)[] = []): CanvasLayout {
  const rects = new Map<number, Rect>();
  const minimized = new Set<number>();
  set.windows.forEach((w, i) => {
    if (ids[i] === undefined) return;
    if (w.rect) rects.set(ids[i], w.rect);
    if (w.minimized) minimized.add(ids[i]);
  });
  set.groups?.forEach((g, i) => {
    const id = groupIds[i];
    if (id !== undefined && g.minimized) minimized.add(id);
  });
  return {
    mode: set.layout,
    rects,
    minimized,
    maximized: set.maximized === null ? null : (ids[set.maximized] ?? null),
    stage: set.stage === undefined ? null : (groupIds[set.stage] ?? null),
    ...(set.grid && { grid: set.grid }),
  };
}

/** 書き出したセットのファイルか(キャンバスに落としたときに読み込むかを決める) */
export const isSetFile = (f: File) => /\.json$/i.test(f.name);

/** 開き直すウィンドウ。index はセットの中の番号、missing は見つからなかったファイルの名前 */
export type Resolved = { wins: { index: number; win: Omit<Win, 'id'> }[]; missing: string[] };

/**
 * セットのファイルが今もあるかを、ディレクトリごとに一覧を取って確かめる(種類も今の判定にする)。
 * 見つからないファイルのウィンドウは開かない。比較は、残ったファイルが2つ以上なら残ったもので開く
 */
export async function resolveSet(set: WindowSet): Promise<Resolved> {
  const paths = set.windows.flatMap((w) => [w.path, ...(w.members ?? []).map((m) => m.path)]);
  const found = new Map<string, MediaKind>();
  await Promise.all(
    [...new Set(paths.map(dirname))].map(async (d) => {
      try {
        for (const e of (await api.tree(d)).entries) if (e.kind === 'file') found.set(join(d, e.name), e.media);
      } catch {
        // 消えたディレクトリ・範囲の外: 中のファイルは見つからない扱い
      }
    }),
  );
  const missing = new Set<string>();
  const wins: Resolved['wins'] = [];
  set.windows.forEach((w, index) => {
    const media = (p: string) => {
      const m = found.get(p);
      if (m === undefined) missing.add(basename(p));
      return m;
    };
    if (w.members) {
      const members = w.members.flatMap((m) => {
        const k = media(m.path);
        return k === undefined ? [] : [{ path: m.path, media: k }];
      });
      if (members.length < 2) return;
      wins.push({ index, win: { path: members[0]!.path, media: members[0]!.media, members, title: w.title, compareMode: w.compareMode, zoom: w.zoom } });
      return;
    }
    const k = media(w.path);
    if (k !== undefined) wins.push({ index, win: { path: w.path, media: k, title: w.title, zoom: w.zoom, slide: w.slide, deck: w.deck, source: w.source } });
  });
  return { wins, missing: [...missing] };
}

// 画像のコピー・保存(20.3)。ウィンドウに表示している状態をそのまま画像にする。
// - 動画・画像・比較・ライブ(data-capture="media"): video / img / canvas を、表示している位置・大きさ・切り抜き・
//   差分(mix-blend-mode: difference)・補間の有無に合わせて描き直す。表示より細かい元の画素があれば、それを生かす倍率で描く
// - CSV(data-capture="boxes"): 見えているセルの背景・罫線・文字を、画面の位置のまま描く(見出しと固定列もそのまま)
// - Markdown(data-capture="dom"): html-to-image で、見えている範囲を描く(スクロールした位置のまま)
// キャンバス全体は、表示中のウィンドウのタイトルバーと中身を、画面と同じ配置で1枚に並べる。
// ウィンドウ全体(20.3。y・タイトルバーのコピー・スクリーンショットモードの「ウィンドウ全体」)は、1枚の画像・動画なら元の画像の
// 大きさのまま、Markdown なら冒頭から末尾まで、CSV なら表のすべて(csv/tableShot.ts)。比較・ライブは表示のまま

/** 画像の一辺の上限(ブラウザの canvas の上限より十分小さく) */
const MAX_SIDE = 8192;
/** 元の画素を生かすときの倍率の上限 */
const MAX_SCALE = 4;
/** 文字を描く画像(CSV・Markdown・キャンバス全体)の倍率の下限(貼った先で拡大してもにじみにくいように) */
const TEXT_SCALE = 2;
/** 長い画像(Markdown の全文・CSV の表全体)の一辺と面積の上限(ブラウザの canvas と PNG にする手間に収める) */
const LONG_SIDE = 16384;
const LONG_AREA = 40_000_000;

export type Box = { x: number; y: number; w: number; h: number };

const dpr = () => window.devicePixelRatio || 1;

export function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.w, b.x + b.w);
  const btm = Math.min(a.y + a.h, b.y + b.h);
  return r > x && btm > y ? { x, y, w: r - x, h: btm - y } : null;
}

function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

const boxOf = (r: DOMRect): Box => ({ x: r.left, y: r.top, w: r.width, h: r.height });

/** object-fit に従って、要素の枠の中で中身が描かれる位置(object-position は中央のみ) */
export function contentBox(box: Box, nw: number, nh: number, fit: string): Box {
  if (!nw || !nh || fit === 'fill' || !fit) return box;
  const contain = Math.min(box.w / nw, box.h / nh);
  const k = fit === 'contain' ? contain : fit === 'cover' ? Math.max(box.w / nw, box.h / nh) : fit === 'scale-down' ? Math.min(contain, 1) : 1;
  const w = nw * k;
  const h = nh * k;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** clip-path: inset(上 右 下 左) を枠に当てる(比較のスライダー)。ほかの形は切り抜かない */
export function insetClip(box: Box, clipPath: string): Box {
  const m = /^inset\(([^)]*)\)/.exec(clipPath.trim());
  if (!m) return box;
  const v = m[1]!.trim().split(/\s+/);
  const [t, r, b, l] = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]].map((s) => s ?? '0');
  const len = (s: string, of: number) => (s.endsWith('%') ? (parseFloat(s) / 100) * of : parseFloat(s) || 0);
  const top = len(t!, box.h);
  const left = len(l!, box.w);
  return { x: box.x + left, y: box.y + top, w: Math.max(0, box.w - left - len(r!, box.w)), h: Math.max(0, box.h - top - len(b!, box.h)) };
}

/** 一辺が MAX_SIDE を超えないように倍率を抑える */
export function limitScale(scale: number, w: number, h: number): number {
  return Math.max(0.01, Math.min(scale, MAX_SIDE / Math.max(w, 1), MAX_SIDE / Math.max(h, 1)));
}

/**
 * 長い画像の倍率と大きさ(CSS の px)。文字がにじまない倍率で収まらなければ倍率を下げ、1 倍でも収まらなければ
 * 右と下を切る(cut)
 */
export function fitLong(w: number, h: number, scale = Math.max(dpr(), TEXT_SCALE)): { k: number; w: number; h: number; cut: boolean } {
  const k = Math.min(scale, LONG_SIDE / Math.max(w, 1), LONG_SIDE / Math.max(h, 1), Math.sqrt(LONG_AREA / Math.max(w * h, 1)));
  if (k >= 1) return { k, w, h, cut: false };
  const cw = Math.min(w, LONG_SIDE);
  const ch = Math.min(h, LONG_SIDE, Math.floor(LONG_AREA / cw));
  return { k: 1, w: cw, h: ch, cut: cw < w || ch < h };
}

/** 要素から root までの祖先(root を含む) */
function ancestors(el: Element, root: Element): Element[] {
  const out: Element[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) {
    out.push(e);
    if (e === root) break;
  }
  return out;
}

/** 見えている範囲: root と、はみ出しを隠す祖先の枠の重なり。見えなければ null */
function visibleClip(el: Element, root: Element, base: Box): Box | null {
  let clip: Box | null = base;
  for (const a of ancestors(el, root).slice(1)) {
    const s = getComputedStyle(a);
    if (s.overflow !== 'visible' || s.overflowX !== 'visible' || s.overflowY !== 'visible') clip = clip && intersect(clip, boxOf(a.getBoundingClientRect()));
  }
  return clip;
}

function shown(el: Element): boolean {
  if (!(el instanceof HTMLElement) || el.closest('[hidden]')) return false;
  const s = getComputedStyle(el);
  return s.display !== 'none' && s.visibility !== 'hidden' && el.getClientRects().length > 0;
}

export function newCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return [c, c.getContext('2d')!];
}

/** 色が透明でないか */
export const opaque = (color: string) => !!color && color !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(color) && !/\/\s*0\)$/.test(color);

type Media = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;
type Layer = { el: Media; dest: Box; clip: Box; blend: boolean; pixelated: boolean; natural: [number, number] };

/** 元の画素の大きさ */
const naturalOf = (m: Media): [number, number] =>
  m instanceof HTMLVideoElement ? [m.videoWidth, m.videoHeight] : m instanceof HTMLImageElement ? [m.naturalWidth, m.naturalHeight] : [m.width, m.height];

/** 描ける状態か(読み込み済みで、大きさがある) */
const ready = (m: Media) => {
  const [w, h] = naturalOf(m);
  return !!w && !!h && !(m instanceof HTMLImageElement && !m.complete) && !(m instanceof HTMLVideoElement && m.readyState < 2);
};

/** 表示している video / img / canvas(読み込み中の表示などの重ね物は除く) */
const mediaIn = (root: HTMLElement) =>
  [...root.querySelectorAll<Media>('video, img, canvas')].filter((el) => shown(el) && !el.closest('.window-overlay') && ready(el));

/** 読み込み中の画像を待つ(押した直後でも、表示しかけの画像を描けるように。待つのは少しだけ) */
async function settle(root: HTMLElement) {
  const imgs = [...root.querySelectorAll('img')].filter((i) => !i.complete);
  if (imgs.length) await Promise.race([Promise.allSettled(imgs.map((i) => i.decode())), new Promise((r) => setTimeout(r, 3000))]);
}

/** 動画・画像・ライブ・比較: 見えている video / img / canvas を描き直す */
export async function captureMedia(root: HTMLElement): Promise<HTMLCanvasElement | null> {
  await settle(root);
  const rootBox = boxOf(root.getBoundingClientRect());
  const layers: Layer[] = [];
  for (const m of mediaIn(root)) {
    const natural = naturalOf(m);
    const s = getComputedStyle(m);
    let clip = visibleClip(m, root, rootBox);
    let blend = false;
    for (const a of ancestors(m, root)) {
      const as = getComputedStyle(a);
      if (as.mixBlendMode === 'difference') blend = true;
      if (as.clipPath && as.clipPath !== 'none' && clip) clip = intersect(clip, insetClip(boxOf(a.getBoundingClientRect()), as.clipPath));
    }
    if (!clip) continue;
    const dest = contentBox(boxOf(m.getBoundingClientRect()), natural[0], natural[1], s.objectFit);
    const seen = intersect(clip, dest);
    if (!seen) continue;
    layers.push({ el: m, dest, clip: seen, blend, pixelated: s.imageRendering === 'pixelated' || s.imageRendering === 'crisp-edges', natural });
  }
  if (!layers.length) return null;
  const area = layers.map((l) => l.clip).reduce(union);
  // 表示より細かい元の画素があれば、それが潰れない倍率にする(拡大表示なら画面の倍率)
  const fine = Math.max(dpr(), ...layers.map((l) => Math.min(l.natural[0] / l.dest.w, l.natural[1] / l.dest.h)));
  const k = limitScale(Math.min(fine, MAX_SCALE), area.w, area.h);
  // 端数の画素は切り捨てる(半分だけ塗られた端の列が、差分で消えずに残らないように)
  const [c, ctx] = newCanvas(Math.floor(area.w * k), Math.floor(area.h * k));
  const bg = getComputedStyle(root).backgroundColor;
  ctx.fillStyle = opaque(bg) ? bg : '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  for (const l of layers) {
    // 差分は、拡大・縮小しながら重ねると補間が変わって同じ画像でも差が出るので、別の canvas に描いてから等倍で重ねる
    const [layer, lctx] = newCanvas(c.width, c.height);
    lctx.beginPath();
    lctx.rect((l.clip.x - area.x) * k, (l.clip.y - area.y) * k, l.clip.w * k, l.clip.h * k);
    lctx.clip();
    lctx.imageSmoothingEnabled = !l.pixelated;
    lctx.drawImage(l.el, (l.dest.x - area.x) * k, (l.dest.y - area.y) * k, l.dest.w * k, l.dest.h * k);
    ctx.globalCompositeOperation = l.blend ? 'difference' : 'source-over';
    ctx.drawImage(layer, 0, 0);
  }
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

/**
 * 動画・画像・ライブの全体: 1枚の画像・動画(のいまのコマ)・ライブの映像なら、拡大・表示位置に関係なく元の画像の大きさで描く。
 * 比較(重ねている・並べている)は表示のまま
 */
export async function captureMediaWhole(root: HTMLElement): Promise<HTMLCanvasElement | null> {
  await settle(root);
  const list = mediaIn(root);
  const blended = list.some((m) => ancestors(m, root).some((a) => getComputedStyle(a).mixBlendMode === 'difference'));
  if (list.length !== 1 || blended) return captureMedia(root);
  const m = list[0]!;
  const [nw, nh] = naturalOf(m);
  const k = limitScale(1, nw, nh);
  const [c, ctx] = newCanvas(nw * k, nh * k);
  ctx.drawImage(m, 0, 0, c.width, c.height);
  return c;
}

/** 重なりの順: 固定(sticky)や z-index のある祖先が多いものほど上 */
function paintLayer(el: Element, root: Element): number {
  let n = 0;
  for (const a of ancestors(el, root)) {
    const s = getComputedStyle(a);
    if (s.position === 'sticky' || s.position === 'fixed') n += 1;
    const z = parseInt(s.zIndex, 10);
    if (!Number.isNaN(z) && z > 0) n += z;
  }
  return n;
}

/** 背景・罫線・文字だけでできた画面(CSV の表、タイトルバー)を、画面の位置のまま ctx に描く */
export function drawBoxes(ctx: CanvasRenderingContext2D, root: HTMLElement, clip: Box, origin: { x: number; y: number }, k: number, skip?: (el: Element) => boolean) {
  const els = [root, ...root.querySelectorAll('*')].filter((e) => shown(e) && !skip?.(e));
  const order = els.map((el, i) => ({ el, i, z: paintLayer(el, root) })).sort((a, b) => a.z - b.z || a.i - b.i);
  const at = (b: Box): Box => ({ x: (b.x - origin.x) * k, y: (b.y - origin.y) * k, w: b.w * k, h: b.h * k });
  for (const { el } of order) {
    const box = boxOf(el.getBoundingClientRect());
    const seen = visibleClip(el, root, clip);
    const area = seen && intersect(seen, box);
    if (!seen || !area) continue;
    const s = getComputedStyle(el);
    ctx.save();
    const c = at(seen);
    ctx.beginPath();
    ctx.rect(c.x, c.y, c.w, c.h);
    ctx.clip();
    const b = at(box);
    if (opaque(s.backgroundColor)) {
      ctx.fillStyle = s.backgroundColor;
      ctx.fillRect(b.x, b.y, b.w, b.h);
    }
    // 罫線(辺ごとに、太さと色だけ)
    const sides = [
      ['Top', b.x, b.y, b.w, 0],
      ['Bottom', b.x, b.y + b.h, b.w, 0],
      ['Left', b.x, b.y, 0, b.h],
      ['Right', b.x + b.w, b.y, 0, b.h],
    ] as const;
    for (const [side, x, y, w, h] of sides) {
      const width = parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) * k;
      const color = s.getPropertyValue(`border-${side.toLowerCase()}-color`);
      if (!width || s.getPropertyValue(`border-${side.toLowerCase()}-style`) === 'none' || !opaque(color)) continue;
      ctx.fillStyle = color;
      if (w) ctx.fillRect(x, side === 'Bottom' ? y - width : y, w, width);
      else ctx.fillRect(side === 'Right' ? x - width : x, y, width, h);
    }
    // この要素がじかに持つ文字
    ctx.fillStyle = s.color;
    ctx.font = `${s.fontStyle} ${s.fontWeight} ${parseFloat(s.fontSize) * k}px ${s.fontFamily}`;
    ctx.textBaseline = 'middle';
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getClientRects()[0];
      if (!r) continue;
      const t = at(boxOf(r));
      ctx.fillText(node.textContent.trim(), t.x, t.y + t.h / 2);
    }
    ctx.restore();
  }
}

/** CSV の表: 見えている範囲を描く */
export function captureBoxes(root: HTMLElement): HTMLCanvasElement {
  const r = root.getBoundingClientRect();
  // スクロールバーの分は除く
  const clip: Box = { x: r.left + root.clientLeft, y: r.top + root.clientTop, w: root.clientWidth, h: root.clientHeight };
  const k = limitScale(Math.max(dpr(), TEXT_SCALE), clip.w, clip.h);
  const [c, ctx] = newCanvas(clip.w * k, clip.h * k);
  const bg = getComputedStyle(root).backgroundColor;
  ctx.fillStyle = opaque(bg) ? bg : getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, c.width, c.height);
  drawBoxes(ctx, root, clip, clip, k);
  return c;
}

/** 読み込めない画像(外部の画像など)の代わり: 透明な 1 画素 */
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

/**
 * Markdown: スクロールしている枠 root を html-to-image で描く。中身(先頭のメタデータと本文など)をすべて入れるため、
 * 枠ごと写し、写しははみ出しを隠さずに中身の高さまで伸ばして、見せたい所(top から)を画像の上端に合わせる
 */
async function drawDom(root: HTMLElement, w: number, h: number, top: number, k: number): Promise<HTMLCanvasElement> {
  const { toCanvas } = await import('html-to-image');
  const bg = getComputedStyle(root).backgroundColor;
  return toCanvas(root, {
    width: w,
    height: h,
    pixelRatio: k,
    backgroundColor: opaque(bg) ? bg : getComputedStyle(document.body).backgroundColor,
    imagePlaceholder: BLANK,
    style: {
      overflow: 'visible',
      height: `${root.scrollHeight}px`,
      transform: `translate(${-root.scrollLeft}px, ${-top}px)`,
      transformOrigin: '0 0',
    },
  });
}

/** Markdown: 見えている範囲を描く(スクロールした位置のまま) */
export async function captureDom(root: HTMLElement): Promise<HTMLCanvasElement> {
  const k = limitScale(Math.max(dpr(), TEXT_SCALE), root.clientWidth, root.clientHeight);
  return drawDom(root, root.clientWidth, root.clientHeight, root.scrollTop, k);
}

/** 中身の高さ(末尾の要素の下端まで。最後の見出しを上端まで送るための末尾の余白は入れない) */
function contentHeight(root: HTMLElement): number {
  const top = root.getBoundingClientRect().top + root.clientTop - root.scrollTop;
  let bottom = 0;
  for (const el of root.children) {
    const r = el.getBoundingClientRect();
    if (r.height || r.width) bottom = Math.max(bottom, r.bottom + parseFloat(getComputedStyle(el).marginBottom || '0') - top);
  }
  return Math.ceil(Math.max(bottom, Math.min(root.clientHeight, root.scrollHeight)));
}

/** Markdown の全文: 冒頭から末尾まで。長すぎれば先頭から入るところまで(cut) */
export async function captureDomWhole(root: HTMLElement): Promise<{ canvas: HTMLCanvasElement; cut: boolean }> {
  const fit = fitLong(root.clientWidth, contentHeight(root));
  return { canvas: await drawDom(root, fit.w, fit.h, 0, fit.k), cut: fit.cut };
}

/** ウィンドウの中身を画像にする。描けるものがなければ null */
export async function captureWindow(section: HTMLElement): Promise<HTMLCanvasElement | null> {
  const target = section.querySelector<HTMLElement>('[data-capture]');
  if (!target) return null;
  switch (target.dataset.capture) {
    case 'media': return captureMedia(target);
    case 'boxes': return captureBoxes(target);
    case 'dom': return captureDom(target);
    default: return null;
  }
}

/** キャンバス全体: 表示中のウィンドウを、タイトルバーと中身だけにして画面と同じ配置で並べる */
export async function captureCanvas(area: HTMLElement): Promise<HTMLCanvasElement | null> {
  const sections = [...area.querySelectorAll<HTMLElement>('section.window')].filter(shown);
  if (!sections.length) return null;
  const a = area.getBoundingClientRect();
  const box: Box = { x: a.left, y: a.top, w: a.width, h: a.height };
  const k = limitScale(Math.max(dpr(), TEXT_SCALE), box.w, box.h);
  const [c, ctx] = newCanvas(box.w * k, box.h * k);
  const style = getComputedStyle(area);
  ctx.fillStyle = opaque(style.backgroundColor) ? style.backgroundColor : getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, c.width, c.height);
  // 重なり順(自由配置で上にあるもの)は z-index の順に描く
  const ordered = sections.map((s, i) => ({ s, i, z: parseInt(getComputedStyle(s).zIndex, 10) || 0 })).sort((x, y) => x.z - y.z || x.i - y.i);
  for (const { s } of ordered) {
    const win = intersect(boxOf(s.getBoundingClientRect()), box);
    if (!win) continue;
    const ws = getComputedStyle(s);
    ctx.fillStyle = opaque(ws.backgroundColor) ? ws.backgroundColor : ctx.fillStyle;
    ctx.fillRect((win.x - box.x) * k, (win.y - box.y) * k, win.w * k, win.h * k);
    const title = s.querySelector<HTMLElement>('.window-title');
    // タイトルバーは番号と名前だけ(ボタンとチェックボックスは描かない)
    if (title) drawBoxes(ctx, title, win, box, k, (e) => !!e.closest('.title-controls'));
    const target = s.querySelector<HTMLElement>('[data-capture]');
    const img = await captureWindow(s);
    if (!target || !img) continue;
    // 中身は、画面で中身を出している範囲に収める(media は余白を除いて切り出しているので、その位置に合わせる)
    const place = target.dataset.capture === 'media' ? mediaBox(target) : innerBox(target);
    const dest = place && intersect(place, win);
    if (!dest || !place) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect((dest.x - box.x) * k, (dest.y - box.y) * k, dest.w * k, dest.h * k);
    ctx.clip();
    ctx.drawImage(img, (place.x - box.x) * k, (place.y - box.y) * k, place.w * k, place.h * k);
    ctx.restore();
  }
  return c;
}

/** スクロールバーを除いた、中身を見せている範囲 */
function innerBox(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  return { x: r.left + el.clientLeft, y: r.top + el.clientTop, w: el.clientWidth, h: el.clientHeight };
}

/** captureMedia が切り出す範囲(見えている video / img / canvas の重なり)。背景は root の範囲で塗る */
function mediaBox(root: HTMLElement): Box | null {
  const rootBox = boxOf(root.getBoundingClientRect());
  let area: Box | null = null;
  for (const m of mediaIn(root)) {
    const natural = naturalOf(m);
    let clip = visibleClip(m, root, rootBox);
    for (const a of ancestors(m, root)) {
      const cp = getComputedStyle(a).clipPath;
      if (cp && cp !== 'none' && clip) clip = intersect(clip, insetClip(boxOf(a.getBoundingClientRect()), cp));
    }
    const seen = clip && intersect(clip, contentBox(boxOf(m.getBoundingClientRect()), natural[0], natural[1], getComputedStyle(m).objectFit));
    if (seen) area = area ? union(area, seen) : seen;
  }
  return area;
}

export function toBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG にできません'))), 'image/png'));
}

/** クリップボードへ PNG を入れる。作るのに時間がかかっても押したキーの許可が切れないよう、Promise のまま渡す */
export async function copyPng(blob: Promise<Blob>): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('このブラウザでは画像をコピーできません。p で PNG として保存できます');
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  } catch {
    // Promise を受け取れないブラウザ向けに、できあがった画像で入れ直す
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await blob })]);
  }
}

/** ブラウザの保存として保存する(PNG・ウィンドウのセットの JSON) */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** 保存する名前: <名前>-年月日-時分秒.png(ファイル名に使えない文字は _ に) */
export function pngName(name: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const base = name.replace(/\.[^./]*$/, '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || 'dew';
  return `${base}-${stamp}.png`;
}

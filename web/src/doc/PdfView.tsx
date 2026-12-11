// PDF の描画(21.6)。pdf.js(pdfjs-dist)でページを縦に並べ、見えているページだけを canvas に描く。
// 操作モードのキー: j / k スクロール、d / u 半画面、gg / G 先頭 / 末尾、] / [ 次 / 前のページ、+ / - 拡大 / 縮小、= 幅に合わせる。
// スライドモード(21.4)では、1ページずつ全体を収めて出す
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/http';
import type { OpWindow, Pager } from '../canvas/op';
import { pdfZoomStep } from '../canvas/zoom';
import { ja } from '../i18n/ja';
import { Icon } from '../icons';
import { KeySequence, type KeyInfo } from '../keys';
import { useStable } from '../useStable';
import './pdf.css';

GlobalWorkerOptions.workerSrc = workerUrl;

/** ページの間と外側の余白(px) */
const GAP = 12;
/** j / k で動かす量(px) */
const LINE = 48;

type Size = { w: number; h: number };
type Loaded = { path: string; pdf: PDFDocumentProxy; sizes: Size[] };

type PdfAction =
  | { do: 'scroll'; px: number } | { do: 'half'; dir: 1 | -1 } | { do: 'top' } | { do: 'bottom' } | { do: 'side'; dir: 1 | -1 }
  | { do: 'page'; dir: 1 | -1 } | { do: 'zoom'; dir: 1 | -1 } | { do: 'fit' };

/** 操作モードのキー(21.6) */
const pdfKeys: Record<string, PdfAction> = {
  j: { do: 'scroll', px: LINE }, k: { do: 'scroll', px: -LINE }, ArrowDown: { do: 'scroll', px: LINE }, ArrowUp: { do: 'scroll', px: -LINE },
  d: { do: 'half', dir: 1 }, u: { do: 'half', dir: -1 }, 'g g': { do: 'top' }, G: { do: 'bottom' },
  h: { do: 'side', dir: -1 }, l: { do: 'side', dir: 1 }, ArrowLeft: { do: 'side', dir: -1 }, ArrowRight: { do: 'side', dir: 1 },
  ']': { do: 'page', dir: 1 }, '[': { do: 'page', dir: -1 }, '+': { do: 'zoom', dir: 1 }, '-': { do: 'zoom', dir: -1 }, '=': { do: 'fit' },
};

/** 1ページの canvas。scale が変わったら描き直す(画面の画素の細かさに合わせる) */
function PdfPage({ pdf, index, scale, style }: { pdf: PDFDocumentProxy; index: number; scale: number; style: React.CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let task: RenderTask | null = null;
    let live = true;
    void pdf.getPage(index + 1).then((page) => {
      const c = canvas.current;
      if (!live || !c) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: scale * dpr });
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      task = page.render({ canvas: c, viewport });
      task.promise.catch(() => {
        // 描き直しで取り消したときなど
      });
    });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [pdf, index, scale]);
  return (
    <div className="pdf-page" style={style} data-page={index + 1}>
      <canvas ref={canvas} />
    </div>
  );
}

type Props = {
  path: string;
  slide: boolean;
  /** 幅に合わせた大きさに対する倍率 */
  zoom: number;
  onZoom: (zoom: number) => void;
  onOp: (w: OpWindow | null) => void;
  onPager: (p: Pager | null) => void;
};

export default function PdfView({ path, slide, zoom, onZoom, onOp, onPager }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size>({ w: 800, h: 600 });
  const [scrollTop, setScrollTop] = useState(0);
  /** スライドモードで出しているページ */
  const [slidePage, setSlidePage] = useState(0);
  const [keys] = useState(() => new KeySequence(pdfKeys));

  useEffect(() => {
    // 日本語などの文字(CMap)・埋め込まれていない標準フォント・JPEG 2000 などの画像の復号に使うファイルは、/pdfjs/ に置いてある(vite.config.ts)
    const task = getDocument({ url: api.mediaUrl(path), cMapUrl: '/pdfjs/cmaps/', standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/' });
    let live = true;
    task.promise.then(
      async (pdf) => {
        const sizes = await Promise.all(
          Array.from({ length: pdf.numPages }, (_, i) =>
            pdf.getPage(i + 1).then((p) => {
              const v = p.getViewport({ scale: 1 });
              return { w: v.width, h: v.height };
            }),
          ),
        );
        if (live) setLoaded({ path, pdf, sizes });
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
      void task.destroy();
    };
  }, [path]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => el.clientWidth > 0 && setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]);

  const doc = loaded?.path === path ? loaded : null;
  const sizes = useMemo(() => doc?.sizes ?? [], [doc]);
  const widest = Math.max(1, ...sizes.map((s) => s.w));
  const scale = ((box.w - GAP * 2) / widest) * zoom;
  /** 各ページの上端(スクロールの中の位置) */
  const tops = useMemo(() => {
    const out: number[] = [];
    let y = GAP;
    for (const s of sizes) {
      out.push(y);
      y += s.h * scale + GAP;
    }
    out.push(y);
    return out;
  }, [sizes, scale]);
  const total = tops.at(-1) ?? 0;
  /** 今のページ: 画面の上から 1/3 の所にあるページ */
  const current = slide ? slidePage : Math.max(0, tops.findLastIndex((t, i) => i < sizes.length && t <= scrollTop + box.h / 3));

  // 倍率を変えたら、同じ場所を出す(全体の高さに対する割合を保つ)
  const lastTotal = useRef(total);
  useLayoutEffect(() => {
    const s = scroller.current;
    const before = lastTotal.current;
    lastTotal.current = total;
    if (!s || !before || before === total) return;
    s.scrollTop = (s.scrollTop * total) / before;
  }, [total]);

  const goPage = useStable((n: number) => {
    if (!sizes.length) return;
    const i = Math.max(0, Math.min(sizes.length - 1, n));
    if (slide) return setSlidePage(i);
    if (scroller.current) scroller.current.scrollTop = tops[i]! - GAP;
  });
  const run = (a: PdfAction) => {
    const s = scroller.current;
    if (!s) return;
    switch (a.do) {
      case 'scroll': return void (s.scrollTop += a.px);
      case 'half': return void (s.scrollTop += (a.dir * s.clientHeight) / 2);
      case 'top': return void (s.scrollTop = 0);
      case 'bottom': return void (s.scrollTop = s.scrollHeight);
      case 'side': return void (s.scrollLeft += a.dir * LINE);
      case 'page': return goPage(current + a.dir);
      case 'zoom': return onZoom(pdfZoomStep(zoom, a.dir));
      case 'fit': return onZoom(1);
    }
  };
  const onKey = useStable((k: KeyInfo): boolean => {
    const a = keys.push(k.key);
    if (a === null) return false;
    if (a !== 'pending') run(a);
    return true;
  });
  const opWindow = useMemo<OpWindow>(() => ({ key: (k) => onKey(k) }), [onKey]);
  const pageCount = useStable(() => sizes.length);
  const pageNow = useStable(() => current);
  const pager = useMemo<Pager>(() => ({ count: pageCount, page: pageNow, go: goPage }), [pageCount, pageNow, goPage]);
  const onOpRef = useRef(onOp);
  const onPagerRef = useRef(onPager);
  useLayoutEffect(() => {
    onOpRef.current = onOp;
    onPagerRef.current = onPager;
  });
  useEffect(() => {
    onOpRef.current(opWindow);
    onPagerRef.current(pager);
    return () => {
      onOpRef.current(null);
      onPagerRef.current(null);
    };
  }, [opWindow, pager]);

  // 見えているページ(と前後1ページ)だけ描く
  const first = Math.max(0, tops.findLastIndex((t, i) => i < sizes.length && t <= scrollTop) - 1);
  const lastVisible = tops.findIndex((t) => t > scrollTop + box.h);
  const last = Math.min(sizes.length - 1, (lastVisible < 0 ? sizes.length : lastVisible) + 1);

  // スライドモード: 今のページ全体を収める
  const slideSize = doc && sizes[current] ? sizes[current] : null;
  const slideScale = slideSize ? Math.min(box.w / slideSize.w, box.h / slideSize.h) : 1;

  return (
    <>
      <div
        ref={scroller}
        className={`pdf-scroll${slide ? ' slide' : ''}`}
        data-capture="dom"
        data-testid="pdf-scroll"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {error ? (
          <div className="doc-message" role="alert">
            {error}
          </div>
        ) : !doc ? (
          <div className="doc-message">{ja.loading}</div>
        ) : slide && slideSize ? (
          <PdfPage
            key={current}
            pdf={doc.pdf}
            index={current}
            scale={slideScale}
            style={{ width: slideSize.w * slideScale, height: slideSize.h * slideScale, left: (box.w - slideSize.w * slideScale) / 2, top: (box.h - slideSize.h * slideScale) / 2 }}
          />
        ) : (
          <div className="pdf-inner" style={{ height: total, width: Math.max(box.w, widest * scale + GAP * 2) }}>
            {sizes.map((s, i) =>
              i >= first && i <= last ? (
                <PdfPage key={i} pdf={doc.pdf} index={i} scale={scale} style={{ top: tops[i], width: s.w * scale, height: s.h * scale, left: Math.max(GAP, (box.w - s.w * scale) / 2) }} />
              ) : (
                <div key={i} className="pdf-page empty" style={{ top: tops[i], width: s.w * scale, height: s.h * scale, left: Math.max(GAP, (box.w - s.w * scale) / 2) }} />
              ),
            )}
          </div>
        )}
      </div>
      <footer className="doc-status" data-testid="pdf-status">
        <div className="doc-status-side">
          {doc && (
            <>
              <button type="button" className="icon-button small" title={`${ja.pdfPrev}([)`} aria-label={ja.pdfPrev} onClick={() => run({ do: 'page', dir: -1 })}>
                <Icon name="arrowUp" size={18} />
              </button>
              <span className="doc-note" data-testid="pdf-page">
                {ja.pdfPage(current + 1, sizes.length)}
              </span>
              <button type="button" className="icon-button small" title={`${ja.pdfNext}(])`} aria-label={ja.pdfNext} onClick={() => run({ do: 'page', dir: 1 })}>
                <Icon name="arrowDown" size={18} />
              </button>
            </>
          )}
        </div>
        <div className="doc-status-side end">
          <button type="button" className="icon-button small" title={`${ja.pdfZoomOut}(-)`} aria-label={ja.pdfZoomOut} onClick={() => run({ do: 'zoom', dir: -1 })}>
            <Icon name="zoomOut" size={18} />
          </button>
          <button type="button" className="text-button doc-scale" title={`${ja.pdfFit}(=)`} aria-label={ja.pdfFit} onClick={() => run({ do: 'fit' })}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className="icon-button small" title={`${ja.pdfZoomIn}(+)`} aria-label={ja.pdfZoomIn} onClick={() => run({ do: 'zoom', dir: 1 })}>
            <Icon name="zoomIn" size={18} />
          </button>
        </div>
      </footer>
    </>
  );
}

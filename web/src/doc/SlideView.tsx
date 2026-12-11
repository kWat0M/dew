// スライド用 Markdown の1ページ(21.5)。1280 × 720 の枠に描き、ウィンドウに収まるよう全体を拡大・縮小する。
// 背景の画像(![bg])は枠全体か左 / 右半分に置き、本文は残りに置く。zoom は文字の大きさ(ウィンドウの表示倍率。21.2)
import { useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api/http';
import { classifyImage, type Link } from './links';
import MarkdownView from './MarkdownView';
import type { SlideDeck } from './slides';
import './slides.css';

export const SLIDE_W = 1280;
export const SLIDE_H = 720;
/** 本文の文字の倍率(本文 16px → 30px、見出し 1 は 32px → 60px) */
const TEXT_SCALE = 1.875;

type Props = {
  deck: SlideDeck;
  page: number;
  path: string;
  root: string;
  externalImages: boolean;
  zoom: number;
  onLink?: (link: Link, newWindow: boolean) => void;
  /** 右下に出すページ番号(なければ page + 1。キャンバスに広げたスライドのウィンドウは、ファイルの中のページ番号) */
  number?: number;
};

export default function SlideView({ deck, page, path, root, externalImages, zoom, onLink, number }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => el.clientWidth > 0 && setFit(Math.min(el.clientWidth / SLIDE_W, el.clientHeight / SLIDE_H));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const p = deck.pages[page] ?? deck.pages[0]!;
  const bgUrl = (src: string) => {
    const s = classifyImage(path, root, src);
    return s.kind === 'local' ? api.mediaUrl(s.path) : s.kind === 'data' || (s.kind === 'external' && externalImages) ? s.url : null;
  };
  const side = p.bgs.find((b) => b.side !== 'full')?.side;
  return (
    <div ref={box} className="slide-box" data-testid="slide-box">
      <div
        className={`slide-frame${side ? ` split-${side}` : ''}`}
        data-testid="slide-frame"
        data-page={number ?? page + 1}
        style={{ width: SLIDE_W, height: SLIDE_H, transform: `translate(-50%, -50%) scale(${fit})`, ['--doc-scale' as string]: TEXT_SCALE * zoom }}
      >
        {p.bgs.map((b, i) => {
          const url = bgUrl(b.src);
          return url ? <div key={i} className={`slide-bg ${b.side} ${b.fit}`} data-testid="slide-bg" style={{ backgroundImage: `url("${url}")` }} /> : null;
        })}
        <div className="slide-content">
          <MarkdownView text={p.body} path={path} root={root} externalImages={externalImages} onLink={onLink} slide className="slide-md" />
        </div>
        {deck.paginate && (
          <span className="slide-number" data-testid="slide-number">
            {number ?? page + 1}
          </span>
        )}
      </div>
    </div>
  );
}

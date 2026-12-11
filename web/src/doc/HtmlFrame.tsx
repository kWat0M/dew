// HTML を描く(21.6)。スクリプトは動かさず(sandbox。サーバも CSP で止める)、同じオリジンのまま中の文書に触れて、
// 高さを中身に合わせ(スクロールはドキュメントウィンドウの側で行うので、j / k・検索・見出し・リンクヒントがそのまま効く)、
// 文字の大きさは枠ごと拡大して変え、キーと押したことをキャンバスへ渡し、リンクは dew で開く。ADR 0044
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/http';
import { classifyLink, type Link } from './links';

type Props = {
  path: string;
  /** 読み直した回数(ファイルが変わったら描き直す) */
  reload: number;
  scale: number;
  onLink: (link: Link, newWindow: boolean) => void;
  /** 描き終えて、中の文書に触れられるようになった(検索・見出し・リンクヒントに使う) */
  onDocument: (doc: Document | null) => void;
};

export function HtmlFrame({ path, reload, scale, onLink, onDocument }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<Document | null>(null);
  const [height, setHeight] = useState(0);
  const latest = useRef({ path, onLink, onDocument });
  useEffect(() => {
    latest.current = { path, onLink, onDocument };
  });

  // 中身の高さに合わせる(幅が変わって折り返しが変わったときも)。倍率は枠ごと拡大して描く
  useEffect(() => {
    if (!doc) return;
    const root = doc.documentElement;
    const fit = () => setHeight(Math.ceil(Math.max(root.getBoundingClientRect().height, doc.body?.scrollHeight ?? 0)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    return () => ro.disconnect();
  }, [doc]);

  useEffect(() => {
    if (!doc) return;
    const el = frame.current!;
    // 中でキーを押しても、キャンバスのキーとして効くようにする(フォーカスが中に移っても操作できる)
    const onKey = (e: KeyboardEvent) => {
      const copy = new KeyboardEvent('keydown', { key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, isComposing: e.isComposing, bubbles: true, cancelable: true });
      if (!window.dispatchEvent(copy)) e.preventDefault();
    };
    // 中を押したら、ウィンドウの本体を押したのと同じにする(操作モードに入る)
    const onDown = (e: PointerEvent) => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: e.button, pointerType: e.pointerType }));
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      const href = a?.getAttribute('href');
      if (!href) return;
      e.preventDefault();
      latest.current.onLink(classifyLink(latest.current.path, href), e.shiftKey || e.ctrlKey || e.metaKey);
    };
    doc.addEventListener('keydown', onKey);
    doc.addEventListener('pointerdown', onDown);
    doc.addEventListener('click', onClick);
    return () => {
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('pointerdown', onDown);
      doc.removeEventListener('click', onClick);
    };
  }, [doc]);

  useEffect(() => () => latest.current.onDocument(null), []);

  return (
    <div className="html-frame-box" style={{ height: height ? height * scale : undefined }}>
      <iframe
        ref={frame}
        className="html-frame"
        data-testid="html-frame"
        title={path}
        sandbox="allow-same-origin"
        src={api.rawUrl(path, reload)}
        style={{ height: height || undefined, width: `${100 / scale}%`, transform: `scale(${scale})` }}
        onLoad={(e) => {
          const d = e.currentTarget.contentDocument;
          // 背景を決めていない HTML は、ブラウザで開いたときと同じ地の色にする(暗いテーマでも読めるように)。HTML 側の指定が勝つよう先頭に置く
          if (d?.head) {
            const base = d.createElement('style');
            base.textContent = ':root { background: Canvas; color: CanvasText; }';
            d.head.prepend(base);
          }
          setDoc(d);
          latest.current.onDocument(d);
        }}
      />
    </div>
  );
}

// HTML を描く(21.6)。スクリプトは動かさず(sandbox。サーバも CSP で止める)、同じオリジンのまま中の文書に触れて、
// 高さを中身に合わせ(スクロールはドキュメントウィンドウの側で行うので、j / k・検索・見出し・リンクヒントがそのまま効く)、
// 文字の大きさは枠ごと拡大して変え、キーと押したことをキャンバスへ渡し、リンクは dew で開く。ADR 0044。
// scripts なら、スクリプトを動かして描く(試験版。dew と別のオリジンにするので中に触れられない。サーバが入れた小さな
// スクリプトとメッセージをやり取りして、スクロール・倍率・使えない保存とエラーの知らせ・Esc で戻るを行う。ADR 0045)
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

/** スクリプトを動かす HTML に送る指示(スクロール) */
export type ScriptCommand = { lines?: number; by?: number; to?: 'top' | 'bottom' };

type ScriptProps = {
  path: string;
  reload: number;
  scale: number;
  onNotice: (m: { kind: 'storage'; name: string } | { kind: 'error'; message: string }) => void;
};

/** スクリプトを動かしている HTML に指示を送る(within の中の枠へ) */
export function sendScript(within: Element | null, c: ScriptCommand | { zoom: number }) {
  within?.querySelector<HTMLIFrameElement>('iframe[data-scripts]')?.contentWindow?.postMessage({ dew: 'html-js-cmd', ...c }, '*');
}

let keyPromise: Promise<string> | null = null;
/** 鍵はタブを開いている間は同じ(トークンを作り直すと接続が切れて読み直す) */
const scriptKey = () => (keyPromise ??= api.scriptKey().then((k) => k.key, (e: unknown) => {
  keyPromise = null;
  throw e;
}));

export function ScriptHtmlFrame({ path, reload, scale, onNotice }: ScriptProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [key, setKey] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  const latest = useRef(onNotice);
  useEffect(() => {
    latest.current = onNotice;
  });
  useEffect(() => {
    let alive = true;
    scriptKey().then((k) => alive && setKey(k), () => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (loads) sendScript(frame.current?.parentElement ?? null, { zoom: scale });
  }, [scale, loads]);

  useEffect(() => {
    // 読み込みごとに、同じ知らせは1回だけ出す
    const told = new Set<string>();
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as { dew?: string; kind?: string; name?: string; message?: string; href?: string };
      if (m?.dew !== 'html-js') return;
      if (m.kind === 'leave') {
        // Esc: フォーカスを dew に戻す(キーが dew に届くように)
        frame.current.blur();
        return window.focus();
      }
      if (m.kind === 'external' && m.href && /^https?:/.test(m.href)) return void window.open(m.href, '_blank', 'noopener,noreferrer');
      const id = `${m.kind}:${m.name ?? ''}`;
      if (told.has(id) || (m.kind === 'error' && told.has('error:'))) return;
      told.add(id);
      if (m.kind === 'storage' && m.name) latest.current({ kind: 'storage', name: m.name });
      else if (m.kind === 'error') latest.current({ kind: 'error', message: String(m.message ?? '') });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loads]);

  if (!key) return null;
  return (
    <iframe
      ref={frame}
      className="html-frame scripts"
      data-testid="html-frame"
      data-scripts="true"
      title={path}
      sandbox="allow-scripts"
      src={api.scriptUrl(key, path, reload)}
      onLoad={() => setLoads((n) => n + 1)}
    />
  );
}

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

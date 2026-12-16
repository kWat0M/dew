// ドキュメントウィンドウ(15章): Markdown を読み取り専用で表示する。描画は別のチャンク(MarkdownView)で、
// このファイルはキー操作(17.4)・ファイルの更新(15.4)・文字コード(15.8)を受け持つ
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import { api, ApiError } from '../api/http';
import type { Events } from '../api/events';
import { WindowFrame, type FrameProps } from '../canvas/WindowFrame';
import type { CommandDef } from '../commands';
import { basename } from '../format';
import { ja } from '../i18n/ja';
import { Icon, type IconName } from '../icons';
import { isLeaveKey, KeySequence, leavesInput, type KeyInfo } from '../keys';
import { nav, useNavState } from '../nav';
import type { MediaKind } from '../protocol/MediaKind';
import type { TextDoc } from '../protocol/TextDoc';
import type { TextEncoding } from '../protocol/TextEncoding';
import { useCompact } from '../useCompact';
import { useStable } from '../useStable';
import type { HintMode, OpContext, OpWindow, Pager } from '../canvas/op';
import { parseSlides, planSlides } from './slides';
import { classifyLink, dirname, type Link } from './links';
import { hasSource, isHtmlPath, isPlainPath, isTextPath, textToMarkdown } from './text';
import { HtmlFrame, ScriptHtmlFrame, sendScript, type ScriptCommand } from './HtmlFrame';
import { DOC_SCALES, docScaleIndex, docZoomStep } from '../canvas/zoom';
import './DocumentWindow.css';

const MarkdownView = lazy(() => import('./MarkdownView'));
const SlideView = lazy(() => import('./SlideView'));

/** j / k で動かす量 */
const LINE = 60;
/** h / l で動かす量 */
const COLUMN = 80;
/** リンクヒントに使う文字(ホームポジション。17.4) */
export const HINT_CHARS = 'asdfghjkl';
/** 手で選べる文字コード(15.8) */
const CHOICES: TextEncoding[] = ['utf8', 'shiftJis', 'eucJp'];

export type DocAction =
  | { do: 'scroll'; lines: number }
  | { do: 'half'; dir: 1 | -1 }
  | { do: 'top' }
  | { do: 'bottom' }
  | { do: 'side'; dir: 1 | -1 }
  | { do: 'hints'; mode: HintMode }
  | { do: 'back' }
  | { do: 'forward' }
  | { do: 'search' }
  | { do: 'match'; dir: 1 | -1 }
  | { do: 'heading'; dir: 1 | -1 }
  | { do: 'toc' }
  | { do: 'up' }
  | { do: 'copyPath' }
  | { do: 'scale'; dir: 1 | -1 | 0 }
  | { do: 'encoding' }
  | { do: 'deck' }
  | { do: 'source' }
  | { do: 'scripts' }
  | { do: 'expand' };

/** 操作モードのキー(17.4)。抜けるキー(Esc・Ctrl+[・q)はキャンバスが受け持つ */
export const docKeys: Record<string, DocAction> = {
  j: { do: 'scroll', lines: 1 },
  k: { do: 'scroll', lines: -1 },
  ArrowDown: { do: 'scroll', lines: 1 },
  ArrowUp: { do: 'scroll', lines: -1 },
  d: { do: 'half', dir: 1 },
  u: { do: 'half', dir: -1 },
  'g g': { do: 'top' },
  G: { do: 'bottom' },
  h: { do: 'side', dir: -1 },
  l: { do: 'side', dir: 1 },
  ArrowLeft: { do: 'side', dir: -1 },
  ArrowRight: { do: 'side', dir: 1 },
  f: { do: 'hints', mode: 'open' },
  F: { do: 'hints', mode: 'window' },
  'y f': { do: 'hints', mode: 'copy' },
  H: { do: 'back' },
  L: { do: 'forward' },
  '/': { do: 'search' },
  n: { do: 'match', dir: 1 },
  N: { do: 'match', dir: -1 },
  ']': { do: 'heading', dir: 1 },
  '[': { do: 'heading', dir: -1 },
  o: { do: 'toc' },
  'g u': { do: 'up' },
  'y y': { do: 'copyPath' },
  '+': { do: 'scale', dir: 1 },
  '-': { do: 'scale', dir: -1 },
  '=': { do: 'scale', dir: 0 },
  e: { do: 'encoding' },
  s: { do: 'deck' },
  c: { do: 'source' },
  J: { do: 'scripts' },
  E: { do: 'expand' },
};
/** 複数のウィンドウで操作モードのとき、フォーカス中のウィンドウだけで行う操作(ブラウザの履歴・検索欄・目次・コピーなど) */
const LEAD_ONLY = new Set<DocAction['do']>(['back', 'forward', 'search', 'toc', 'up', 'copyPath', 'encoding', 'deck', 'source', 'scripts', 'expand']);

/** 操作パネルの Markdown の節(4.4)。続けてキーで選ぶもの(f / F / yf、目次)は、押すと操作モードに入る */
const O = ja.docOps;
export const docCommands: CommandDef<DocAction>[] = [
  { id: docKeys.H!, key: 'H', label: O.back }, { id: docKeys.L!, key: 'L', label: O.forward },
  { id: docKeys.f!, key: 'f', label: O.hints }, { id: docKeys.F!, key: 'F', label: O.hintsWindow }, { id: docKeys['y f']!, key: 'yf', label: O.hintsCopy },
  { id: docKeys['/']!, key: '/', label: O.search }, { id: docKeys.n!, key: 'n', label: O.matchNext }, { id: docKeys.N!, key: 'N', label: O.matchPrev },
  { id: docKeys.o!, key: 'o', label: O.toc }, { id: docKeys[']']!, key: ']', label: O.nextHeading }, { id: docKeys['[']!, key: '[', label: O.prevHeading },
  { id: docKeys['g g']!, key: 'gg', label: O.top }, { id: docKeys.G!, key: 'G', label: O.bottom },
  { id: docKeys['+']!, key: '+', label: O.larger }, { id: docKeys['-']!, key: '-', label: O.smaller }, { id: docKeys['=']!, key: '=', label: O.resetScale },
  { id: docKeys.e!, key: 'e', label: O.encoding },
  { id: docKeys.s!, key: 's', label: O.deck }, { id: docKeys.c!, key: 'c', label: O.source }, { id: docKeys.J!, key: 'J', label: O.scripts }, { id: docKeys.E!, key: 'E', label: O.expand },
  { id: docKeys['g u']!, key: 'gu', label: O.up }, { id: docKeys['y y']!, key: 'yy', label: O.copyPath },
];

/** ヒントの対象: リンク(href あり)か、コードブロックのコピーボタン */
type Hint = {
  label: string;
  href?: string;
  el: HTMLElement;
  x: number;
  y: number;
};

/** ウィンドウ内で移った文書。image なら文書ではなく画像を出す(f で選んだ画像の気軽なプレビュー) */
type Visit = { path: string; image?: boolean };

/** n 個のヒントの文字。全部同じ長さにして、打ち終わりを分かりやすくする */
export function hintLabels(n: number): string[] {
  let len = 1;
  while (HINT_CHARS.length ** len < n) len++;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let s = '';
    for (let j = 0, x = i; j < len; j++, x = Math.floor(x / HINT_CHARS.length)) s = HINT_CHARS[x % HINT_CHARS.length] + s;
    out.push(s);
  }
  return out;
}

/** 下部のバーのアイコンのボタン。説明にはキーも書く(マウスでもキーでも同じことができる) */
function BarButton({
  icon,
  label,
  onClick,
  disabled,
  pressed,
  large,
  ref,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  /** 戻る・進む・ページ送り(大きめに出す) */
  large?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={ref} type="button" className={`icon-button doc-bar-button${large ? ' large' : ''}`} title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={large ? 24 : 18} />
    </button>
  );
}

/** 幅の狭い画面の、その他のメニューの項目。pressed なら、選んでいる印を付ける */
function MenuItem({ icon, label, onSelect, disabled, pressed }: { icon: IconName; label: string; onSelect: (e: Event) => void; disabled?: boolean; pressed?: boolean }) {
  return (
    <DropdownMenu.Item className={`menu-item doc-menu-item${pressed ? ' pressed' : ''}`} disabled={disabled} onSelect={onSelect} aria-pressed={pressed}>
      <Icon name={icon} size={20} />
      {label}
    </DropdownMenu.Item>
  );
}

type Props = FrameProps & {
  id: number;
  /** 開いた文書(ウィンドウ内で移動すると onNavigate で知らせる) */
  path: string;
  /** 出す文書が、ウィンドウ内で何番目に移った先か。ブラウザの履歴(戻る・進む)が決める(4.5) */
  index: number;
  /** 閲覧範囲の起点 */
  root: string;
  events: Events;
  externalImages: boolean;
  onNavigate: (path: string) => void;
  /** リンクから別の文書へ移った(index 番目の文書として履歴に積んでもらう) */
  onVisit: (index: number) => void;
  /** 操作パネルから操作を実行する入口を渡す(閉じるときは null) */
  onRegister: (run: ((a: DocAction) => void) | null) => void;
  /** 操作モードのキーなどを受け取る入口を渡す(閉じるときは null) */
  onOp: (w: OpWindow | null) => void;
  /** 操作モードに入る(操作パネルから、続けてキーで選ぶものを押したとき) */
  onEnterOp: () => void;
  /** リンクヒントを出す(キャンバスが、操作モードの全ウィンドウのリンクにまとめて文字を割り当てる) */
  onStartHints: (mode: HintMode) => void;
  /** 検索の語を、一緒に操作モードに入っているほかのウィンドウにも渡す */
  onShare: (m: unknown) => void;
  onOpenFiles: (files: { path: string; media: MediaKind }[]) => void;
  onOpenDir: (dir: string) => void;
  onMessage: (m: string) => void;
  /** スライド用 Markdown のページ(21.5)。スライドでなければ null */
  onPager: (p: Pager | null) => void;
  /** スライド用 Markdown か(スライドの表示・展開のキーをヒントの帯に出すかに使う) */
  onSlides?: (on: boolean) => void;
  /** 文字の大きさ(17.3。ウィンドウの表示倍率としてセットに入れる。21.2)と、変えたとき */
  zoom?: number;
  onZoom: (zoom: number) => void;
  /** スライド用 Markdown の1ページだけを出す(キャンバスに広げたスライドのウィンドウ。21.7)。ページの番号 */
  section?: number;
  /** スライド用 Markdown をスライドとして出すか(21.5)と、変える */
  deck: boolean;
  onDeck: (on: boolean) => void;
  /** Markdown・HTML をソースで出すか(21.6)と、変える */
  source: boolean;
  onSource: (on: boolean) => void;
  /** スライド用 Markdown をキャンバスに広げる(21.7) */
  onExpand: (path: string) => void;
};

export function DocumentWindow({
  id,
  path: initial,
  index: wanted,
  root,
  events,
  externalImages,
  onNavigate,
  onVisit,
  onRegister,
  onOp,
  onEnterOp,
  onStartHints,
  onShare,
  onOpenFiles,
  onOpenDir,
  onMessage,
  onPager,
  onSlides,
  zoom,
  onZoom,
  section: sectionProp,
  deck: deckOn,
  onDeck,
  source: sourceOn,
  onSource,
  onExpand,
  ...frame
}: Props) {
  const opMode = frame.opMode;
  // 押しかけのキー(gg の1つ目の g など)はウィンドウごとに持つ。複数のウィンドウで操作モードのとき、同じキーが全部に届くため
  const [docMap] = useState(() => new KeySequence(docKeys));
  const scroller = useRef<HTMLDivElement>(null);
  const [visits, setVisits] = useState<Visit[]>([{ path: initial }]);
  const index = Math.min(wanted, visits.length - 1);
  const path = visits[index]!.path;
  const isImage = visits[index]!.image === true;
  /** テキスト・ログ・JSON・設定(21.6)。コードブロックにして描く */
  const isText = !isImage && isTextPath(path);
  /** ソースで出す Markdown・HTML(21.6)。キャンバスに広げたスライドのウィンドウは描いたまま */
  const showSource = sourceOn && !isImage && hasSource(path) && !(sectionProp !== undefined && index === 0);
  /** 描いて出す HTML(21.6) */
  const isHtml = !isImage && !showSource && isHtmlPath(path);
  /** 描いた HTML の中の文書(検索・見出し・リンクヒントで使う) */
  const [htmlDoc, setHtmlDoc] = useState<Document | null>(null);
  /** HTML のスクリプトを動かして描くか(ウィンドウの中だけで覚え、別の文書へ移ったら止める。ADR 0045) */
  const [scriptsAt, setScriptsAt] = useState<string | null>(null);
  const scripts = isHtml && scriptsAt === path;
  const htmlRoot = isHtml && !scripts ? htmlDoc : null;
  /** 文書ごとのスクロール位置(ウィンドウ内の番号 → 位置。戻ったときに同じ位置にする) */
  const scrolls = useRef(new Map<number, number>());
  /** リンクで移った直後: 先頭から(# があればその見出しから)出す */
  const fresh = useRef<{ hash?: string } | null>(null);
  const navState = useNavState();
  const canBack = navState.back && index > 0;
  const canForward = navState.forward && index < visits.length - 1;
  const [loaded, setLoaded] = useState<{ path: string; doc: TextDoc } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [reload, setReload] = useState(0);
  const [encodings, setEncodings] = useState<Record<string, TextEncoding>>({});
  const scale = docScaleIndex(zoom);
  const [hints, setHints] = useState<{
    mode: HintMode;
    typed: string;
    items: Hint[];
  } | null>(null);
  const [toc, setToc] = useState<{
    items: HTMLElement[];
    index: number;
  } | null>(null);
  const [search, setSearch] = useState<{
    query: string;
    editing: boolean;
    count: number;
    index: number;
  } | null>(null);
  const matches = useRef<Range[]>([]);
  const searchInput = useRef<HTMLInputElement>(null);
  /** 下部のバーの目次のボタン(押したときに、目次の外を押したとみなして閉じ、すぐ開き直さないように) */
  const tocButton = useRef<HTMLButtonElement>(null);
  /** 幅の狭い画面では、下部のバーを 戻る・進む・その他 の1段にし、ほかはその他のメニューに入れる(18.2) */
  const compact = useCompact();
  /** 描画し直したあとに戻すスクロール位置と、開く見出し */
  const pending = useRef<{ scroll?: number; hash?: string } | null>(null);

  // 移動したら、キャンバスにも今の文書を知らせる(タブの名前と、同じ文書を開いたときの判定に使う)
  const onNavigateRef = useRef(onNavigate);
  useLayoutEffect(() => {
    onNavigateRef.current = onNavigate;
  });
  useEffect(() => onNavigateRef.current(path), [path]);

  const encoding = encodings[path];
  useEffect(() => {
    if (isImage) return;
    let alive = true;
    api.text(path, encoding).then(
      (doc) => {
        if (!alive) return;
        setLoaded({ path, doc });
        setDeleted(false);
        setError(null);
      },
      (e: unknown) => {
        if (!alive) return;
        // 書き換えを見て読み直したら、なくなっていた: 最後の内容を残す(15.4)
        if (reload > 0 && e instanceof ApiError && (e.status === 404 || e.status === 403)) setDeleted(true);
        else setError(String(e instanceof Error ? e.message : e));
      },
    );
    return () => {
      alive = false;
    };
  }, [path, encoding, reload, isImage]);

  // ファイルの変更を監視する(F4 の仕組み)。変わったら、スクロール位置を保ったまま読み直す
  useEffect(() => {
    const owner = `doc-${id}`;
    const dir = dirname(path);
    const name = basename(path);
    events.watch([dir], owner);
    const off = events.subscribe((ev) => {
      if (ev.type === 'dirChanged' && ev.dir === dir && ev.name === name) setReload((n) => n + 1);
    });
    return () => {
      off();
      events.watch([], owner);
    };
  }, [events, id, path]);

  const body = () => htmlRoot?.body ?? scroller.current?.querySelector<HTMLElement>('[data-testid="doc-body"]') ?? null;

  /** 要素(か検索の一致)の画面での位置。描いた HTML の中のものは、枠の位置と倍率を足す */
  const boxOf = (x: Element | Range) => {
    const r = x.getBoundingClientRect();
    const owner = x instanceof Range ? x.startContainer.ownerDocument : x.ownerDocument;
    const f = owner && owner !== document ? (owner.defaultView?.frameElement as HTMLElement | null) : null;
    if (!f) return r;
    const o = f.getBoundingClientRect();
    const z = f.offsetWidth ? o.width / f.offsetWidth : 1;
    return new DOMRect(o.left + r.left * z, o.top + r.top * z, r.width * z, r.height * z);
  };

  /** 要素をスクロールの上端へ */
  const scrollToEl = (el: Element) => {
    const s = scroller.current;
    if (!s) return;
    s.scrollTop += boxOf(el).top - s.getBoundingClientRect().top;
  };

  const scrollToId = (target: string) => {
    const b = body();
    if (!b) return;
    const el = b.querySelector(`[id="${CSS.escape(target)}"]`) ?? b.querySelector(`[id="${CSS.escape('user-content-' + target)}"]`);
    if (el) scrollToEl(el);
  };

  // 出す文書が変わったら、戻す位置を決める(読み込みを待つ間にスクロール位置が 0 に縮むので、ここで覚えておく)
  useLayoutEffect(() => {
    const f = fresh.current;
    fresh.current = null;
    pending.current = f ? { scroll: 0, hash: f.hash } : { scroll: scrolls.current.get(index) ?? 0 };
    matches.current = [];
  }, [index]);
  const [shownIndex, setShownIndex] = useState(index);
  if (shownIndex !== index) {
    setShownIndex(index);
    setSearch(null);
  }

  // 描画し直したら、覚えておいた位置へ
  const doc = loaded?.path === path ? loaded.doc : null;
  /** スライド用 Markdown(21.5)なら、そのページ */
  const slides = useMemo(() => (doc && !doc.large && !isImage && !isTextPath(path) ? parseSlides(doc.text) : null), [doc, isImage, path]);
  /** キャンバスに広げたスライドのウィンドウ(21.7)なら、そのページ(ファイルの行を除いた文章)。リンクで移った先の文書は丸ごと出す */
  const section = sectionProp !== undefined && index === 0 ? sectionProp : undefined;
  const sectionDeck = useMemo(() => {
    if (section === undefined || !slides || !doc) return null;
    const plan = planSlides(doc.text);
    const page = plan?.pages[section];
    return plan && page ? { deck: { pages: [page.page], paginate: plan.paginate }, count: plan.pages.length } : null;
  }, [section, slides, doc]);
  /** スライドとして描くもの: スライドのウィンドウのページか、スライドとして出すと決めたスライド用 Markdown */
  const deck = showSource ? null : (sectionDeck?.deck ?? (deckOn ? slides : null));
  const [slidePage, setSlidePage] = useState(0);
  // 別の文書へ移ったら、最初のページから
  const [pagePath, setPagePath] = useState(path);
  if (pagePath !== path) {
    setPagePath(path);
    setSlidePage(0);
  }
  const pageCount = deck?.pages.length ?? 0;
  const shownPage = Math.min(slidePage, Math.max(0, pageCount - 1));
  const goSlide = useStable((n: number) => setSlidePage(Math.max(0, Math.min(pageCount - 1, n))));
  useLayoutEffect(() => {
    const p = pending.current;
    const el = scroller.current;
    if (!p || !el || !doc) return;
    pending.current = null;
    if (p.scroll !== undefined) el.scrollTop = p.scroll;
    if (p.hash) scrollToId(p.hash);
  });

  // 操作モードを抜けたら、開いているもの(ヒント・目次・検索欄)を閉じる
  const [wasOp, setWasOp] = useState(opMode);
  if (wasOp !== opMode) {
    setWasOp(opMode);
    if (!opMode) {
      setHints(null);
      setToc(null);
      if (search?.editing) setSearch(null);
    }
  }

  /**
   * ウィンドウ内で別の文書へ。ブラウザの履歴に積むので、戻る・進む(ボタン、H / L、ブラウザ、マウスのサイドボタン)で
   * 前の文書へ戻る(4.5)。今より先に移っていた文書は捨てる(ブラウザの履歴と同じ)
   */
  const navigate = (to: string, hash?: string, image?: boolean) => {
    for (const k of [...scrolls.current.keys()]) if (k > index) scrolls.current.delete(k);
    fresh.current = { hash };
    setVisits((v) => [...v.slice(0, index + 1), { path: to, image }]);
    onVisit(index + 1);
  };

  const copy = (text: string, done = ja.copied(text)) =>
    void navigator.clipboard?.writeText(text).then(
      () => onMessage(done),
      () => onMessage(ja.copyFailed),
    );
  const copyCode = useStable((text: string) => copy(text, ja.codeCopied));

  /** dew で開く: ディレクトリなら Home、画像はこのウィンドウの中(newWindow なら新しいウィンドウ)、そのほかはキャンバスの新しいウィンドウ */
  const openPath = async (target: string, newWindow: boolean) => {
    try {
      await api.tree(target);
      return onOpenDir(target);
    } catch {
      // ディレクトリではない
    }
    try {
      const entry = (await api.tree(dirname(target))).entries.find((e) => e.name === basename(target));
      if (!entry) return onMessage(`${basename(target)}: ${ja.notFound}`);
      if (entry.media === 'other') return onMessage(ja.cannotOpenKind(entry.name));
      if (entry.media === 'image' && !newWindow) return navigate(target, undefined, true);
      onOpenFiles([{ path: target, media: entry.media }]);
    } catch (e) {
      onMessage(String(e instanceof Error ? e.message : e));
    }
  };

  /** リンクを開く(17.2)。newWindow なら、dew で開けるものは新しいウィンドウで */
  const follow = useStable((link: Link, newWindow: boolean) => {
    switch (link.kind) {
      case 'anchor':
        return scrollToId(link.target);
      case 'external':
        return void window.open(link.target, '_blank', 'noopener,noreferrer');
      case 'markdown':
        if (newWindow) return onOpenFiles([{ path: link.target, media: 'markdown' }]);
        return navigate(link.target, link.hash);
      case 'path':
        return void openPath(link.target, newWindow);
      case 'none':
        return;
    }
  });

  /** 画面に見えているリンク(ヒントを付ける対象) */
  const hintTargets = useRef<HTMLElement[]>([]);
  const visibleLinks = () => {
    const s = scroller.current;
    const b = body();
    if (!s || !b) return [];
    const box = s.getBoundingClientRect();
    return [...b.querySelectorAll<HTMLElement>(htmlRoot ? 'a[href]' : 'a[data-href], [data-hint="copy"]')].filter((a) => {
      const r = boxOf(a);
      return r.width > 0 && r.bottom > box.top && r.top < box.bottom && r.right > box.left && r.left < box.right;
    });
  };
  /** 数えておいたリンクに、キャンバスが割り当てた文字のヒントを付ける */
  const showHints = (mode: HintMode, labels: string[]) => {
    const s = scroller.current;
    if (!s) return;
    const box = s.getBoundingClientRect();
    setHints({
      mode,
      typed: '',
      items: hintTargets.current.slice(0, labels.length).map((el, i) => {
        const r = boxOf(el);
        return {
          label: labels[i]!,
          href: el.dataset.href ?? el.getAttribute('href') ?? undefined,
          el,
          x: r.left - box.left + s.offsetLeft,
          y: r.top - box.top + s.offsetTop,
        };
      }),
    });
  };

  const pickHint = (h: Hint, mode: HintMode) => {
    setHints(null);
    // コードブロックのコピーボタンは、どのヒントで選んでもコピーする
    if (h.href === undefined) return h.el.click();
    const link = classifyLink(path, h.href);
    if (mode === 'copy') return copy(link.kind === 'markdown' || link.kind === 'path' ? link.target : h.href);
    follow(link, mode === 'window');
  };

  const headings = () => [...(body()?.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6') ?? [])];
  /** 見出しの、スクロールの上端からの位置 */
  const offsetOf = (el: Element) => boxOf(el).top - scroller.current!.getBoundingClientRect().top;

  /** ページ内検索(大文字小文字は区別しない)。一致を選択して見える位置へ */
  const runSearch = (query: string) => {
    const b = body();
    matches.current = [];
    if (b && query) {
      const q = query.toLowerCase();
      const owner = b.ownerDocument;
      const walker = owner.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n.textContent!.toLowerCase();
        for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) {
          const r = owner.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + q.length);
          matches.current.push(r);
        }
      }
    }
    setSearch({
      query,
      editing: false,
      count: matches.current.length,
      index: 0,
    });
    showMatch(0);
  };

  const showMatch = (i: number) => {
    const r = matches.current[i];
    const s = scroller.current;
    if (!r || !s) return;
    const sel = (r.startContainer.ownerDocument ?? document).getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    s.scrollTop += boxOf(r).top - s.getBoundingClientRect().top - s.clientHeight / 3;
  };

  const run = (a: DocAction) => {
    const s = scroller.current;
    if (!s) return;
    // スクリプトを動かしている HTML: スクロールは中へ送る。中の文書に触れる操作(検索・目次・リンクヒントなど)は使えない
    if (scripts) {
      const send = (c: ScriptCommand) => sendScript(s, c);
      switch (a.do) {
        case 'scroll':
          return send({ lines: a.lines * LINE });
        case 'half':
          return send({ by: a.dir / 2 });
        case 'top':
          return send({ to: 'top' });
        case 'bottom':
          return send({ to: 'bottom' });
        case 'hints':
        case 'search':
        case 'match':
        case 'heading':
        case 'toc':
        case 'side':
          return onMessage(ja.scriptsNoOp);
      }
    }
    if (a.do === 'hints') return onStartHints(a.mode);
    switch (a.do) {
      case 'scroll':
        return void (s.scrollTop += a.lines * LINE);
      case 'half':
        return void (s.scrollTop += (a.dir * s.clientHeight) / 2);
      case 'top':
        return void (s.scrollTop = 0);
      case 'bottom':
        return void (s.scrollTop = s.scrollHeight);
      case 'side':
        // 見えている幅の広い表・コードを横に動かす
        for (const el of s.querySelectorAll<HTMLElement>('.md-wide')) {
          const r = el.getBoundingClientRect();
          const box = s.getBoundingClientRect();
          if (r.bottom > box.top && r.top < box.bottom) el.scrollLeft += a.dir * COLUMN;
        }
        return void (s.scrollLeft += a.dir * COLUMN);
      // 戻る・進むは、このウィンドウの中で移った文書の間だけ(前の画面の Home などへは戻らない)
      case 'back':
        return canBack ? nav.back() : onMessage(ja.docNoBack);
      case 'forward':
        return canForward ? nav.forward() : onMessage(ja.docNoForward);
      case 'search':
        // 検索欄を出したまま抜けていたら、欄に戻る
        searchInput.current?.focus();
        return setSearch((x) => ({
          query: x?.query ?? '',
          editing: true,
          count: x?.count ?? 0,
          index: x?.index ?? 0,
        }));
      case 'match': {
        const n = matches.current.length;
        if (!search || !n) return;
        const index = (search.index + a.dir + n) % n;
        setSearch({ ...search, index });
        return showMatch(index);
      }
      case 'heading': {
        const hs = headings();
        const target = a.dir > 0 ? hs.find((h) => offsetOf(h) > 4) : hs.findLast((h) => offsetOf(h) < -4);
        return target && scrollToEl(target);
      }
      case 'toc': {
        const items = headings();
        // 今の位置の見出し(上端より上にある最後の見出し)から始める
        const current = items.findLastIndex((h) => offsetOf(h) <= 4);
        return setToc({ items, index: Math.max(0, current) });
      }
      case 'up':
        return onOpenDir(dirname(path));
      case 'copyPath':
        return copy(path);
      case 'scale':
        return onZoom(docZoomStep(zoom, a.dir));
      // スライドとしての表示と、ふつうの Markdown の表示を切り替える(21.5)
      // 読み込む前は、スライド用かどうか分からないので何もしない
      case 'deck':
        if (!doc) return;
        if (!slides) return onMessage(ja.notSlideDoc);
        if (sectionDeck) return;
        onDeck(!deckOn);
        return onMessage(deckOn ? ja.deckOff : ja.deckOn);
      // 描いた表示とソースの表示を切り替える(Markdown・HTML。21.6)
      case 'source':
        if (isImage || !hasSource(path)) return onMessage(ja.noSource);
        if (sectionProp !== undefined && index === 0) return onMessage(ja.noSourceSection);
        onSource(!sourceOn);
        return onMessage(sourceOn ? ja.sourceOff : ja.sourceOn);
      case 'scripts':
        if (!isHtml) return onMessage(ja.noScripts);
        setScriptsAt(scripts ? null : path);
        return onMessage(scripts ? ja.scriptsOff : ja.scriptsOn);
      case 'expand':
        if (!doc) return;
        if (!slides) return onMessage(ja.notSlideDoc);
        return onExpand(path);
      case 'encoding': {
        // 手で選べる文字コードを順に切り替える(15.8)。UTF-16 などほかのものからは UTF-8 へ
        if (!doc) return;
        const next = CHOICES[(CHOICES.indexOf(doc.encoding) + 1) % CHOICES.length]!;
        setEncodings((m) => ({ ...m, [path]: next }));
        return onMessage(ja.encodingChanged(ja.encodings[next]));
      }
    }
  };

  // 操作パネルから。続けてキーで選ぶものは操作モードに入る
  const runFromPanel = useStable((a: DocAction) => {
    if ((a.do === 'hints' || a.do === 'toc') && !opMode) onEnterOp();
    run(a);
  });
  const onRegisterRef = useRef(onRegister);
  useLayoutEffect(() => {
    onRegisterRef.current = onRegister;
  });
  useEffect(() => {
    onRegisterRef.current(runFromPanel);
    return () => onRegisterRef.current(null);
  }, [runFromPanel]);

  /** 操作モードのキー(キャンバスから受け取る)。使ったら true */
  const onKey = useStable((k: KeyInfo, ctx: OpContext): boolean => {
    // スライド: スクロール・リンクヒント・目次・検索は使わず、hjkl・矢印でページを送る(21.5)。+ - = は文字の大きさ。
    // s でふつうの表示へ、E でキャンバスに広げる。キャンバスに広げたスライドのウィンドウは1ページだけなので送らない
    if (deck) {
      if (k.key === 's' || k.key === 'E' || k.key === 'c') {
        if (ctx.lead) run({ do: k.key === 's' ? 'deck' : k.key === 'c' ? 'source' : 'expand' });
        return true;
      }
      if (sectionDeck) {
        if (k.key === '+' || k.key === '-' || k.key === '=') run({ do: 'scale', dir: k.key === '+' ? 1 : k.key === '-' ? -1 : 0 });
        return k.key in docKeys || k.key === 'g' || k.key === 'h' || k.key === 'l';
      }
      const d = ({ h: -1, k: -1, ArrowLeft: -1, ArrowUp: -1, l: 1, j: 1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[k.key];
      const to = d ? shownPage + d : k.key === 'g' ? 0 : k.key === 'G' ? pageCount - 1 : null;
      if (to !== null) {
        goSlide(to);
        return true;
      }
      if (k.key === '+' || k.key === '-' || k.key === '=') {
        run({ do: 'scale', dir: k.key === '+' ? 1 : k.key === '-' ? -1 : 0 });
        return true;
      }
      if (isLeaveKey(k.key)) return false;
      return k.key in docKeys;
    }
    if (toc) {
      if (k.key === 'o' || k.key === 'Backspace' || isLeaveKey(k.key)) setToc(null);
      else if (k.key === 'j' || k.key === 'ArrowDown') setToc({ ...toc, index: Math.min(toc.items.length - 1, toc.index + 1) });
      else if (k.key === 'k' || k.key === 'ArrowUp') setToc({ ...toc, index: Math.max(0, toc.index - 1) });
      else if (k.key === 'Enter') {
        const h = toc.items[toc.index];
        setToc(null);
        if (h) scrollToEl(h);
      }
      return true;
    }
    // 検索欄を出したまま抜けていたら、抜けるキーでまず検索欄を閉じる(1回で1段ずつ戻る)
    if (search?.editing && isLeaveKey(k.key)) {
      docMap.reset();
      setSearch(null);
      return true;
    }
    const a = docMap.push(k.key);
    if (a === null) return false;
    if (a !== 'pending' && (ctx.lead || !LEAD_ONLY.has(a.do))) run(a);
    return true;
  });
  const onShareIn = useStable((m: unknown): boolean => {
    const x = m as { search?: string };
    if (typeof x.search === 'string') runSearch(x.search);
    return true;
  });
  const hintsRef = useRef(hints);
  useLayoutEffect(() => {
    hintsRef.current = hints;
  });
  const visibleLinksRef = useRef(visibleLinks);
  const showHintsRef = useRef(showHints);
  const pickHintRef = useRef(pickHint);
  useLayoutEffect(() => {
    visibleLinksRef.current = visibleLinks;
    showHintsRef.current = showHints;
    pickHintRef.current = pickHint;
  });
  const opWindow = useMemo<OpWindow>(
    () => ({
      key: (k, ctx) => onKey(k, ctx),
      share: (m) => onShareIn(m),
      hints: {
        targets: () => {
          hintTargets.current = visibleLinksRef.current();
          return hintTargets.current.length;
        },
        show: (mode, labels) => showHintsRef.current(mode, labels),
        type: (typed) => setHints((h) => h && { ...h, typed }),
        pick: (label) => {
          const h = hintsRef.current;
          const item = h?.items.find((x) => x.label === label);
          if (h && item) pickHintRef.current(item, h.mode);
        },
        clear: () => setHints(null),
      },
    }),
    [onKey, onShareIn],
  );
  const onOpRef = useRef(onOp);
  useLayoutEffect(() => {
    onOpRef.current = onOp;
  });
  useEffect(() => {
    onOpRef.current(opWindow);
    return () => onOpRef.current(null);
  }, [opWindow]);
  // スライドのページを、スライドモードで送れるように渡す(21.4)
  const pageNow = useStable(() => shownPage);
  const countNow = useStable(() => pageCount);
  const pager = useMemo<Pager>(() => ({ count: countNow, page: pageNow, go: goSlide }), [countNow, pageNow, goSlide]);
  const onPagerRef = useRef(onPager);
  useLayoutEffect(() => {
    onPagerRef.current = onPager;
  });
  const isDeck = deck !== null && sectionDeck === null;
  useEffect(() => {
    onPagerRef.current(isDeck ? pager : null);
    return () => onPagerRef.current(null);
  }, [isDeck, pager]);
  const onSlidesRef = useRef(onSlides);
  useLayoutEffect(() => {
    onSlidesRef.current = onSlides;
  });
  const isSlides = slides !== null;
  useEffect(() => {
    onSlidesRef.current?.(isSlides);
    return () => onSlidesRef.current?.(false);
  }, [isSlides]);

  // キャンバスに広げたスライドのウィンドウは「slides.md 3枚目」
  const name = section !== undefined ? ja.slideSection(frame.nameOf(path), section + 1) : frame.nameOf(path);
  const large = doc?.large ?? false;
  return (
    <WindowFrame
      {...frame}
      testId="document-window"
      name={name}
      icon={isImage ? 'image' : isText && !isHtmlPath(path) ? 'text' : 'article'}
    >
      <Popover.Root open={toc !== null} onOpenChange={(o) => !o && setToc(null)}>
        {/* 目次の位置の基準: 文書の上端に幅いっぱいの高さ 0 の帯を置き、その右端の下に出す */}
        <Popover.Anchor asChild>
          <div className="doc-toc-anchor" />
        </Popover.Anchor>
        <div
          ref={scroller}
          className={`doc-scroll${isImage ? ' image' : ''}${deck ? ' slide' : ''}${scripts ? ' scripts' : ''}`}
          data-capture="dom"
          data-testid="doc-scroll"
          style={{ ['--doc-scale' as string]: DOC_SCALES[scale] }}
          onScroll={(e) => scrolls.current.set(index, e.currentTarget.scrollTop)}
        >
          {isImage ? (
            <div className="doc-image">
              <img src={api.mediaUrl(path)} alt={name} data-testid="doc-image" />
            </div>
          ) : error && !doc ? (
            <div className="doc-message" role="alert">
              {error}
            </div>
          ) : !doc ? (
            <div className="doc-message">{ja.loading}</div>
          ) : deck ? (
            <Suspense fallback={<div className="doc-message">{ja.loading}</div>}>
              <SlideView
                deck={deck}
                page={sectionDeck ? 0 : shownPage}
                number={sectionDeck ? section! + 1 : undefined}
                path={path}
                root={root}
                externalImages={externalImages}
                zoom={DOC_SCALES[scale]!}
                onLink={follow}
              />
            </Suspense>
          ) : large ? (
            <div className="md-body" data-testid="doc-body">
              <pre className="md-plain">{doc.text}</pre>
            </div>
          ) : scripts ? (
            <div className="md-body html-body scripts" data-testid="doc-body">
              <ScriptHtmlFrame
                path={path}
                reload={reload}
                scale={DOC_SCALES[scale]!}
                onNotice={(n) => onMessage(n.kind === 'storage' ? ja.htmlStorage(n.name) : ja.htmlScriptError(n.message))}
              />
            </div>
          ) : isHtml ? (
            <div className="md-body html-body" data-testid="doc-body">
              <HtmlFrame path={path} reload={reload} scale={DOC_SCALES[scale]!} onLink={follow} onDocument={setHtmlDoc} />
            </div>
          ) : (
            <Suspense fallback={<div className="doc-message">{ja.loading}</div>}>
              <MarkdownView
                text={showSource ? textToMarkdown(path, doc.text, isHtmlPath(path) ? 'xml' : 'markdown') : isText ? textToMarkdown(path, doc.text) : doc.text}
                path={path}
                root={root}
                externalImages={externalImages}
                onLink={follow}
                onCopyCode={copyCode}
                className={isText || showSource ? 'text-doc' : undefined}
              />
            </Suspense>
          )}
        </div>
        <Popover.Portal>
          <Popover.Content
            className="doc-toc"
            data-testid="doc-toc"
            side="bottom"
            align="end"
            sideOffset={8}
            alignOffset={8}
            // 上へ回り込むと画面の外へはみ出すので、下に出したまま高さを画面に収める(.doc-toc の max-height)
            avoidCollisions={false}
            collisionPadding={8}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => {
              if (tocButton.current?.contains(e.target as Node)) e.preventDefault();
            }}
            // 目次は Esc では閉じない(キー操作の側で o / Backspace で閉じる。15.3)
            onEscapeKeyDown={(e) => e.preventDefault()}
          >
            <div className="doc-toc-title">{ja.toc}</div>
            {toc && toc.items.length === 0 && <div className="doc-toc-empty">{ja.tocEmpty}</div>}
            <ul role="listbox" aria-label={ja.toc}>
              {toc?.items.map((h, i) => (
                <li
                  key={i}
                  role="option"
                  aria-selected={i === toc.index}
                  className={`doc-toc-item level-${h.tagName.slice(1)}`}
                  ref={(el) => {
                    if (i === toc.index) el?.scrollIntoView({ block: 'nearest' });
                  }}
                  onClick={() => {
                    setToc(null);
                    scrollToEl(h);
                  }}
                >
                  {h.textContent}
                </li>
              ))}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {hints &&
        hints.items
          .filter((h) => h.label.startsWith(hints.typed))
          .map((h) => (
            <span key={h.label} className="link-hint" data-testid="link-hint" data-href={h.href} style={{ left: h.x, top: h.y }}>
              {h.label}
            </span>
          ))}
      {search?.editing && (
        <input
          ref={searchInput}
          className="doc-search"
          autoFocus
          defaultValue={search.query}
          placeholder={ja.searchPlaceholder}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            // Esc・Ctrl+[ は入力欄から抜けるだけ(検索欄は残し、もう一度押すと閉じる)
            if (e.key === 'Enter') {
              runSearch(e.currentTarget.value);
              onShare({ search: e.currentTarget.value });
            }
            else if (leavesInput(e.nativeEvent)) e.currentTarget.blur();
            else return;
            e.preventDefault();
          }}
        />
      )}
      {sectionDeck ? (
        <footer className="doc-status deck" data-testid="doc-status">
          <span className="doc-note" data-testid="slide-page">
            {ja.pdfPage(section! + 1, sectionDeck.count)}
          </span>
        </footer>
      ) : deck ? (
        <footer className="doc-status deck" data-testid="doc-status">
          <div className="doc-status-side" />
          <div className="doc-nav">
            <BarButton large icon="arrowBack" label={ja.slidePrev} disabled={shownPage === 0} onClick={() => goSlide(shownPage - 1)} />
            <span className="doc-note" data-testid="slide-page">
              {ja.pdfPage(shownPage + 1, pageCount)}
            </span>
            <BarButton large icon="arrowForward" label={ja.slideNext} disabled={shownPage >= pageCount - 1} onClick={() => goSlide(shownPage + 1)} />
          </div>
          <div className="doc-status-side end" />
        </footer>
      ) : (
      <footer className="doc-status" data-testid="doc-status">
        {/* 戻る・進むはこのウィンドウの中で移った文書の間だけ(4.5)。押しやすいよう大きめにし、バーの左に置く */}
        <div className="doc-nav">
          <BarButton large icon="arrowBack" label={ja.docBack} disabled={!canBack} onClick={() => nav.back()} />
          <BarButton large icon="arrowForward" label={ja.docForward} disabled={!canForward} onClick={() => nav.forward()} />
        </div>
        <div className="doc-status-side">
          {deleted && <span className="doc-note error">{ja.docDeleted}</span>}
          {large && <span className="doc-note">{ja.docLarge}</span>}
          {!large && isText && isPlainPath(path) && <span className="doc-note" data-testid="doc-plain">{ja.docPlain}</span>}
          {search && !search.editing && (
            <>
              <span className="doc-note">{ja.searchCount(search.index, search.count)}</span>
              {search.count > 1 && (
                <>
                  <BarButton icon="arrowUp" label={ja.matchPrev} onClick={() => run({ do: 'match', dir: -1 })} />
                  <BarButton icon="arrowDown" label={ja.matchNext} onClick={() => run({ do: 'match', dir: 1 })} />
                </>
              )}
            </>
          )}
        </div>
        {compact ? (
          <div className="doc-status-side end">
            <DropdownMenu.Root>
              <DropdownMenu.Trigger className="icon-button doc-bar-button" data-testid="doc-more" title={ja.docMore} aria-label={ja.docMore}>
                <Icon name="more" size={20} />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  className="doc-menu doc-more-menu"
                  align="end"
                  side="top"
                  sideOffset={4}
                  // 閉じたときにボタンへフォーカスを戻さない(戻すと、メニューから開いた目次がすぐ閉じる)
                  onCloseAutoFocus={(e) => e.preventDefault()}
                >
                  {!isImage && hasSource(path) && !(sectionProp !== undefined && index === 0) && (
                    <>
                      <MenuItem icon="code" label={ja.docOps.source} pressed={showSource} onSelect={() => run({ do: 'source' })} />
                      {isHtml && <MenuItem icon="play" label={ja.docOps.scripts} pressed={scripts} onSelect={() => run({ do: 'scripts' })} />}
                      <DropdownMenu.Separator className="doc-menu-separator" />
                    </>
                  )}
                  {!isImage && (
                    <>
                      <MenuItem icon="search" label={ja.docOps.search} onSelect={() => run({ do: 'search' })} />
                      <MenuItem icon="toc" label={ja.docOps.toc} onSelect={() => run({ do: 'toc' })} />
                      <DropdownMenu.Separator className="doc-menu-separator" />
                      <MenuItem icon="textDecrease" label={ja.docOps.smaller} disabled={scale === 0} onSelect={(e) => (e.preventDefault(), run({ do: 'scale', dir: -1 }))} />
                      <MenuItem icon="textIncrease" label={ja.docOps.larger} disabled={scale === DOC_SCALES.length - 1} onSelect={(e) => (e.preventDefault(), run({ do: 'scale', dir: 1 }))} />
                      <DropdownMenu.Item className="menu-item doc-menu-item" onSelect={(e) => (e.preventDefault(), run({ do: 'scale', dir: 0 }))}>
                        <span className="doc-menu-icon-space" />
                        {ja.docOps.resetScale}({Math.round(DOC_SCALES[scale]! * 100)}%)
                      </DropdownMenu.Item>
                    </>
                  )}
                  {doc && (
                    <>
                      <DropdownMenu.Separator className="doc-menu-separator" />
                      <DropdownMenu.Label className="doc-menu-label">{ja.encoding}</DropdownMenu.Label>
                      <DropdownMenu.RadioGroup value={doc.encoding} onValueChange={(v) => setEncodings((m) => ({ ...m, [path]: v as TextEncoding }))}>
                        {CHOICES.map((c) => (
                          <DropdownMenu.RadioItem key={c} value={c} className="menu-item doc-menu-item">
                            {ja.encodings[c]}
                            {c === doc.detected && ` (${ja.detected})`}
                          </DropdownMenu.RadioItem>
                        ))}
                      </DropdownMenu.RadioGroup>
                    </>
                  )}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        ) : (
        <div className="doc-status-side end">
          {!isImage && hasSource(path) && !(sectionProp !== undefined && index === 0) && (
            <>
              <BarButton icon="code" label={ja.docSource} pressed={showSource} onClick={() => run({ do: 'source' })} />
              {isHtml && <BarButton icon="play" label={ja.docScripts} pressed={scripts} onClick={() => run({ do: 'scripts' })} />}
              <span className="doc-divider" />
            </>
          )}
          {!isImage && (
            <>
              <BarButton icon="search" label={ja.docSearch} pressed={search?.editing ?? false} onClick={() => (search?.editing ? setSearch(null) : run({ do: 'search' }))} />
              <BarButton ref={tocButton} icon="toc" label={ja.docToc} pressed={toc !== null} onClick={() => (toc ? setToc(null) : run({ do: 'toc' }))} />
              <span className="doc-divider" />
              <BarButton icon="textDecrease" label={ja.docSmaller} disabled={scale === 0} onClick={() => run({ do: 'scale', dir: -1 })} />
              <button type="button" className="text-button doc-scale" title={ja.docScaleReset} aria-label={ja.docScaleReset} onClick={() => run({ do: 'scale', dir: 0 })}>
                {Math.round(DOC_SCALES[scale]! * 100)}%
              </button>
              <BarButton icon="textIncrease" label={ja.docLarger} disabled={scale === DOC_SCALES.length - 1} onClick={() => run({ do: 'scale', dir: 1 })} />
              {doc && <span className="doc-divider" />}
            </>
          )}
          {doc && (
            <>
              {/* 文字コードはアイコンのボタンにし、今のものは押したメニューと説明に出す(狭いウィンドウでもバーに収まるように) */}
              <DropdownMenu.Root>
                <DropdownMenu.Trigger
                  className="icon-button doc-bar-button doc-encoding"
                  data-testid="doc-encoding"
                  data-encoding={ja.encodings[doc.encoding]}
                  title={ja.encodingNow(ja.encodings[doc.encoding])}
                  aria-label={ja.encodingNow(ja.encodings[doc.encoding])}
                >
                  <Icon name="encoding" size={18} />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content className="doc-menu" align="end" sideOffset={4}>
                    <DropdownMenu.RadioGroup value={doc.encoding} onValueChange={(v) => setEncodings((m) => ({ ...m, [path]: v as TextEncoding }))}>
                      {CHOICES.map((c) => (
                        <DropdownMenu.RadioItem key={c} value={c} className="menu-item doc-menu-item">
                          {ja.encodings[c]}
                          {c === doc.detected && ` (${ja.detected})`}
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </>
          )}
        </div>
        )}
      </footer>
      )}
    </WindowFrame>
  );
}

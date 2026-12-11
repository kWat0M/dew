// Home: yazi と同じ3カラム(親・現在・プレビュー)でファイルを選ぶ(4.1、5.2)
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import type { CommandDef } from '../commands';
import { HintBar } from '../ui/HintBar';
import { Toolbar, type ToolbarActions } from '../ui/Toolbar';
import { api, ApiError } from '../api/http';
import type { Events } from '../api/events';
import type { Entry } from '../protocol/Entry';
import type { MediaKind } from '../protocol/MediaKind';
import type { Tree } from '../protocol/Tree';
import { basename, dirname, join } from '../format';
import type { DownloadItem } from '../download';
import { ja } from '../i18n/ja';
import { Icon } from '../icons';
import { KeySequence, leavesInput } from '../keys';
import { droppedFiles, hasFiles, uploadFiles, type UploadProgress } from '../upload';
import { useCompact } from '../useCompact';
import { urlOf } from '../nav';
import { useKeys } from '../useKeys';
import { EntryList, type View } from './EntryList';
import { Preview } from './Preview';
import { SelectionList } from './SelectionList';
import './Home.css';

export type HomeAction =
  | 'down' | 'up' | 'parent' | 'enter' | 'open' | 'mark' | 'top' | 'bottom'
  | 'filter' | 'follow' | 'view' | 'hidden' | 'canvas' | 'initial' | 'history' | 'help' | 'compare' | 'download' | 'upload' | 'selection' | 'slides' | 'escape';

type Action = HomeAction;

/** 操作パネルに出す Home の操作(4.4) */
export const homeCommands: CommandDef<HomeAction>[] = [
  { id: 'down', key: 'j', label: '下へ' }, { id: 'up', key: 'k', label: '上へ' },
  { id: 'parent', key: 'h', label: '親へ' }, { id: 'enter', key: 'l', label: '中へ / 開く' },
  { id: 'open', key: 'Enter', label: '開く' }, { id: 'mark', key: 'Space', label: '選択' },
  { id: 'top', key: 'gg', label: '先頭' }, { id: 'bottom', key: 'G', label: '末尾' },
  { id: 'filter', key: '/', label: '絞り込み' }, { id: 'follow', key: 'n', label: '最新に追従' },
  { id: 'view', key: 'v', label: 'リスト / グリッド' }, { id: 'hidden', key: '.', label: '隠しファイル' },
  { id: 'initial', key: 'H', label: '初期位置へ' }, { id: 'canvas', key: 'Tab', label: 'キャンバスへ' },
  { id: 'selection', key: 'm', label: '選択中の一覧' }, { id: 'compare', key: 'c', label: '選択を比較' },
  { id: 'download', key: 'D', label: '保存' }, { id: 'upload', key: 'U', label: 'アップロード' },
  { id: 'slides', key: 'S', label: 'スライドをキャンバスに広げる' },
];

/** 操作パネルの上に出す、画面にボタンがない操作 */
export const homeQuick: CommandDef<HomeAction>[] = [{ id: 'open', key: 'Enter', label: '選択をまとめて開く' }];

/** Home のキーマップ(キー一覧・ヒントとの突き合わせのテストにも使う) */
export const homeBindings: Record<string, HomeAction> = {
  j: 'down', ArrowDown: 'down', k: 'up', ArrowUp: 'up',
  h: 'parent', ArrowLeft: 'parent', l: 'enter', ArrowRight: 'enter',
  Enter: 'open', ' ': 'mark', 'g g': 'top', G: 'bottom',
  '/': 'filter', n: 'follow', v: 'view', '.': 'hidden', Tab: 'canvas', H: 'initial', r: 'history', '?': 'help', m: 'selection', c: 'compare', D: 'download', U: 'upload', S: 'slides', Escape: 'escape', 'C-[': 'escape',
};
const keymap = new KeySequence<Action>(homeBindings);

export type DirRequest = { path: string; seq: number };

type Props = {
  events: Events;
  /** 閲覧範囲の起点(Markdown のプレビューで、範囲外の画像を出さない) */
  root: string;
  active: boolean;
  /** 表示を求めるディレクトリ(初期位置、H、dew <ディレクトリ> の指示) */
  dir: DirRequest | null;
  liveCount: number;
  onOpen: (files: { path: string; media: MediaKind }[]) => void;
  /** 選んだファイルを比較ウィンドウで開く(F7) */
  onCompare: (files: { path: string; media: MediaKind }[]) => void;
  /** スライド用 Markdown をキャンバスに広げる(21.7) */
  onExpandSlides: (path: string) => void;
  /** 保存する(18.3) */
  onDownload: (items: DownloadItem[]) => void;
  onCanvas: () => void;
  /** ディレクトリを移った(ブラウザの履歴に積む。4.5) */
  onNavigate: (dir: string) => void;
  /** 初期位置へ戻る(H) */
  onInitial: () => void;
  onHistory: () => void;
  onHelp: () => void;
  /** 上部バーの右に並べる共通のボタンの操作 */
  toolbar: ToolbarActions;
  /** 初期位置(パンくずに印を付ける) */
  initialDir: string | null;
  hints: boolean;
  onHideHints: () => void;
  /** 隠しファイルの表示と、最新ファイルへの追従(操作パネルのチェックボックスと共有する) */
  showHidden: boolean;
  onShowHidden: (v: boolean) => void;
  follow: boolean;
  onFollow: (v: boolean) => void;
  /** 操作パネルから操作を実行するための入口 */
  runRef: Ref<(a: HomeAction) => void>;
  onError: (message: string) => void;
  /** Home 以外の画面にファイルを落とした(キャンバスならウィンドウのセットとして読み込む) */
  onDropOutside?: (files: File[]) => void;
};

/** 開けるファイルか。開けないなら理由 */
function openable(e: Entry): string | null {
  if (!e.readable) return ja.unreadable;
  if (e.media === 'other') return ja.cannotOpenKind(e.name);
  return null;
}

export function Home(p: Props) {
  const [cwd, setCwd] = useState<string | null>(p.dir?.path ?? null);
  const [tree, setTree] = useState<Tree | null>(null);
  const [parent, setParent] = useState<Tree | null>(null);
  const [reload, setReload] = useState(0);
  const [previewReload, setPreviewReload] = useState(0);
  const [selectedName, setSelectedName] = useState<string | null>(null);

  const [view, setView] = useState<View>('list');
  const [filter, setFilter] = useState('');
  const [filtering, setFiltering] = useState(false);

  /** Space・Ctrl+クリックなどで選んだファイル(フルパス → 項目)。別のディレクトリへ移っても残す */
  const [marked, setMarked] = useState<Map<string, Entry>>(new Map());
  /** 選択中のファイルの一覧を出しているか(選択がなくなったら閉じる) */
  const [listOpen, setListOpen] = useState(false);
  if (listOpen && marked.size === 0) setListOpen(false);
  /** 選んだもののうち比較できるもの(読める画像・動画のファイル) */
  const comparable = useMemo(
    () => [...marked].filter(([, e]) => e.kind === 'file' && (e.media === 'video' || e.media === 'image') && e.readable),
    [marked],
  );
  const compact = useCompact();
  const [changed, setChanged] = useState<Set<string>>(new Set());
  /** ディレクトリごとに最後に選んでいた名前(戻ったとき・ブラウザの履歴で戻ったときに同じ位置にする) */
  const [remembered] = useState(() => new Map<string, string>());
  const followTarget = useRef<string | null>(null);
  const { onError, onOpen, onNavigate, showHidden, follow } = p;
  /** アップロードの進み具合(送っている間だけ)と、止めるための入口(19章) */
  const [uploading, setUploading] = useState<UploadProgress | null>(null);
  const uploadAbort = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** ファイルをドラッグして Home の上にあるか(置き場所の案内を出す) */
  const [dragging, setDragging] = useState(false);

  // 外から表示先が変わった(初期位置の取得、dew <ディレクトリ>)
  const [lastRequest, setLastRequest] = useState(p.dir);
  if (p.dir !== lastRequest) {
    setLastRequest(p.dir);
    if (p.dir) {
      setCwd(p.dir.path);
      setSelectedName(remembered.get(p.dir.path) ?? null);
      setFilter('');
    }
  }

  // 先に一覧を読めるか確かめ、読めたときだけ移る(閲覧範囲の外などは、メッセージだけ出して今の場所に留まる)
  const go = useCallback(
    (dir: string, select?: string, then?: () => void) => {
      api.tree(dir).then(
        () => {
          if (select !== undefined) remembered.set(dir, select);
          setCwd(dir);
          setSelectedName(remembered.get(dir) ?? null);
          setFilter('');
          setChanged(new Set());
          if (dir !== cwd) onNavigate(dir);
          then?.();
        },
        (err: unknown) => onError(err instanceof ApiError ? err.message : String(err)),
      );
    },
    [cwd, onError, onNavigate, remembered],
  );

  useEffect(() => {
    if (!cwd) return;
    let alive = true;
    api.tree(cwd).then(
      (t) => {
        if (!alive) return;
        setTree(t);
        // 追従モードで新しいファイルが来たら、選んで開く(F4)
        const target = followTarget.current;
        const e = target ? t.entries.find((x) => x.name === target) : undefined;
        if (e && e.kind === 'file' && openable(e) === null) {
          followTarget.current = null;
          setSelectedName(e.name);
          onOpen([{ path: join(t.path, e.name), media: e.media }]);
        }
      },
      (err: unknown) => alive && onError(err instanceof ApiError ? err.message : String(err)),
    );
    return () => {
      alive = false;
    };
  }, [cwd, reload, onError, onOpen]);

  const parentPath = tree?.path === cwd ? tree.parent : null;
  useEffect(() => {
    if (!parentPath) return;
    let alive = true;
    api.tree(parentPath).then((t) => alive && setParent(t), () => {});
    return () => {
      alive = false;
    };
  }, [parentPath, reload]);

  const entries = useMemo(() => {
    if (!tree || tree.path !== cwd) return [];
    const f = filter.toLowerCase();
    return tree.entries.filter((e) => (showHidden || !e.name.startsWith('.')) && (!f || e.name.toLowerCase().includes(f)));
  }, [tree, cwd, showHidden, filter]);
  const parentEntries = useMemo(
    () => (parent && parent.path === parentPath ? parent.entries.filter((e) => showHidden || !e.name.startsWith('.')) : []),
    [parent, parentPath, showHidden],
  );

  const found = selectedName === null ? -1 : entries.findIndex((e) => e.name === selectedName);
  const selected = entries.length === 0 ? -1 : found >= 0 ? found : 0;
  const current = entries[selected];
  /** 右カラムに中身を出しているディレクトリ */
  const previewDir = cwd && current?.kind === 'dir' && current.readable ? join(cwd, current.name) : null;

  // 見ているディレクトリの変更を受け取る。右カラムに中身を出しているディレクトリも見る
  // (録画の開始でできた空の dew-recordings/ に、止めたときに MP4 ができても、プレビューが空のままだった)
  useEffect(() => {
    if (cwd) p.events.watch([cwd, parentPath, previewDir].filter((d): d is string => d !== null));
  }, [p.events, cwd, parentPath, previewDir]);
  useEffect(
    () =>
      p.events.subscribe((ev) => {
        // 監視の登録が済んだら読み直す(登録までの変更と、再接続までの変更を拾う)
        if (ev.type === 'watching') {
          if (cwd && ev.dirs.includes(cwd)) setReload((n) => n + 1);
          if (previewDir && ev.dirs.includes(previewDir)) setPreviewReload((n) => n + 1);
          return;
        }
        if (ev.type !== 'dirChanged') return;
        if (ev.dir === previewDir) setPreviewReload((n) => n + 1);
        if (ev.dir !== cwd && ev.dir !== parentPath) return;
        if (ev.dir === cwd) {
          setChanged((s) => new Set(s).add(ev.name));
          if (follow) followTarget.current = ev.name;
        }
        setReload((n) => n + 1);
      }),
    [p.events, cwd, parentPath, previewDir, follow],
  );

  const select = (i: number) => {
    const e = entries[Math.max(0, Math.min(entries.length - 1, i))];
    if (!e || !cwd) return;
    setSelectedName(e.name);
    remembered.set(cwd, e.name);
  };

  const pathOf = (e: Entry) => join(cwd ?? '', e.name);
  /** 今のディレクトリで選ばれている名前(一覧の表示用) */
  const markedHere = useMemo(() => new Set(entries.filter((e) => marked.has(join(cwd ?? '', e.name))).map((e) => e.name)), [entries, marked, cwd]);

  const toggleMark = (e: Entry) =>
    setMarked((m) => {
      const n = new Map(m);
      if (!n.delete(pathOf(e))) n.set(pathOf(e), e);
      return n;
    });

  /** クリック: Shift で今の位置からの範囲を、Ctrl で1つずつ複数選択に加える */
  const clickEntry = (i: number, e: React.MouseEvent) => {
    // 幅の狭い画面: タップでディレクトリの中へ、ファイルは開く(18.2)
    if (compact && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      select(i);
      return enter(entries[i]);
    }
    if (e.shiftKey && selected >= 0) {
      const [a, b] = selected < i ? [selected, i] : [i, selected];
      setMarked((m) => {
        const n = new Map(m);
        for (const x of entries.slice(a, b + 1)) n.set(pathOf(x), x);
        return n;
      });
    } else if (e.ctrlKey || e.metaKey) {
      const x = entries[i];
      if (x) toggleMark(x);
    }
    select(i);
  };

  const openEntries = (list: [string, Entry][]) => {
    const files: { path: string; media: MediaKind }[] = [];
    for (const [path, e] of list) {
      const reason = openable(e);
      if (reason) onError(reason);
      else files.push({ path, media: e.media });
    }
    if (files.length) onOpen(files);
  };

  const enter = (e: Entry | undefined) => {
    if (!e || !cwd) return;
    if (e.kind === 'dir') {
      if (!e.readable) onError(ja.unreadable);
      else go(join(cwd, e.name));
    } else {
      openEntries([[pathOf(e), e]]);
    }
  };

  /**
   * 右カラムのディレクトリの中身を押した: ディレクトリならその中へ(押したものが左のカラムで選ばれる)、
   * ファイルなら選んでいたディレクトリへ移り、そのファイルを選んでキャンバスで開く
   */
  const pick = (child: Entry) => {
    if (!previewDir || !cwd || !current) return;
    remembered.set(cwd, current.name);
    if (child.kind === 'dir') {
      remembered.set(previewDir, child.name);
      return go(join(previewDir, child.name));
    }
    go(previewDir, child.name, () => openEntries([[join(previewDir, child.name), child]]));
  };

  const run = (a: Action) => {
    switch (a) {
      case 'down': return select(selected + 1);
      case 'up': return select(selected - 1);
      case 'top': return select(0);
      case 'bottom': return select(entries.length - 1);
      case 'parent':
        if (parentPath && cwd) go(parentPath, basename(cwd));
        return;
      case 'enter': return enter(current);
      case 'open': {
        // 選んだものがあれば(別のディレクトリのものも含めて)まとめて開く
        if (marked.size === 0) return enter(current);
        const list = [...marked].filter(([, e]) => e.kind === 'file');
        setMarked(new Map());
        return openEntries(list);
      }
      case 'mark':
        if (!current) return;
        toggleMark(current);
        return select(selected + 1);
      case 'filter': return setFiltering(true);
      case 'follow': return p.onFollow(!follow);
      case 'view': return setView((v) => (v === 'list' ? 'grid' : 'list'));
      case 'hidden': return p.onShowHidden(!showHidden);
      case 'canvas': return p.onCanvas();
      case 'initial': return p.onInitial();
      case 'history': return p.onHistory();
      case 'help': return p.onHelp();
      case 'compare': {
        if (comparable.length < 2) return onError(ja.compareNeedTwo);
        const skipped = marked.size - comparable.length;
        if (skipped > 0) onError(ja.compareSkipped(skipped));
        setMarked(new Map());
        return p.onCompare(comparable.map(([path, e]) => ({ path, media: e.media })));
      }
      case 'slides':
        // カーソルのファイル(スライド用 Markdown か は読んでから確かめる)
        if (!current || current.kind !== 'file' || current.media !== 'markdown') return onError(ja.slidesNeedMarkdown);
        return p.onExpandSlides(pathOf(current));
      case 'selection':
        if (marked.size === 0) return onError(ja.selectedNone);
        return setListOpen(true);
      case 'download': {
        // 選んだものがあれば全部、なければカーソルの位置のもの
        const list: [string, Entry][] = marked.size ? [...marked] : current && cwd ? [[join(cwd, current.name), current]] : [];
        if (list.length) p.onDownload(list.map(([path, e]) => ({ path, dir: e.kind === 'dir' })));
        return;
      }
      case 'upload':
        if (uploading) return onError(ja.uploadBusy);
        return fileInput.current?.click();
      case 'escape':
        setMarked(new Map());
        setFilter('');
        return;
    }
  };

  /** 今のディレクトリ(2カラム目)へ送る。終わったら、送った最初のファイルにカーソルを合わせる */
  const upload = async (files: File[]) => {
    if (!cwd || files.length === 0) return;
    if (uploading) return onError(ja.uploadBusy);
    const dir = cwd;
    const ctrl = new AbortController();
    uploadAbort.current = ctrl;
    setUploading({ done: 0, count: files.length, sent: 0, total: files.reduce((n, f) => n + f.size, 0) });
    const r = await uploadFiles(dir, files, setUploading, ctrl.signal);
    uploadAbort.current = null;
    setUploading(null);
    const renamed = r.saved.filter((s) => s.name !== s.savedAs);
    const first = r.saved[0];
    if (first) {
      remembered.set(dir, first.savedAs);
      // 送っている間に別のディレクトリへ移っていたら、カーソルは動かさない
      if (cwdRef.current === dir) {
        setSelectedName(first.savedAs);
        setReload((n) => n + 1);
      }
    }
    const lines = [
      r.canceled ? ja.uploadCanceled(r.saved.length) : r.saved.length ? ja.uploaded(r.saved.length) : null,
      ...renamed.map((s) => ja.uploadRenamed(s.name, s.savedAs)),
      ...r.failed.map((f) => ja.uploadFailed(f.name, f.message)),
    ].filter((l): l is string => l !== null);
    if (lines.length) onError(lines.join('\n'));
  };
  const uploadRef = useRef(upload);
  const cwdRef = useRef(cwd);
  useEffect(() => {
    uploadRef.current = upload;
    cwdRef.current = cwd;
  });

  // ドラッグ&ドロップ: Home の上に置いたファイルを今のディレクトリへ送る。
  // ほかの画面で置いたときも、ブラウザがそのファイルを開いて dew から離れないように止める
  const activeRef = useRef(p.active);
  const dropOutside = useRef(p.onDropOutside);
  useEffect(() => {
    activeRef.current = p.active;
    dropOutside.current = p.onDropOutside;
  });
  useEffect(() => {
    let depth = 0;
    const over = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      // キャンバスでは、書き出したウィンドウのセットを置ける(20.2)。'none' にするとブラウザが drop を送らない
      if (e.dataTransfer) e.dataTransfer.dropEffect = activeRef.current || dropOutside.current ? 'copy' : 'none';
    };
    const enter = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      depth++;
      if (activeRef.current) setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const { files, skipped } = droppedFiles(e.dataTransfer!);
      // Home 以外(キャンバス)に置いたもの: キャンバスならウィンドウのセットとして読み込む(20.2)
      if (!activeRef.current) return dropOutside.current ? dropOutside.current(files) : onError(ja.uploadOnHome);
      if (skipped) onError(ja.uploadNoDirs(skipped));
      void uploadRef.current(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [onError]);

  useImperativeHandle(p.runRef, () => run);

  useKeys((k, e) => {
    const a = keymap.push(k.key);
    if (a === null) return;
    e.preventDefault();
    if (a !== 'pending') run(a);
  }, p.active && !filtering && !listOpen);

  // 幅の狭い画面では、パンくずの末尾(今のディレクトリ)が見えるように右端まで送る
  const crumbsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = crumbsRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [cwd, compact]);

  const crumbs = useMemo(() => {
    if (!cwd) return [];
    const parts = cwd.split('/').filter(Boolean);
    return [{ name: '/', path: '/' }, ...parts.map((name, i) => ({ name, path: '/' + parts.slice(0, i + 1).join('/') }))];
  }, [cwd]);

  return (
    <div className={`home${compact ? ' compact' : ''}`}>
      <header className="home-bar">
        {compact ? (
          // 幅の狭い画面: 親へ戻るボタン(キャンバスへは右下のボタン)
          <button type="button" className="icon-button" title={ja.toParent} aria-label={ja.toParent} disabled={!parentPath} onClick={() => run('parent')}>
            <Icon name="arrowBack" />
          </button>
        ) : (
          // キャンバスの Home ボタンと同じ位置に置く
          <button type="button" className="icon-button" title={ja.toCanvas} aria-label={ja.canvasButton} onClick={p.onCanvas}>
            <Icon name="canvas" />
          </button>
        )}
        <nav className="crumbs" aria-label="path" ref={crumbsRef}>
          {crumbs.map((c, i) => {
            const initial = c.path === p.initialDir;
            return (
              <span key={c.path}>
                {i > 1 && <span className="crumb-sep">/</span>}
                {/* リンクにして、中クリックなどではブラウザの新しいタブでそのディレクトリを開けるようにする */}
                <a
                  href={urlOf({ screen: 'home', dir: c.path })}
                  className={`crumb${initial ? ' initial' : ''}`}
                  title={initial ? ja.initialDir : undefined}
                  data-testid={initial ? 'crumb-initial' : undefined}
                  onClick={(e) => {
                    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    go(c.path);
                  }}
                >
                  {c.name}
                </a>
              </span>
            );
          })}
          {current && (
            <span className="crumb-current">
              {crumbs.length > 1 && <span className="crumb-sep">/</span>}
              {current.name}
            </span>
          )}
        </nav>
        <div className="home-status">
          {marked.size > 0 && (
            <button type="button" className="chip chip-button" title={ja.selectedListKey} aria-haspopup="dialog" aria-expanded={listOpen} onClick={() => run('selection')}>
              {ja.selectedCount(marked.size)}
            </button>
          )}
          {comparable.length > 1 && !compact && (
            <button type="button" className="text-button with-icon" title={ja.compareKey} onClick={() => run('compare')}>
              <Icon name="compare" size={18} />
              {ja.compare}
            </button>
          )}
          {uploading && (
            <button type="button" className="chip chip-button" data-testid="upload-progress" title={ja.uploadCancel} onClick={() => uploadAbort.current?.abort()}>
              {ja.uploading(uploading.done + 1 > uploading.count ? uploading.count : uploading.done + 1, uploading.count, uploading.total ? Math.floor((uploading.sent / uploading.total) * 100) : 100)}
              <Icon name="close" size={16} />
            </button>
          )}
          {follow && <span className="chip">{ja.following}</span>}
          {showHidden && <span className="chip">{ja.hiddenShown}</span>}
          <Toolbar
            {...p.toolbar}
            lead={
              <>
                {!compact && (
                  <button type="button" className="icon-button" title={ja.downloadKey} aria-label={ja.download} onClick={() => run('download')}>
                    <Icon name="download" />
                  </button>
                )}
                <button type="button" className="icon-button" title={ja.uploadKey} aria-label={ja.upload} onClick={() => run('upload')}>
                  <Icon name="upload" />
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  data-testid="upload-input"
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = '';
                    void upload(files);
                  }}
                />
                <button type="button" className="icon-button" title={ja.filter} aria-label={ja.filter} onClick={() => setFiltering(true)}>
                  <Icon name="search" />
                </button>
              </>
            }
            middle={
              !compact && (
                <button type="button" className="icon-button" title={view === 'list' ? ja.viewGrid : ja.viewList} aria-label={view === 'list' ? ja.viewGrid : ja.viewList} onClick={() => run('view')}>
                  <Icon name={view === 'list' ? 'grid' : 'list'} />
                </button>
              )
            }
          />
        </div>
      </header>
      {/* 抜けたあとも、絞り込んでいる間は欄を出しておく(Esc でもう一度押すと解除) */}
      {(filtering || filter !== '') && (
        <input
          className="filter"
          autoFocus={filtering}
          onFocus={() => setFiltering(true)}
          placeholder={`${ja.filter}(${ja.filterHint})`}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setSelectedName(null);
          }}
          onKeyDown={(e) => {
            // Enter・Esc・Ctrl+[ で欄から抜ける(絞り込みは残す)
            if ((e.key === 'Enter' && !e.nativeEvent.isComposing) || leavesInput(e.nativeEvent)) {
              e.preventDefault();
              e.currentTarget.blur();
              setFiltering(false);
            }
          }}
        />
      )}
      <div className="columns">
        {!compact && (
          <EntryList
            testId="col-parent"
            label="parent"
            dir={parentPath ?? ''}
            entries={parentEntries}
            selected={cwd ? parentEntries.findIndex((e) => e.name === basename(cwd)) : -1}
            view="list"
            onClick={(i) => parentPath && go(join(parentPath, parentEntries[i]!.name))}
          />
        )}
        <EntryList
          testId="col-current"
          label="current"
          dir={cwd ?? ''}
          entries={entries}
          selected={selected}
          view={compact ? 'list' : view}
          changed={changed}
          marked={markedHere}
          thumbs
          onClick={clickEntry}
          onDoubleClick={(i) => enter(entries[i])}
          empty={tree ? ja.emptyDir : ja.loading}
        />
        {dragging && (
          <div className="drop-target" data-testid="drop-target">
            <Icon name="upload" size={32} />
            {ja.uploadDrop(cwd ?? '')}
          </div>
        )}
        {!compact && <Preview dir={cwd ?? ''} root={p.root} entry={current} showHidden={showHidden} reload={previewReload} onPick={pick} />}
      </div>
      {p.hints && !compact && (
        <HintBar
          items={listOpen ? ja.selectionHints : ja.homeHints.map(([k, l]) => [k, k === 'n' && p.follow ? ja.hintFollowOff : k === '.' && p.showHidden ? ja.hintHiddenOff : l])}
          onHide={p.onHideHints}
        />
      )}
      {listOpen && (
        <SelectionList
          paths={[...marked.keys()]}
          root={p.root}
          onGo={(path) => {
            setListOpen(false);
            go(dirname(path), basename(path));
          }}
          onUnmark={(path) =>
            setMarked((m) => {
              const n = new Map(m);
              n.delete(path);
              return n;
            })
          }
          onClose={() => setListOpen(false)}
        />
      )}
      <button type="button" className="fab" title={ja.toCanvas} onClick={p.onCanvas}>
        <Icon name="canvas" size={24} />
        {p.liveCount > 0 && (
          <span className="fab-badge" aria-label={ja.liveWindows(p.liveCount)}>
            {p.liveCount}
          </span>
        )}
      </button>
    </div>
  );
}

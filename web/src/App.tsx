// 画面は Home とキャンバスの2つ(4章)。開いたファイルはキャンバスのウィンドウになる
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/http';
import { Events } from './api/events';
import { notificationAvailable, requestNotification, showNotification, UNSEEN_MARK } from './attention';
import { canvasCommands, isCsv, isDocument, playCommands, quickPlayCommands, quickWindowCommands, windowCommands, windowHelp, Canvas, type CanvasRun, type NormalAction, type WindowAction, type Win } from './canvas/Canvas';
import type { Command, Section } from './commands';
import type { LiveWindow } from './protocol/LiveWindow';
import { useSettings } from './settings';
import { Dialog } from './ui/Dialog';
import { CONFIRM_BYTES, prepare, start as startDownload, type DownloadItem } from './download';
import { basename, dirname, formatSize, join } from './format';
import type { DownloadSize } from './protocol/DownloadSize';
import { OpsPanel } from './ui/OpsPanel';
import type { ToolbarActions } from './ui/Toolbar';
import { HistoryWindow } from './history/HistoryWindow';
import type { CompareMode } from './canvas/CompareWindow';
import { buildSet, isSetFile, layoutOf, parseSet, resolveSet, setFileName, withGroups, type WindowSet } from './canvas/sets';
import { saveBlob } from './canvas/snapshot';
import { slideSet, slidesFileName, slidesMarkdown } from './canvas/slideCanvas';
import { planSlides, type SlidePlan } from './doc/slides';
import { SaveDialog, type SaveTarget, type SaveWhere } from './canvas/SaveDialog';
import { OpenDialog } from './canvas/OpenDialog';
import { docCommands } from './doc/DocumentWindow';
import { csvCommands } from './csv/keys';
import { Home, homeCommands, homeQuick, type DirRequest, type HomeAction } from './home/Home';
import { ja } from './i18n/ja';
import { nav, type Place } from './nav';
import { readKey } from './keys';
import { Snackbar } from './ui/Snackbar';
import { isTyping } from './useKeys';
import './App.css';

type Screen = 'home' | 'canvas';

/** キャンバスに入ってから「ミュートを解除」と文字で出しておく時間 */
const MUTE_LABEL_MS = 5000;

/** 操作したことをサーバへ伝える間隔(dew <ファイル> の送り先を決めるのに使う) */
const ACTIVE_INTERVAL_MS = 1000;

/** 直前のキャンバス(ページを読み直したときに戻す。20.2)。ブラウザに覚える */
const CANVAS_KEY = 'dew.canvas';
/** 保存先を選ぶ画面・読み込む画面で前回選んだもの(20.4) */
const SAVE_KEY = 'dew.saveTo';
const OPEN_KEY = 'dew.openFrom';
type SavedCanvas = { set: WindowSet; ids: number[] };
function savePrefs(key = SAVE_KEY): { where: SaveWhere; dir: string | null } {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as { where?: unknown; dir?: unknown } | null;
    return { where: v?.where === 'server' ? 'server' : 'local', dir: typeof v?.dir === 'string' && v.dir ? v.dir : null };
  } catch {
    return { where: 'local', dir: null };
  }
}
function keepPrefs(key: string, where: SaveWhere, dir: string | null) {
  try {
    localStorage.setItem(key, JSON.stringify({ where, dir: where === 'server' ? dir : savePrefs(key).dir }));
  } catch {
    // 覚えられなくても保存・読み込みはできている
  }
}

export function App() {
  const [events] = useState(() => new Events());
  const [started, setStarted] = useState(false);
  const startedRef = useRef(false);
  /** 読み込んだときの場所(URL か、再読み込み前の履歴の項目。4.5) */
  const [initialPlace] = useState(() => nav.start());
  const [screen, setScreen] = useState<Screen>(initialPlace.screen);
  const screenRef = useRef<Screen>(initialPlace.screen);
  /** 全体のミュート。Home からキャンバスへ入るたびにオンにする(意図せず音が出ないように) */
  const [globalMuted, setGlobalMuted] = useState(true);
  /** キャンバスに入ってから約5秒は、ミュートボタンに「ミュートを解除」と出す */
  const [muteLabel, setMuteLabel] = useState(false);
  const muteLabelTimer = useRef<number | null>(null);
  const canvasRun = useRef<CanvasRun | null>(null);

  /** キャンバスを出す。Home から入るときは全体のミュートをオンにする */
  const showCanvas = useCallback(() => {
    if (screenRef.current !== 'canvas') {
      setGlobalMuted(true);
      setMuteLabel(true);
      if (muteLabelTimer.current !== null) clearTimeout(muteLabelTimer.current);
      muteLabelTimer.current = window.setTimeout(() => setMuteLabel(false), MUTE_LABEL_MS);
    }
    screenRef.current = 'canvas';
    setScreen('canvas');
  }, []);

  /** Home を出す。キャンバスの動画は止める */
  const showHome = useCallback(() => {
    if (screenRef.current === 'canvas') canvasRun.current?.pauseAll();
    screenRef.current = 'home';
    setScreen('home');
  }, []);
  /** Home の初期位置(最初に dew を起動したディレクトリ) */
  const [startDir, setStartDir] = useState<string | null>(null);
  /** 閲覧範囲の起点(Markdown の範囲外の画像を出さないのに使う) */
  const [root, setRoot] = useState('/');
  /** 開いた直後に操作モードにするウィンドウ(15.3、ADR 0030) */
  const [opRequest, setOpRequest] = useState<{ id: number; seq: number } | null>(null);
  const opSeq = useRef(0);
  /** Home に表示を求めるディレクトリ。seq を変えると同じ場所でも開き直す */
  const [homeRequest, setHomeRequest] = useState<DirRequest | null>(null);
  const seq = useRef(0);
  const [windows, setWindows] = useState<Win[]>([]);
  const windowsRef = useRef<Win[]>([]);
  useEffect(() => {
    windowsRef.current = windows;
  }, [windows]);
  const [focused, setFocused] = useState<number | null>(null);
  const focusedRef = useRef<number | null>(null);
  useEffect(() => {
    focusedRef.current = focused;
  }, [focused]);
  /** Home で出しているディレクトリ(null は初期位置) */
  const homeDir = useRef<string | null>(initialPlace.screen === 'home' ? initialPlace.dir : null);
  const startDirRef = useRef<string | null>(null);

  /** キャンバスの今の場所(フォーカス中のウィンドウと、それが文書なら何番目の文書か) */
  const canvasPlace = useCallback((focus: number | null): Place => {
    const w = windowsRef.current.find((x) => x.id === focus);
    return { screen: 'canvas', focus, ...(w && isDocument(w) ? { doc: { win: w.id, index: w.doc ?? 0 } } : {}) };
  }, []);
  /** 履歴に新しい場所を積む。今の項目がキャンバスなら、離れる前のフォーカスを書いておく(戻ったときにそのウィンドウへ) */
  const pushPlace = useCallback(
    (place: Place) => {
      const cur = nav.current();
      if (cur?.screen === 'canvas') nav.replace({ ...cur, focus: focusedRef.current });
      nav.push(place);
    },
    [],
  );

  /** キャンバスへ移る(画面が変わるときだけ履歴に積む)。focus は入った先でフォーカスするウィンドウ */
  const goCanvas = useCallback(
    (focus: number | null = focusedRef.current) => {
      if (screenRef.current !== 'canvas') pushPlace(canvasPlace(focus));
      showCanvas();
    },
    [pushPlace, canvasPlace, showCanvas],
  );
  /** Home へ移る(履歴に積む) */
  const goHome = useCallback(() => {
    if (screenRef.current !== 'home') pushPlace({ screen: 'home', dir: homeDir.current });
    showHome();
  }, [pushPlace, showHome]);
  /** Home でそのディレクトリを開いて移る(null は初期位置。履歴に積む) */
  const homeAt = useCallback(
    (dir: string | null) => {
      const path = dir ?? startDirRef.current;
      if (path === null) return;
      homeDir.current = dir;
      setHomeRequest({ path, seq: seq.current++ });
      pushPlace({ screen: 'home', dir });
      showHome();
    },
    [pushPlace, showHome],
  );
  const [ime, setIme] = useState(false);
  /** 動いているライブウィンドウの数(Home の FAB のバッジ) */
  const [liveCount, setLiveCount] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [settings, updateSettings] = useSettings();
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  const requestOp = useCallback((id: number) => {
    if (settingsRef.current.openInOpMode) setOpRequest({ id, seq: opSeq.current++ });
  }, []);
  // 隠しファイルの表示と最新ファイルへの追従。キーと操作パネルのチェックボックスで共有する
  const [showHidden, setShowHidden] = useState(false);
  const [follow, setFollow] = useState(false);
  const homeRun = useRef<((a: HomeAction) => void) | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const nextId = useRef(1);
  const lastActive = useRef(0);
  /** /ws/events が切れている(サーバ停止中。つなぎ直しを試み続ける) */
  const [offline, setOffline] = useState(false);
  /** 裏にあるときに表示指示が届いた(タイトルに ● を付ける) */
  const [unseen, setUnseen] = useState(false);
  const baseTitle = useRef(document.title);

  useEffect(() => events.subscribeState((online) => setOffline(!online)), [events]);
  useEffect(() => {
    document.title = unseen ? UNSEEN_MARK + baseTitle.current : baseTitle.current;
  }, [unseen]);
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) setUnseen(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // 保存先を選ぶ画面(20.4): キャンバスの画像とウィンドウのセットを、このパソコンかサーバー側に保存する。前回の保存先を覚えておく
  /** make があれば、保存先のディレクトリ(サーバー側に保存するとき。このパソコンなら null)に合わせて中身を作る */
  type SaveRequest = { blob: Blob; name: string; title: string; done: (where: string) => string; make?: (dir: string | null) => Blob };
  /** グループを作る(21.3)。タスクバーでは、グループのウィンドウのうち最後のものの次に置く */
  const onGroup = (members: number[]) => {
    const id = nextId.current++;
    setWindows((ws) => {
      const last = Math.max(...members.map((m) => ws.findIndex((w) => w.id === m)));
      const next = [...ws];
      next.splice(last + 1, 0, { id, path: '', media: 'other', group: members });
      return next;
    });
    return id;
  };
  /** キャンバスの同期再生と配置(操作パネルの設定に出す。21.1) */
  const [canvasView, setCanvasView] = useState({ synced: false, free: false });
  const [saveReq, setSaveReq] = useState<(SaveRequest & { where: SaveWhere; dir: string }) | null>(null);
  const saveTo = async (t: SaveTarget): Promise<string | null> => {
    const req = saveReq;
    if (!req) return null;
    let where: string;
    if (t.where === 'local') {
      saveBlob(req.make?.(null) ?? req.blob, req.name);
      where = ja.savedLocal(req.name);
    } else {
      if (!t.dir) return ja.saveNeedDir;
      if (!t.name) return ja.saveNeedName;
      try {
        const r = await api.saveFile(t.dir, t.name, req.make?.(t.dir) ?? req.blob);
        where = ja.savedServer(join(t.dir, r.name));
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    }
    keepPrefs(SAVE_KEY, t.where, t.where === 'server' ? t.dir : null);
    setSaveReq(null);
    setMessage(req.done(where));
    return null;
  };
  /** 保存先を選ぶ画面を出す。サーバー側のディレクトリは前回のもの、なければ Home で開いているディレクトリ */
  const askSave = useCallback((req: SaveRequest) => {
    const prefs = savePrefs();
    setSaveReq({ ...req, where: prefs.where, dir: prefs.dir ?? homeDir.current ?? startDirRef.current ?? '' });
  }, []);
  /** キャンバスで撮った画像を保存する */
  const onSaveImage = useCallback(
    (blob: Blob, name: string, note?: string) => askSave({ blob, name, title: ja.saveImageTitle, done: (where) => [where, note].filter(Boolean).join('\n') }),
    [askSave],
  );

  // ウィンドウのセット(20.2)。ライブウィンドウは入れず、読み込んでも残す
  /** 自動の復元を済ませたか(済むまでは、空のキャンバスで覚えている内容を消さない) */
  const restored = useRef(false);
  /**
   * セットのウィンドウを開き直す。今開いているファイルのウィンドウは閉じる。
   * restore(読み直したときの自動の復元)では、覚えておいた ID をそのまま使う(ブラウザの履歴がウィンドウを指せるように)
   */
  const applySet = useCallback(
    async (set: WindowSet, how: 'import' | 'restore' | 'slides', savedIds?: number[]) => {
      const resolved = await resolveSet(set);
      const missing = resolved.missing;
      // スライド用 Markdown から広げるときは、dew で表示できないファイルを開かない(21.7)
      const unsupported = how === 'slides' ? resolved.wins.filter(({ win }) => win.media === 'other').map(({ win }) => basename(win.path)) : [];
      const wins = how === 'slides' ? resolved.wins.filter(({ win }) => win.media !== 'other') : resolved.wins;
      // 戻している間に別のファイルが開かれたら、戻さない
      if (how === 'restore' && windowsRef.current.some((w) => !w.live)) return;
      const live = windowsRef.current.filter((w) => w.live);
      const reuse =
        how === 'restore' &&
        savedIds?.length === set.windows.length &&
        new Set(savedIds).size === savedIds.length &&
        !savedIds.some((id) => live.some((w) => w.id === id));
      const ids: (number | undefined)[] = set.windows.map(() => undefined);
      for (const { index } of wins) ids[index] = reuse ? savedIds![index] : nextId.current++;
      if (reuse) nextId.current = Math.max(nextId.current, ...savedIds!.map((id) => id + 1));
      const added = wins.map(({ index, win }) => ({ ...win, id: ids[index]! }));
      const groupIds: (number | undefined)[] = [];
      // スライドから広げたとき、開けたウィンドウが1つだけになったグループは、グループにしない(そのウィンドウのページにする)
      const groups = how === 'slides' ? set.groups?.map((g) => (g.members.filter((i) => ids[i] !== undefined).length < 2 ? { ...g, members: [] } : g)) : set.groups;
      const items = withGroups(
        wins.map(({ index }, i) => ({ index, win: added[i]! })),
        groups,
        ids,
        () => nextId.current++,
        groupIds,
      );
      setWindows([...live, ...items]);
      const focus = (set.focused !== null ? ids[set.focused] : undefined) ?? added[0]?.id ?? live.at(-1)?.id ?? null;
      setFocused(focus);
      canvasRun.current?.setLayout(layoutOf(set, ids as number[], groupIds));
      const pages = items.filter((w) => ('group' in w && w.group ? w.group.length > 0 : !items.some((g) => 'group' in g && g.group?.includes(w.id)))).length;
      const done = how === 'restore' ? ja.setRestored(added.length) : how === 'slides' ? ja.slidesExpanded(pages, added.length) : ja.setImported(added.length);
      setMessage([done, ...(missing.length ? [ja.setMissing(missing)] : []), ...(unsupported.length ? [ja.slidesUnsupported(unsupported)] : [])].join('\n'));
      if (how !== 'restore') goCanvas(focus);
    },
    [goCanvas],
  );
  const restoreCanvas = useCallback(async () => {
    try {
      const raw = localStorage.getItem(CANVAS_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as SavedCanvas;
        const set = parseSet(JSON.stringify(saved.set));
        if (set.windows.length) await applySet(set, 'restore', Array.isArray(saved.ids) ? saved.ids : undefined);
      }
    } catch {
      // 覚えた内容が壊れていても、空のキャンバスで始める
    } finally {
      restored.current = true;
    }
  }, [applySet]);
  /** w E: 書き出す(保存先を選んでから) */
  const exportSet = useCallback(() => {
    const wins = windowsRef.current.filter((w) => !w.live);
    const count = wins.filter((w) => !w.group).length;
    if (!count) return setMessage(ja.setEmpty);
    const layout = canvasRun.current?.layout();
    if (!layout) return;
    const set = buildSet(wins, layout, focusedRef.current);
    const live = windowsRef.current.filter((w) => w.live).length;
    askSave({
      blob: new Blob([JSON.stringify(set, null, 2)], { type: 'application/json' }),
      name: setFileName(),
      title: ja.saveSetTitle,
      done: (where) => `${ja.setExported(count, live)}\n${where}`,
    });
  }, [askSave]);
  /** スライド用 Markdown をキャンバスに広げる(md の操作モードの E・Home の S。21.7)。今開いているファイルのウィンドウは閉じる */
  const expandSlides = useCallback(
    async (path: string) => {
      let plan: SlidePlan | null;
      try {
        plan = planSlides((await api.text(path)).text);
      } catch (e) {
        return setMessage(e instanceof Error ? e.message : String(e));
      }
      if (!plan) return setMessage(ja.notSlideDoc);
      const set = slideSet(plan, path);
      if (!set.windows.length) return setMessage(ja.slidesEmpty);
      await applySet(set, 'slides');
    },
    [applySet],
  );
  /** w M: キャンバスのページをスライド用 Markdown に書き出す(21.7)。サーバー側に保存するときは、保存先からの相対パスにする */
  const exportSlides = useCallback(async () => {
    const wins = windowsRef.current.filter((w) => !w.live);
    if (!wins.some((w) => !w.group)) return setMessage(ja.setEmpty);
    // スライドのウィンドウ(広げたもの)は、そのページの文章を書く
    const plans = new Map<string, SlidePlan | null>();
    for (const path of new Set(wins.filter((w) => w.slide !== undefined).map((w) => w.path))) {
      try {
        plans.set(path, planSlides((await api.text(path)).text));
      } catch {
        plans.set(path, null);
      }
    }
    const sectionText = (path: string, i: number) => plans.get(path)?.pages[i]?.text ?? null;
    const make = (dir: string | null) => new Blob([slidesMarkdown(wins, dir, sectionText)], { type: 'text/markdown' });
    const live = windowsRef.current.filter((w) => w.live).length;
    askSave({
      blob: make(null),
      make,
      name: slidesFileName(),
      title: ja.saveSlidesTitle,
      done: (where) => `${ja.slidesExported(live)}\n${where}`,
    });
  }, [askSave]);
  const importFile = useCallback(
    async (f: File) => {
      try {
        await applySet(parseSet(await f.text()), 'import');
      } catch (e) {
        setMessage(ja.setReadFailed(e instanceof Error ? e.message : String(e)));
      }
    },
    [applySet],
  );
  /** w O・操作パネル: 読み込む画面(このパソコンかサーバー側か)。サーバー側のディレクトリは前回読み込んだ所、なければ保存先と同じ決め方 */
  const setInput = useRef<HTMLInputElement>(null);
  const [openReq, setOpenReq] = useState<{ where: SaveWhere; dir: string } | null>(null);
  const askOpen = useCallback(() => {
    const prefs = savePrefs(OPEN_KEY);
    setOpenReq({ where: prefs.where, dir: prefs.dir ?? savePrefs().dir ?? homeDir.current ?? startDirRef.current ?? '' });
  }, []);
  const openLocal = () => {
    keepPrefs(OPEN_KEY, 'local', null);
    setOpenReq(null);
    setInput.current?.click();
  };
  const openServer = async (path: string): Promise<string | null> => {
    let set: WindowSet;
    try {
      set = parseSet((await api.text(path)).text);
    } catch (e) {
      return ja.setReadFailed(e instanceof Error ? e.message : String(e));
    }
    keepPrefs(OPEN_KEY, 'server', dirname(path));
    setOpenReq(null);
    await applySet(set, 'import');
    return null;
  };
  /** Home 以外の画面に落としたファイル: キャンバスならセットとして読み込む */
  const onDropOutside = useCallback(
    (files: File[]) => {
      if (screenRef.current !== 'canvas') return setMessage(ja.uploadOnHome);
      if (files.length !== 1 || !isSetFile(files[0]!)) return setMessage(ja.setDropOne);
      void importFile(files[0]!);
    },
    [importFile],
  );
  const onRename = useCallback((id: number, title: string) => setWindows((ws) => ws.map((w) => (w.id === id ? { ...w, title: title || undefined } : w))), []);
  const onCompareMode = useCallback(
    (id: number, compareMode: CompareMode) => setWindows((ws) => ws.map((w) => (w.id === id && w.compareMode !== compareMode ? { ...w, compareMode } : w))),
    [],
  );
  // 直前のキャンバスを覚える(ウィンドウ・フォーカス・配置が変わるたび)
  const [layoutTick, setLayoutTick] = useState(0);
  const onLayoutChange = useCallback(() => setLayoutTick((t) => t + 1), []);
  useEffect(() => {
    if (!restored.current) return;
    try {
      const wins = windows.filter((w) => !w.live);
      const layout = canvasRun.current?.layout();
      if (!wins.length) localStorage.removeItem(CANVAS_KEY);
      else if (layout) localStorage.setItem(CANVAS_KEY, JSON.stringify({ set: buildSet(wins, layout, focused), ids: wins.filter((w) => !w.group).map((w) => w.id) } satisfies SavedCanvas));
    } catch {
      // 覚えられない環境(プライベートウィンドウなど)では、自動の復元をしない
    }
  }, [windows, focused, layoutTick]);

  useEffect(() => {
    events.start();
    api.info().then(
      (info) => {
        setStartDir(info.home);
        startDirRef.current = info.home;
        setRoot(info.root);
        setHomeRequest((r) => r ?? { path: homeDir.current ?? info.home, seq: seq.current++ });
        void restoreCanvas();
      },
      (e: unknown) => setMessage(String(e)),
    );
    return () => events.close();
  }, [events, restoreCanvas]);

  const open = useCallback(
    (files: Omit<Win, 'id'>[]) => {
      api.addHistory(files.map((f) => f.path));
      // 同じ文書がすでにあれば、新しく開かずにそのウィンドウへ(15.2)
      const existing = (f: Omit<Win, 'id'>) =>
        windowsRef.current.find((w) => ['markdown', 'csv', 'text', 'pdf'].includes(f.media) && !w.live && !w.members && !w.group && w.slide === undefined && w.path === f.path);
      const fresh = files.filter((f) => !existing(f));
      const added = fresh.map((f) => ({ ...f, id: nextId.current++ }));
      if (added.length) setWindows((ws) => [...ws, ...added]);
      const lastFile = files.at(-1)!;
      const target = existing(lastFile)?.id ?? added.at(-1)!.id;
      setFocused(target);
      requestOp(target);
      // 開いたばかりのウィンドウはまだ windowsRef にないので、文書なら最初の文書として積む
      if (screenRef.current !== 'canvas') pushPlace({ screen: 'canvas', focus: target, ...(lastFile.media === 'markdown' ? { doc: { win: target, index: 0 } } : {}) });
      showCanvas();
    },
    [pushPlace, showCanvas, requestOp],
  );

  // 比較ウィンドウ(F7)。1つのウィンドウに複数のファイルを入れる
  const openCompare = useCallback((files: Omit<Win, 'id'>[]) => {
    const id = nextId.current++;
    api.addHistory(files.map((f) => f.path));
    setWindows((ws) => [...ws, { id, path: files[0]!.path, media: files[0]!.media, members: files }]);
    setFocused(id);
    requestOp(id);
    goCanvas(id);
  }, [goCanvas, requestOp]);

  // ライブ描画のウィンドウ(L1、L2)。サーバの一覧に合わせて、増えたら足し、消えたら「終了」にする
  const knownLive = useRef(new Set<number>());
  const onLiveWindows = useCallback(
    (list: LiveWindow[]) => {
      const present = new Map(list.map((l) => [l.id, l]));
      const added = list.filter((l) => !knownLive.current.has(l.id));
      for (const l of added) knownLive.current.add(l.id);
      const newWins = added.map((l) => ({
        id: nextId.current++,
        path: '',
        media: 'video' as const,
        live: { id: l.id, title: l.title, width: l.width, height: l.height, audio: l.audio, recording: l.recording, exact: l.exact, ended: false },
      }));
      setWindows((ws) => [
        ...ws.map((w) => {
          if (!w.live) return w;
          const l = present.get(w.live.id);
          return { ...w, live: l ? { ...w.live, title: l.title, width: l.width, height: l.height, audio: l.audio, recording: l.recording } : { ...w.live, ended: true, recording: false } };
        }),
        ...newWins,
      ]);
      setLiveCount(list.length);
      if (newWins.length) {
        setFocused(newWins.at(-1)!.id);
        requestOp(newWins.at(-1)!.id);
        goCanvas(newWins.at(-1)!.id);
      }
    },
    [goCanvas, requestOp],
  );

  // CLI からの表示指示(F10)
  useEffect(
    () =>
      events.subscribe((ev) => {
        if (ev.type === 'liveWindows') return onLiveWindows(ev.windows);
        if (ev.type !== 'open') return;
        if (document.hidden) {
          setUnseen(true);
          if (settings.notify) showNotification(ja.notifyTitle, ev.path.split('/').pop() ?? ev.path);
        }
        if (ev.kind === 'dir') {
          homeAt(ev.path);
        } else {
          open([{ path: ev.path, media: ev.media }]);
        }
      }),
    [events, open, homeAt, onLiveWindows, settings.notify],
  );

  // 最初の操作で開始の表示を消す。以降は自動再生できる(7.6)。IME の状態も見る
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = readKey(e);
      if (k) setIme(k.ime);
      else if (e.key === 'Process') setIme(true);
    };
    const onAny = (e: Event) => {
      if (!startedRef.current) {
        startedRef.current = true;
        setStarted(true);
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      const now = Date.now();
      if (now - lastActive.current > ACTIVE_INTERVAL_MS) {
        lastActive.current = now;
        events.active();
      }
    };
    // マウスで押したボタンやチェックボックスにフォーカスを残さない(Space や Enter で押し直されないように)。
    // 選択欄(data-keep-focus)は、開いた一覧を続けてキーで選べるように残す。キー(Enter)で押したとき(detail が 0)も残す。
    // hjkl で欄を選ぶ画面(nav-dialog)では、画面そのものに移す(続けて hjkl を押せるように)
    const onClick = (e: MouseEvent) => {
      const t = e.target;
      if (e.detail > 0 && t instanceof HTMLElement && !isTyping(t) && t.closest('button, input') && !t.closest('[data-keep-focus]')) {
        const box = t.closest<HTMLElement>('.nav-dialog');
        if (box?.isConnected) box.focus();
        else (document.activeElement as HTMLElement | null)?.blur();
      }
    };
    window.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onAny, { capture: true });
    window.addEventListener('pointerdown', onAny, { capture: true });
    return () => {
      window.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onAny, { capture: true });
      window.removeEventListener('pointerdown', onAny, { capture: true });
    };
  }, [events]);

  const onError = useCallback((m: string) => setMessage(m), []);
  // 保存(18.3)。zip にまとめるときは先に合計を聞き、大きければ確かめる
  const [bigDownload, setBigDownload] = useState<{ items: DownloadItem[]; size: DownloadSize } | null>(null);
  const download = useCallback(
    async (items: DownloadItem[]) => {
      try {
        const size = await prepare(items);
        if (size && size.bytes > CONFIRM_BYTES) return setBigDownload({ items, size });
        startDownload(items);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    },
    [onError],
  );
  const stop = () => {
    setConfirmStop(false);
    void fetch('/api/shutdown', { method: 'POST' }).finally(() => {
      events.close();
      setStopped(true);
    });
  };

  const toolbar: ToolbarActions = {
    onHistory: () => setHistoryOpen(true),
    onHelp: () => setHelpOpen(true),
    onPanel: () => setPanelOpen((o) => !o),
    onShutdown: () => setConfirmStop(true),
  };
  const hideHints = () => updateSettings({ hints: false });
  const toggleAutoHideBar = () => {
    updateSettings({ autoHideBar: !settings.autoHideBar });
    onError(settings.autoHideBar ? ja.barShown : ja.barHidden);
  };

  const runHome = useCallback((a: HomeAction) => homeRun.current?.(a), []);
  const runNormal = useCallback((a: NormalAction) => canvasRun.current?.normal(a), []);
  const runWindow = useCallback((a: WindowAction) => canvasRun.current?.window(a), []);

  // 操作パネルに出す操作。今の画面のものと共通のもの(4.4)
  const sections: Section[] =
    screen === 'home'
      ? [{ title: ja.secHome, items: homeCommands.map((d) => ({ key: d.key, label: d.label, run: () => runHome(d.id) })) }]
      : [
          { title: ja.secPlay, items: playCommands.map((d) => ({ key: d.key, label: d.label, run: () => runNormal(d.id) })) },
          { title: ja.secCanvas, items: canvasCommands.map((d) => ({ key: d.key, label: d.label, run: () => runNormal(d.id) })) },
          { title: ja.secWindow, items: windowCommands.map((d) => ({ key: d.key, label: d.label, run: () => runWindow(d.id) })) },
        ];
  const quick: Command[] =
    screen === 'home'
      ? homeQuick.map((d) => ({ key: d.key, label: d.label, run: () => runHome(d.id) }))
      : [
          ...quickWindowCommands.map((d) => ({ key: d.key, label: d.label, run: () => runWindow(d.id) })),
          ...quickPlayCommands.map((d) => ({ key: d.key, label: d.label, run: () => runNormal(d.id) })),
        ];
  const canNotify = notificationAvailable();
  const toggles = [
    { label: ja.showHints, checked: settings.hints, onChange: (v: boolean) => updateSettings({ hints: v }) },
    { label: ja.openInOpMode, checked: settings.openInOpMode, onChange: (v: boolean) => updateSettings({ openInOpMode: v }) },
    { label: ja.externalImages, checked: settings.externalImages, onChange: (v: boolean) => updateSettings({ externalImages: v }) },
    {
      label: canNotify ? ja.notifyOpen : ja.notifyOpen + ja.notifyUnavailable,
      checked: canNotify && settings.notify,
      disabled: !canNotify,
      onChange: (v: boolean) => {
        if (!v) return updateSettings({ notify: false });
        void requestNotification().then((ok) => updateSettings({ notify: ok }));
      },
    },
    ...(screen === 'home'
      ? [
          { label: ja.followLatest, checked: follow, onChange: setFollow },
          { label: ja.showHidden, checked: showHidden, onChange: setShowHidden },
        ]
      : [
          { label: ja.autoHideBar, checked: settings.autoHideBar, onChange: (v: boolean) => updateSettings({ autoHideBar: v }) },
          // 押した値をすぐ出す(キャンバスからの知らせは描いたあとに届くので、それまで元の値に戻って見えないように)
          {
            label: ja.syncPlay,
            checked: canvasView.synced,
            onChange: (v: boolean) => {
              setCanvasView((x) => ({ ...x, synced: v }));
              canvasRun.current?.normal({ do: 'sync' });
            },
          },
          {
            label: ja.freeLayout,
            checked: canvasView.free,
            onChange: (v: boolean) => {
              setCanvasView((x) => ({ ...x, free: v }));
              canvasRun.current?.window({ do: 'layout' });
            },
          },
          { label: ja.syncAudio, checked: settings.syncAudio, onChange: (v: boolean) => updateSettings({ syncAudio: v }) },
        ]),
  ];
  sections.push({
    title: ja.secCommon,
    items: [
      { key: 'r', label: ja.history, run: () => setHistoryOpen(true) },
      { key: '?', label: ja.keyHelp, run: () => setHelpOpen(true) },
      { key: '', label: ja.shutdown, run: () => setConfirmStop(true) },
    ],
  });
  // フォーカス中の文書の操作は一番下に(基本は文書の下部のバーのボタンで操作する)
  const focusedWin = windows.find((w) => w.id === focused);
  if (screen === 'canvas' && focusedWin && isDocument(focusedWin))
    sections.push({ title: ja.secMarkdown, items: docCommands.map((d) => ({ key: d.key, label: d.label, run: () => canvasRun.current?.doc(d.id) })) });
  if (screen === 'canvas' && focusedWin && isCsv(focusedWin))
    sections.push({ title: ja.secCsv, items: csvCommands.map((d) => ({ key: d.key, label: d.label, run: () => canvasRun.current?.csv(d.id) })) });

  /** ドキュメントのリンクから、ディレクトリを Home で開く */
  const openDir = useCallback((dir: string) => homeAt(dir), [homeAt]);
  const onPathChange = useCallback((id: number, path: string) => setWindows((ws) => ws.map((w) => (w.id === id && w.path !== path ? { ...w, path } : w))), []);
  /** ドキュメントウィンドウの中でリンクから別の文書へ移った(履歴に積む) */
  const onVisit = useCallback(
    (id: number, index: number) => {
      setWindows((ws) => ws.map((w) => (w.id === id ? { ...w, doc: index } : w)));
      pushPlace({ screen: 'canvas', focus: id, doc: { win: id, index } });
    },
    [pushPlace],
  );
  /** Home でディレクトリを移った(履歴に積む) */
  const onHomeNavigate = useCallback(
    (dir: string) => {
      homeDir.current = dir;
      pushPlace({ screen: 'home', dir });
    },
    [pushPlace],
  );

  // ブラウザの戻る・進む(マウスのサイドボタンも)で、その項目の場所を出し直す(4.5)
  useEffect(
    () =>
      nav.onPop((place) => {
        if (place.screen === 'home') {
          const path = place.dir ?? startDirRef.current;
          if (path !== null && place.dir !== homeDir.current) setHomeRequest({ path, seq: seq.current++ });
          homeDir.current = place.dir;
          return showHome();
        }
        const { focus, doc } = place;
        if (doc) setWindows((ws) => ws.map((w) => (w.id === doc.win ? { ...w, doc: doc.index } : w)));
        if (focus !== null && windowsRef.current.some((w) => w.id === focus)) setFocused(focus);
        showCanvas();
      }),
    [showHome, showCanvas],
  );

  const toInitial = useCallback(() => homeAt(null), [homeAt]);
  const clearMessage = useCallback(() => setMessage(null), []);

  return (
    <div className="app">
      {/* 両方の画面を作ったまま残し、見えていない方を隠す(Home の状態と再生を保つため。4.1) */}
      <div className="screen" hidden={screen !== 'home'}>
        <Home
          events={events}
          root={root}
          active={started && screen === 'home' && !historyOpen}
          dir={homeRequest}
          liveCount={liveCount}
          onOpen={open}
          onCompare={openCompare}
          onExpandSlides={(path) => void expandSlides(path)}
          onDownload={download}
          onCanvas={() => goCanvas()}
          onNavigate={onHomeNavigate}
          onInitial={toInitial}
          onHistory={() => setHistoryOpen(true)}
          onHelp={() => setHelpOpen(true)}
          toolbar={toolbar}
          initialDir={startDir}
          hints={settings.hints}
          onHideHints={hideHints}
          showHidden={showHidden}
          onShowHidden={setShowHidden}
          follow={follow}
          onFollow={setFollow}
          runRef={homeRun}
          onError={onError}
          onDropOutside={onDropOutside}
        />
      </div>
      <div className="screen" hidden={screen !== 'canvas'}>
        <Canvas
          active={started && screen === 'canvas' && !historyOpen && !saveReq && !openReq}
          visible={screen === 'canvas'}
          windows={windows}
          focused={focused}
          onFocus={setFocused}
          onClose={(ids) => {
            // 閉じたウィンドウはグループから外し、空になったグループは消す(21.3)
            const rest = windows
              .filter((w) => !ids.includes(w.id))
              .map((w) => (w.group?.some((id) => ids.includes(id)) ? { ...w, group: w.group.filter((id) => !ids.includes(id)) } : w))
              .filter((w) => !w.group || w.group.length > 0);
            setWindows(rest);
            if (focused !== null && ids.includes(focused)) setFocused(rest.findLast((w) => !w.group)?.id ?? null);
          }}
          onReorder={(ids) => setWindows((ws) => ids.map((id) => ws.find((w) => w.id === id)!))}
          onGroup={onGroup}
          onUngroup={(id) => setWindows((ws) => ws.filter((w) => w.id !== id))}
          onZoom={(id, zoom) => setWindows((ws) => ws.map((w) => (w.id === id ? { ...w, zoom: zoom === 1 ? undefined : zoom } : w)))}
          onGroupGrid={(id, grid) => setWindows((ws) => ws.map((w) => (w.id === id ? { ...w, grid } : w)))}
          onDeck={(id, deck) => setWindows((ws) => ws.map((w) => (w.id === id ? { ...w, deck: deck || undefined } : w)))}
          onSource={(id, source) => setWindows((ws) => ws.map((w) => (w.id === id ? { ...w, source: source || undefined } : w)))}
          onCompare={openCompare}
          onExportSlides={() => void exportSlides()}
          onExpandSlides={(path) => void expandSlides(path)}
          onHome={goHome}
          onHistory={() => setHistoryOpen(true)}
          onHelp={() => setHelpOpen(true)}
          toolbar={toolbar}
          hints={settings.hints}
          onHideHints={hideHints}
          tabbar={settings.tabbar}
          autoHideBar={settings.autoHideBar}
          onToggleAutoHideBar={toggleAutoHideBar}
          onError={onError}
          syncAudio={settings.syncAudio}
          globalMuted={globalMuted}
          muteLabel={muteLabel}
          onToggleGlobalMute={() => setGlobalMuted((m) => !m)}
          onMessage={onError}
          runRef={canvasRun}
          events={events}
          root={root}
          externalImages={settings.externalImages}
          opRequest={opRequest}
          onOpenFiles={open}
          onOpenDir={openDir}
          onPathChange={onPathChange}
          onVisit={onVisit}
          onRename={onRename}
          onCompareMode={onCompareMode}
          onExportSet={exportSet}
          onSave={onSaveImage}
          onImportSet={askOpen}
          onLayoutChange={onLayoutChange}
          onView={setCanvasView}
        />
        <input
          ref={setInput}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="set-input"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (f) void importFile(f);
          }}
        />
      </div>
      {historyOpen && started && <HistoryWindow onOpen={open} onClose={() => setHistoryOpen(false)} onError={onError} />}
      {panelOpen && (
        <OpsPanel
          withHints={settings.hints}
          toggles={toggles}
          settings={settings}
          onSettings={updateSettings}
          quick={quick}
          sections={sections}
          actions={
            screen === 'canvas'
              ? {
                  title: ja.setSection,
                  items: [
                    { label: ja.setImportButton, icon: 'fileOpen', run: askOpen },
                    { label: ja.setExportButton, icon: 'fileSave', run: exportSet },
                  ],
                }
              : undefined
          }
          onClose={() => setPanelOpen(false)}
        />
      )}
      {saveReq && (
        <SaveDialog
          title={saveReq.title}
          name={saveReq.name}
          where={saveReq.where}
          dir={saveReq.dir}
          onSave={saveTo}
          onClose={() => setSaveReq(null)}
        />
      )}
      {openReq && <OpenDialog where={openReq.where} dir={openReq.dir} onLocal={openLocal} onServer={openServer} onClose={() => setOpenReq(null)} />}
      {helpOpen && (
        <Dialog title={ja.keyHelp} onClose={() => setHelpOpen(false)}>
          {(
            [
              [ja.secHome, ja.homeKeys],
              [ja.secCanvas, ja.canvasKeys],
              [ja.secOp, ja.opKeys],
              [ja.windowMode, windowHelp],
            ] as const
          ).map(([title, rows]) => (
            <section key={title} className="help-section">
              <h3>{title}</h3>
              <dl>
                {rows.map(([k, d]) => (
                  <div key={k} className="help-row">
                    <dt>
                      <kbd>{k}</kbd>
                    </dt>
                    <dd>{d}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </Dialog>
      )}
      {bigDownload && (
        <Dialog
          title={ja.downloadBig}
          onClose={() => setBigDownload(null)}
          actions={
            <>
              <button type="button" className="text-button" onClick={() => setBigDownload(null)}>
                {ja.cancel}
              </button>
              <button
                type="button"
                className="filled-button"
                onClick={() => {
                  startDownload(bigDownload.items);
                  setBigDownload(null);
                }}
              >
                {ja.downloadDo}
              </button>
            </>
          }
        >
          <p>{ja.downloadBigConfirm(formatSize(bigDownload.size.bytes), bigDownload.size.files)}</p>
        </Dialog>
      )}
      {confirmStop && (
        <Dialog
          title={ja.shutdown}
          onClose={() => setConfirmStop(false)}
          actions={
            <>
              <button type="button" className="text-button" onClick={() => setConfirmStop(false)}>
                {ja.cancel}
              </button>
              <button type="button" className="filled-button" onClick={stop}>
                {ja.shutdownDo}
              </button>
            </>
          }
        >
          <p>{ja.shutdownConfirm}</p>
        </Dialog>
      )}
      {offline && !stopped && (
        <div className="server-offline" data-testid="server-offline" role="status">
          {ja.serverOffline}
        </div>
      )}
      {stopped && (
        <div className="start-overlay stopped" data-testid="stopped">
          <div className="start-card">
            <h1>{ja.appTitle}</h1>
            <p className="start-prompt">{ja.stopped}</p>
          </div>
        </div>
      )}
      {ime && <div className="ime">{ja.imeOn}</div>}
      {!started && (
        <div className="start-overlay" data-testid="start-overlay">
          <div className="start-card">
            <h1>{ja.appTitle}</h1>
            <p className="start-prompt">{ja.startPrompt}</p>
            <p className="start-hint">{ja.startHint}</p>
          </div>
        </div>
      )}
      <Snackbar message={message} onClose={clearMessage} />
    </div>
  );
}

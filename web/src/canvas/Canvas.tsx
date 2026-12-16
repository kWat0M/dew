// キャンバス: 開いたファイルをフローティングウィンドウとして並べる(4.2、5.3、5.4)
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { CommandDef } from '../commands';
import { HintBar } from '../ui/HintBar';
import { Toolbar, type ToolbarActions } from '../ui/Toolbar';
import type { MediaKind } from '../protocol/MediaKind';
import { basename, distinctNames } from '../format';
import { ja } from '../i18n/ja';
import { Icon } from '../icons';
import { isLeaveKey, KeySequence } from '../keys';
import { useCompact } from '../useCompact';
import { useKeys } from '../useKeys';
import { useStable } from '../useStable';
import { cascade, GRID_MAX, neighbor, tile, type Dir, type Grid, type Rect } from './layout';
import { CompareWindow, type CompareMode, type Member } from './CompareWindow';
import { LiveAudioMix, useLiveSound } from './liveAudio';
import { LiveWindow, type LiveApi, type LiveInfo } from './LiveWindow';
import { Dialog } from '../ui/Dialog';
import { PlayerWindow, type PlayerApi } from './PlayerWindow';
import { DocumentWindow, HINT_CHARS, hintLabels, type DocAction } from '../doc/DocumentWindow';
import { PdfWindow } from '../doc/PdfWindow';
import { hasSource, isHtmlPath } from '../doc/text';
import { CsvWindow } from '../csv/CsvWindow';
import type { CsvAction } from '../csv/keys';
import type { Events } from '../api/events';
import { SyncGroup } from './sync';
import type { HintMode, OpWindow, Pager } from './op';
import type { CanvasLayout } from './sets';
import { docZoomStep, pdfZoomStep } from './zoom';
import { captureCanvas, captureDomWhole, captureMediaWhole, captureWindow, copyPng, pngName, toBlob } from './snapshot';
import type { CsvShot, ShotRange } from '../csv/tableShot';
import { barItems, ShotBar, type BarItem, type ShotScope } from './ShotBar';
import { TextField } from './SaveDialog';
import './Canvas.css';

/**
 * キャンバスのウィンドウ。members があれば比較ウィンドウ、media が markdown ならドキュメントウィンドウ。
 * doc はドキュメントウィンドウで今出している文書が、ウィンドウ内で何番目に移った先か(ブラウザの履歴が決める。4.5)。
 * title は付けた名前(20.1)、compareMode は比較ウィンドウの表示(ウィンドウのセットに入れる。20.2)
 */
/**
 * キャンバスのタスクバーの1項目: ウィンドウか、グループ(21.3)。グループは group にウィンドウの ID を持ち、path は空。
 * zoom はウィンドウの表示倍率(21.2)
 */
export type Win = {
  id: number;
  path: string;
  media: MediaKind;
  members?: Member[];
  live?: LiveInfo;
  doc?: number;
  title?: string;
  compareMode?: CompareMode;
  group?: number[];
  zoom?: number;
  /** スライド用 Markdown の1ページだけを出すウィンドウ(キャンバスに広げたもの。21.7)。ページの番号(0 始まり) */
  slide?: number;
  /** スライド用 Markdown をスライドとして出す(21.5) */
  deck?: boolean;
  /** Markdown・HTML をソースで出す(21.6) */
  source?: boolean;
  /** グループのタイルの列と行の数(21.8) */
  grid?: Grid;
};

/**
 * 名前を付けていないときの名前(ライブはアプリのウィンドウ名、比較はファイル名を並べたもの)。
 * nameOf はファイルの出す名前(キャンバスに同じファイル名のものがあれば親のディレクトリ付き)
 */
export function defaultName(w: Win, nameOf: (path: string) => string = basename): string {
  if (w.live) return w.live.title || ja.liveUntitled;
  if (w.members) return ja.compareTitle(w.members.map((m) => nameOf(m.path)));
  return w.slide !== undefined ? ja.slideSection(nameOf(w.path), w.slide + 1) : nameOf(w.path);
}

/** キャンバスに開いているファイルの出す名前。ファイル名が同じものは、違う階層まで親のディレクトリを付ける */
function fileNames(ws: Win[]): (path: string) => string {
  const paths = [...new Set(ws.flatMap((w) => (w.live ? [] : w.members ? w.members.map((m) => m.path) : [w.path])))];
  const shown = distinctNames(paths);
  const names = new Map(paths.map((path, i) => [path, shown[i]!]));
  return (path) => names.get(path) ?? basename(path);
}

/** 再生のキー(操作モードのウィンドウ、なければ選択中かフォーカス中のウィンドウに効く) */
type PlayAction =
  | { do: 'toggle' } | { do: 'seek'; sec: number } | { do: 'step'; dir: 1 | -1 } | { do: 'percent'; n: number }
  | { do: 'speed'; dir: 1 | -1 } | { do: 'ab' } | { do: 'mute' } | { do: 'zoom' } | { do: 'zoomBy'; f: number } | { do: 'pan'; dx: number; dy: number };

/** 操作パネルから操作を実行するための入口 */
export type CanvasRun = {
  normal: (a: NormalAction) => void;
  window: (a: WindowAction) => void;
  /** Home へ戻るときに全ウィンドウを止める */
  pauseAll: () => void;
  /** フォーカス中のドキュメントウィンドウの操作 */
  doc: (a: DocAction) => void;
  /** フォーカス中の CSV のウィンドウの操作 */
  csv: (a: CsvAction) => void;
  /** 今の配置(ウィンドウのセットに入れる。自由配置の位置と大きさはキャンバスに対する割合) */
  layout: () => CanvasLayout;
  /** セットを読み込んだときに配置を戻す */
  setLayout: (l: CanvasLayout) => void;
};

export type NormalAction =
  | PlayAction
  | { do: 'focusDir'; dir: Dir } | { do: 'operate' }
  | { do: 'maximize' } | { do: 'minimize' } | { do: 'all' } | { do: 'home' } | { do: 'select' } | { do: 'help' } | { do: 'history' }
  | { do: 'windowMode' } | { do: 'sync' } | { do: 'autoHideBar' } | { do: 'compareMode'; dir: 1 | -1 } | { do: 'globalMute' } | { do: 'input' } | { do: 'sendText' }
  | { do: 'record' } | { do: 'live' } | { do: 'escape' }
  | { do: 'copyWindow' } | { do: 'shot' }
  | { do: 'page'; dir: 1 | -1 } | { do: 'winZoom'; dir: 1 | -1 | 0 } | { do: 'slide' } | { do: 'compareArrow'; dir: 1 | -1 };

/** ウィンドウ操作モードのキー */
export type WindowAction =
  | { do: 'focusN'; n: number } | { do: 'focusDir'; dir: Dir } | { do: 'moveDir'; dir: Dir }
  | { do: 'select' } | { do: 'selectAll' } | { do: 'grow'; f: number } | { do: 'equalize' } | { do: 'layout' }
  | { do: 'minimize' } | { do: 'maximize' } | { do: 'only' } | { do: 'close' } | { do: 'closeAll' } | { do: 'fitApp' } | { do: 'exit' }
  | { do: 'rename' } | { do: 'exportSet' } | { do: 'importSet' }
  | { do: 'group' } | { do: 'ungroup' } | { do: 'movePage'; dir: 1 | -1 }
  | { do: 'compare' } | { do: 'grid' } | { do: 'exportSlides' };

/**
 * キャンバスのノーマルモードのキー(5.3)。hjkl でウィンドウを選び、i / Enter で操作モードに入る。
 * ウィンドウの中の操作(再生・スクロールなど)は操作モードで行う(ADR 0030)。キー一覧・ヒントとの突き合わせのテストにも使う
 */
export const normal: Record<string, NormalAction> = {
  h: { do: 'focusDir', dir: 'h' }, j: { do: 'focusDir', dir: 'j' }, k: { do: 'focusDir', dir: 'k' }, l: { do: 'focusDir', dir: 'l' },
  ArrowLeft: { do: 'focusDir', dir: 'h' }, ArrowDown: { do: 'focusDir', dir: 'j' }, ArrowUp: { do: 'focusDir', dir: 'k' }, ArrowRight: { do: 'focusDir', dir: 'l' },
  i: { do: 'operate' }, Enter: { do: 'operate' }, ' ': { do: 'select' },
  f: { do: 'maximize' }, m: { do: 'minimize' }, K: { do: 'all' }, Tab: { do: 'home' }, '?': { do: 'help' },
  w: { do: 'windowMode' }, r: { do: 'history' }, s: { do: 'autoHideBar' }, M: { do: 'globalMute' }, R: { do: 'record' },
  y: { do: 'copyWindow' }, p: { do: 'shot' },
  H: { do: 'page', dir: -1 }, L: { do: 'page', dir: 1 }, S: { do: 'slide' }, '+': { do: 'winZoom', dir: 1 }, '-': { do: 'winZoom', dir: -1 }, '=': { do: 'winZoom', dir: 0 },
  Escape: { do: 'escape' }, 'C-[': { do: 'escape' },
};

/** 操作モードのキー: 動画・音声(5.3) */
export const playKeys: Record<string, NormalAction> = {
  k: { do: 'toggle' }, ' ': { do: 'toggle' },
  j: { do: 'seek', sec: -5 }, l: { do: 'seek', sec: 5 }, ArrowLeft: { do: 'seek', sec: -5 }, ArrowRight: { do: 'seek', sec: 5 },
  J: { do: 'seek', sec: -30 }, L: { do: 'seek', sec: 30 },
  ',': { do: 'step', dir: -1 }, '.': { do: 'step', dir: 1 },
  '[': { do: 'speed', dir: -1 }, ']': { do: 'speed', dir: 1 },
  b: { do: 'ab' }, m: { do: 'mute' }, z: { do: 'zoom' },
};
for (let n = 0; n <= 9; n++) playKeys[String(n)] = { do: 'percent', n };
/**
 * 操作モードのキー: 比較ウィンドウ。h / l(と c)で表示(並べる・スライダー・差分)を切り替える。
 * ← / → は、スライダーの表示では境目を動かし、ほかの表示では動画の5秒の移動
 * (j / l の組がばらばらにならないよう、j も使わない)。等倍 / フィット(z)はない
 */
export const compareKeys: Record<string, NormalAction> = {
  ...Object.fromEntries(Object.entries(playKeys).filter(([k]) => !['j', 'l', 'z'].includes(k))),
  h: { do: 'compareMode', dir: -1 }, l: { do: 'compareMode', dir: 1 }, c: { do: 'compareMode', dir: 1 },
  ArrowLeft: { do: 'compareArrow', dir: -1 }, ArrowRight: { do: 'compareArrow', dir: 1 },
  '+': { do: 'zoomBy', f: 1.25 }, '-': { do: 'zoomBy', f: 0.8 },
};
/** 操作モードのキー: 画像(hjkl で表示位置を動かす) */
const PAN = 80;
export const imageKeys: Record<string, NormalAction> = {
  h: { do: 'pan', dx: PAN, dy: 0 }, l: { do: 'pan', dx: -PAN, dy: 0 }, k: { do: 'pan', dx: 0, dy: PAN }, j: { do: 'pan', dx: 0, dy: -PAN },
  ArrowLeft: { do: 'pan', dx: PAN, dy: 0 }, ArrowRight: { do: 'pan', dx: -PAN, dy: 0 }, ArrowUp: { do: 'pan', dx: 0, dy: PAN }, ArrowDown: { do: 'pan', dx: 0, dy: -PAN },
  z: { do: 'zoom' }, '+': { do: 'zoomBy', f: 1.25 }, '-': { do: 'zoomBy', f: 0.8 },
};
/** 操作モードのキー: ライブ(再生のキーは直近 30 秒の一時停止・巻き戻しに効く。i / Enter でさらに入力モードへ) */
export const liveKeys: Record<string, NormalAction> = {
  ...Object.fromEntries(Object.entries(playKeys).filter(([k]) => !['[', ']', 'b'].includes(k))),
  i: { do: 'input' }, Enter: { do: 'input' }, I: { do: 'sendText' }, G: { do: 'live' }, R: { do: 'record' },
};

export const windowKeys: Record<string, WindowAction> = {
  h: { do: 'focusDir', dir: 'h' }, j: { do: 'focusDir', dir: 'j' }, k: { do: 'focusDir', dir: 'k' }, l: { do: 'focusDir', dir: 'l' },
  H: { do: 'moveDir', dir: 'h' }, J: { do: 'moveDir', dir: 'j' }, K: { do: 'moveDir', dir: 'k' }, L: { do: 'moveDir', dir: 'l' },
  ' ': { do: 'select' }, a: { do: 'selectAll' },
  '+': { do: 'grow', f: 1.1 }, '-': { do: 'grow', f: 1 / 1.1 }, '=': { do: 'equalize' }, t: { do: 'layout' },
  m: { do: 'minimize' }, f: { do: 'maximize' }, o: { do: 'only' }, x: { do: 'close' }, X: { do: 'closeAll' }, r: { do: 'fitApp' }, n: { do: 'rename' },
  E: { do: 'exportSet' }, O: { do: 'importSet' }, g: { do: 'group' }, G: { do: 'ungroup' }, '<': { do: 'movePage', dir: -1 }, '>': { do: 'movePage', dir: 1 },
  c: { do: 'compare' }, '#': { do: 'grid' }, M: { do: 'exportSlides' },
  q: { do: 'exit' }, Escape: { do: 'exit' }, 'C-[': { do: 'exit' },
};
for (let n = 1; n <= 9; n++) windowKeys[String(n)] = { do: 'focusN', n };

const normalMap = new KeySequence(normal);
const opMaps = { video: new KeySequence(playKeys), compare: new KeySequence(compareKeys), image: new KeySequence(imageKeys), live: new KeySequence(liveKeys) };

/** ウィンドウの種類。操作モードのキーと、複数選択から一緒に操作モードに入れるもの(同じ種類だけ)を決める */
export type WinKind = 'live' | 'doc' | 'csv' | 'pdf' | 'compare' | 'image' | 'video';
export function kindOf(w: Win): WinKind {
  if (w.live) return 'live';
  if (w.members) return 'compare';
  if (w.media === 'markdown' || w.media === 'text') return 'doc';
  if (w.media === 'csv') return 'csv';
  if (w.media === 'pdf') return 'pdf';
  if (w.media === 'image') return 'image';
  return 'video';
}

/** ドキュメントウィンドウ(Markdown・テキスト)か(15.1、21.6) */
export function isDocument(w: Win): boolean {
  return !w.live && !w.members && !w.group && (w.media === 'markdown' || w.media === 'text');
}

/** CSV のドキュメントウィンドウか(15.1、16章) */
export function isCsv(w: Win): boolean {
  return !w.live && !w.members && w.media === 'csv';
}

/** 操作パネルに出すキャンバスの操作(4.4)。再生の操作は、操作モードのウィンドウ(なければ選択中かフォーカス中)に効く */
export const playCommands: CommandDef<NormalAction>[] = [
  { id: { do: 'toggle' }, key: 'k', label: '再生 / 一時停止' },
  { id: { do: 'seek', sec: -5 }, key: 'j', label: '5秒戻る' }, { id: { do: 'seek', sec: 5 }, key: 'l', label: '5秒進む' },
  { id: { do: 'seek', sec: -30 }, key: 'J', label: '30秒戻る' }, { id: { do: 'seek', sec: 30 }, key: 'L', label: '30秒進む' },
  { id: { do: 'step', dir: -1 }, key: ',', label: '1フレーム戻る' }, { id: { do: 'step', dir: 1 }, key: '.', label: '1フレーム進む' },
  { id: { do: 'percent', n: 0 }, key: '0', label: '先頭へ' }, { id: { do: 'percent', n: 5 }, key: '5', label: '中央へ' },
  { id: { do: 'speed', dir: -1 }, key: '[', label: '遅く' }, { id: { do: 'speed', dir: 1 }, key: ']', label: '速く' },
  { id: { do: 'ab' }, key: 'b', label: 'A-B ループ' }, { id: { do: 'mute' }, key: 'm', label: 'ミュート' },
  { id: { do: 'zoom' }, key: 'z', label: '等倍 / フィット' },
  { id: { do: 'zoomBy', f: 1.25 }, key: '+', label: '画像を拡大' }, { id: { do: 'zoomBy', f: 0.8 }, key: '-', label: '画像を縮小' },
  { id: { do: 'compareMode', dir: 1 }, key: 'c', label: '比較の表示を切替' },
];
export const canvasCommands: CommandDef<NormalAction>[] = [
  { id: { do: 'operate' }, key: 'i', label: '操作モード' }, { id: { do: 'escape' }, key: 'Esc', label: '操作モードを抜ける' },
  { id: { do: 'home' }, key: 'Tab', label: 'Home へ戻る' }, { id: { do: 'select' }, key: 'Space', label: '選択を切替' },
  { id: { do: 'maximize' }, key: 'f', label: 'ウィンドウ最大化' }, { id: { do: 'minimize' }, key: 'm', label: 'ウィンドウ最小化' },
  { id: { do: 'windowMode' }, key: 'w', label: 'ウィンドウ操作モード' },
  { id: { do: 'all' }, key: 'K', label: '全ウィンドウ再生 / 停止' },
  { id: { do: 'globalMute' }, key: 'M', label: '全体のミュート' }, { id: { do: 'sync' }, key: '', label: '同期再生' },
  { id: { do: 'autoHideBar' }, key: 's', label: '上部のバーを隠す / 出す' },
  { id: { do: 'copyWindow' }, key: 'y', label: 'ウィンドウ全体を画像としてコピー' },
  { id: { do: 'shot' }, key: 'p', label: 'スクリーンショットモード(画像の保存・コピー)' },
  { id: { do: 'page', dir: -1 }, key: 'H', label: '前のページ' }, { id: { do: 'page', dir: 1 }, key: 'L', label: '次のページ' },
  { id: { do: 'winZoom', dir: 1 }, key: '+', label: 'ウィンドウの中身を拡大' }, { id: { do: 'winZoom', dir: -1 }, key: '-', label: 'ウィンドウの中身を縮小' },
  { id: { do: 'winZoom', dir: 0 }, key: '=', label: 'ウィンドウの中身の大きさを元に戻す' },
  { id: { do: 'slide' }, key: 'S', label: 'スライドモード' },
  { id: { do: 'input' }, key: 'i', label: '入力モード(ライブ)' }, { id: { do: 'sendText' }, key: 'I', label: '文字列を送る(ライブ)' },
  { id: { do: 'record' }, key: 'R', label: '録画の開始 / 停止(ライブ)' }, { id: { do: 'live' }, key: 'G', label: 'ライブへ戻る(巻き戻し中)' },
];
export const windowCommands: CommandDef<WindowAction>[] = [
  { id: { do: 'focusDir', dir: 'h' }, key: 'w h', label: '左のウィンドウへ' }, { id: { do: 'focusDir', dir: 'l' }, key: 'w l', label: '右のウィンドウへ' },
  { id: { do: 'focusDir', dir: 'k' }, key: 'w k', label: '上のウィンドウへ' }, { id: { do: 'focusDir', dir: 'j' }, key: 'w j', label: '下のウィンドウへ' },
  { id: { do: 'moveDir', dir: 'h' }, key: 'w H', label: '左へ移動' }, { id: { do: 'moveDir', dir: 'l' }, key: 'w L', label: '右へ移動' },
  { id: { do: 'moveDir', dir: 'k' }, key: 'w K', label: '上へ移動' }, { id: { do: 'moveDir', dir: 'j' }, key: 'w J', label: '下へ移動' },
  { id: { do: 'select' }, key: 'w Space', label: '選択を切替' }, { id: { do: 'selectAll' }, key: 'w a', label: '全選択 / 解除' },
  { id: { do: 'grow', f: 1.1 }, key: 'w +', label: '拡大' }, { id: { do: 'grow', f: 1 / 1.1 }, key: 'w -', label: '縮小' },
  { id: { do: 'equalize' }, key: 'w =', label: '均等に並べる' }, { id: { do: 'layout' }, key: 'w t', label: 'タイル / 自由配置' },
  { id: { do: 'minimize' }, key: 'w m', label: '最小化' }, { id: { do: 'maximize' }, key: 'w f', label: '最大化 / 元に戻す' },
  { id: { do: 'only' }, key: 'w o', label: 'ほかを閉じる' }, { id: { do: 'close' }, key: 'w x', label: 'ウィンドウを閉じる' },
  { id: { do: 'closeAll' }, key: 'w X', label: '全部閉じる' }, { id: { do: 'fitApp' }, key: 'w r', label: 'アプリの大きさを合わせる(ライブ)' },
  { id: { do: 'rename' }, key: 'w n', label: '名前を変える' },
  { id: { do: 'exportSet' }, key: 'w E', label: 'ウィンドウのセットを書き出す' }, { id: { do: 'importSet' }, key: 'w O', label: 'ウィンドウのセットを読み込む' },
  { id: { do: 'group' }, key: 'w g', label: 'グループを作る' }, { id: { do: 'ungroup' }, key: 'w G', label: 'グループを解く' },
  { id: { do: 'movePage', dir: -1 }, key: 'w <', label: 'ページを前へ' }, { id: { do: 'movePage', dir: 1 }, key: 'w >', label: 'ページを後ろへ' },
  { id: { do: 'compare' }, key: 'w c', label: '選択中のウィンドウを比較' }, { id: { do: 'grid' }, key: 'w #', label: 'タイルの列と行の数' },
  { id: { do: 'exportSlides' }, key: 'w M', label: 'スライド用 Markdown に書き出す' },
];

/** 操作パネルの上に出す、画面にボタンがない操作 */
export const quickWindowCommands: CommandDef<WindowAction>[] = [
  { id: { do: 'grow', f: 1.1 }, key: 'w +', label: '拡大' }, { id: { do: 'grow', f: 1 / 1.1 }, key: 'w -', label: '縮小' },
  { id: { do: 'equalize' }, key: 'w =', label: '均等に並べる' }, { id: { do: 'selectAll' }, key: 'w a', label: '全選択 / 解除' },
  { id: { do: 'only' }, key: 'w o', label: 'ほかを閉じる' }, { id: { do: 'closeAll' }, key: 'w X', label: '全部閉じる' },
];
export const quickPlayCommands: CommandDef<NormalAction>[] = [
  { id: { do: 'ab' }, key: 'b', label: 'A-B ループ' }, { id: { do: 'all' }, key: 'K', label: '全ウィンドウ再生 / 停止' },
];

/** which-key 風の候補表示とキー一覧に出す行(キー、説明) */
export const windowHelp: [string, string][] = [
  ['1–9', ja.wFocusN], ['h/j/k/l', ja.wFocusDir], ['H/J/K/L', ja.wMoveDir], ['Space', ja.wSelect], ['a', ja.wSelectAll],
  ['+ / -', `${ja.wGrow} / ${ja.wShrink}`], ['=', ja.wEqualize], ['t', ja.wLayout], ['m', ja.minimize], ['f', ja.wMaximize],
  ['g', ja.wGroup], ['G', ja.wUngroup], ['< / >', ja.wMovePage], ['c', ja.wCompare], ['#', ja.wGrid],
  ['n', ja.wRename], ['E', ja.wExportSet], ['M', ja.wExportSlides], ['O', ja.wImportSet], ['o', ja.wOnly], ['x', ja.wClose], ['X', ja.wCloseAll], ['r', ja.wFitApp],
  ['q', ja.windowModeExit],
];

/** スクリーンショットモード(20.3)のキー */
export const shotKeys: Record<string, 'toggle' | ShotScope | 'take' | 'exit'> = {
  t: 'toggle', a: 'canvas', w: 'whole', v: 'visible', r: 'part', Enter: 'take', ' ': 'take', q: 'exit', Escape: 'exit', 'C-[': 'exit',
};
/** スクリーンショットモードで覚えておく、保存かコピーかと撮る範囲 */
const SHOT_KEY = 'dew.shot';
function loadShot(): { scope: ShotScope; save: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(SHOT_KEY) ?? 'null') as { scope?: unknown; save?: unknown } | null;
    const scope = (['canvas', 'whole', 'visible', 'part'] as const).find((x) => x === v?.scope);
    // キャンバス全体は選んだらすぐ撮るので、次に入ったときはウィンドウ全体から
    return { scope: scope && scope !== 'canvas' ? scope : 'whole', save: v?.save !== false };
  } catch {
    return { scope: 'whole', save: true };
  }
}
/** CSV で選んでいる範囲(位置は並べ替え・フィルター後、列は元の列番号) */
type PartRange = { win: number; a: { pos: number; col: number }; b: { pos: number; col: number } };

type Props = {
  active: boolean;
  /** 画面に出ているか。隠れている間は音を出さない */
  visible: boolean;
  windows: Win[];
  focused: number | null;
  onFocus: (id: number | null) => void;
  onClose: (ids: number[]) => void;
  onReorder: (ids: number[]) => void;
  onHome: () => void;
  onHistory: () => void;
  onHelp: () => void;
  onError: (m: string) => void;
  /** 上部バーの右に並べる共通のボタンの操作 */
  toolbar: ToolbarActions;
  /** Snackbar で伝えるメッセージ */
  onMessage: (m: string) => void;
  hints: boolean;
  onHideHints: () => void;
  tabbar: 'top' | 'side';
  /** 上部のバーを普段は隠す(18.4) */
  autoHideBar: boolean;
  onToggleAutoHideBar: () => void;
  /** 同期再生中は全ウィンドウの音を出す */
  syncAudio: boolean;
  /** 全体のミュート(各ウィンドウの音量・ミュートとは別に、全部の音を止める) */
  globalMuted: boolean;
  /** キャンバスに入った直後(約5秒)。音声のある動画があれば、ミュートボタンに「ミュートを解除」と出す */
  muteLabel: boolean;
  onToggleGlobalMute: () => void;
  /** 操作パネルから操作を実行するための入口 */
  runRef: Ref<CanvasRun>;
  /** ドキュメントウィンドウが使う: ファイルの監視、閲覧範囲の起点、外部の画像を読み込むか */
  events: Events;
  root: string;
  externalImages: boolean;
  /** このウィンドウを操作モードにする(開いた直後。seq を変えると同じウィンドウでも入り直す) */
  opRequest: { id: number; seq: number } | null;
  /** ドキュメントのリンクから開く */
  onOpenFiles: (files: { path: string; media: MediaKind }[]) => void;
  onOpenDir: (dir: string) => void;
  /** ドキュメントウィンドウの中で別の文書へ移った */
  onPathChange: (id: number, path: string) => void;
  /** ドキュメントウィンドウの中でリンクから移った(index はウィンドウ内で何番目の文書か) */
  onVisit: (id: number, index: number) => void;
  /** 名前を付けた(空なら元の名前に戻す。20.1) */
  onRename: (id: number, title: string) => void;
  /** 比較ウィンドウの表示を変えた */
  onCompareMode: (id: number, mode: CompareMode) => void;
  /** 画像を保存する(保存先を選ぶ画面を出す。note は添える知らせ。20.4) */
  onSave: (blob: Blob, name: string, note?: string) => void;
  /** ウィンドウのセットの書き出し・読み込み(20.2) */
  onExportSet: () => void;
  onImportSet: () => void;
  /** 配置が変わった(自動の復元のために覚え直す) */
  onLayoutChange: () => void;
  /** グループを作る(タスクバーでは members の最後のウィンドウの次に置く)。作ったグループの ID を返す(21.3) */
  onGroup: (members: number[]) => number;
  onUngroup: (id: number) => void;
  /** ウィンドウの表示倍率(21.2) */
  onZoom: (id: number, zoom: number) => void;
  /** グループのタイルの列と行の数を変えた(21.8) */
  onGroupGrid: (id: number, grid: Grid | undefined) => void;
  /** 選んだウィンドウのファイルを比較ウィンドウで開く(21.9) */
  onCompare: (files: { path: string; media: MediaKind }[]) => void;
  /** スライド用 Markdown に書き出す(21.7) */
  onExportSlides: () => void;
  /** スライド用 Markdown をキャンバスに広げる(21.7) */
  onExpandSlides: (path: string) => void;
  /** スライド用 Markdown をスライドとして出すかを変えた(21.5) */
  onDeck: (id: number, deck: boolean) => void;
  /** Markdown・HTML をソースで出すかを変えた(21.6) */
  onSource: (id: number, source: boolean) => void;
  /** 同期再生と配置(操作パネルの設定のチェックボックスに出す。21.1) */
  onView: (v: { synced: boolean; free: boolean }) => void;
};

export function Canvas(p: Props) {
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 700 });
  const [mode, setMode] = useState<'tile' | 'free'>('tile');
  const [free, setFree] = useState(new Map<number, Rect>());
  const [maximized, setMaximized] = useState<number | null>(null);
  /** タイルの列と行の数(21.8。キャンバス全体。グループはグループごとに持つ) */
  const [grid, setGrid] = useState<Grid | undefined>(undefined);
  // 幅の狭い画面では、ウィンドウを1つずつ全画面で出し、タブで切り替える(18.2)
  const compact = useCompact();
  const tabbar = compact ? 'top' : p.tabbar;
  const [minimized, setMinimized] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [windowMode, setWindowMode] = useState(false);
  /** 全ウィンドウの同期再生(s)。フォーカス中のウィンドウが基準 */
  const [synced, setSynced] = useState(false);
  /** 左端の縦のタブバーを出しているか */
  const [sideOpen, setSideOpen] = useState(false);
  /** 上部のバーを隠す設定のとき、上端にマウスを寄せて出しているか。幅の狭い画面ではマウスがないので隠さない */
  const [barOpen, setBarOpen] = useState(false);
  const hideBar = p.autoHideBar && !compact;
  // 出ている間は、バーと上端の外でマウスが動いたら隠す(止まったマウスの上にバーが出ると、離れたことが届かないため)
  useEffect(() => {
    if (!hideBar || !barOpen) return;
    const onMove = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.canvas-bar, .top-edge')) setBarOpen(false);
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [hideBar, barOpen]);
  /** タイル配置でドラッグ中のウィンドウと、落とす先の番号 */
  const [reorder, setReorder] = useState<{ id: number; target: number | null } | null>(null);
  const apis = useRef(new Map<number, PlayerApi | null>());
  /** ドキュメントウィンドウの操作の入口(操作パネルから使う) */
  const docRuns = useRef(new Map<number, (a: DocAction) => void>());
  const csvRuns = useRef(new Map<number, (a: CsvAction) => void>());
  /** ファイルの中のページ(スライド用 Markdown・PDF。21.4) */
  const pagers = useRef(new Map<number, Pager>());
  /** ページのあるウィンドウ(ヒントの帯の出し分けに使う) */
  const [paged, setPaged] = useState<Set<number>>(new Set());
  const onPager = (id: number, x: Pager | null) => {
    if (x) pagers.current.set(id, x);
    else pagers.current.delete(id);
    setPaged((s) => (s.has(id) === !!x ? s : x ? new Set(s).add(id) : new Set([...s].filter((v) => v !== id))));
  };
  /** CSV の表全体・範囲を画像にする入口 */
  const csvShots = useRef(new Map<number, CsvShot>());

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => el.clientWidth > 0 && setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** タスクバーの並び(ウィンドウとグループ。21.3)と、ウィンドウだけのもの */
  const items = p.windows;
  const ws = items.filter((w) => !w.group);
  const fileName = fileNames(ws);
  const groups = items.filter((w) => w.group);
  const grouped = new Set(groups.flatMap((g) => g.group!));
  /** ページ(21.2): グループに入っていないウィンドウとグループ。並びはタスクバーのとおり */
  const pages = items.filter((w) => (w.group ? w.group.length > 0 : !grouped.has(w.id)));
  /** 出しているグループ(そのウィンドウだけを並べる) */
  const [stage, setStage] = useState<number | null>(null);
  const stageGroup = stage === null ? undefined : groups.find((g) => g.id === stage);
  const stageMembers = stageGroup ? stageGroup.group!.map((id) => ws.find((w) => w.id === id)).filter((w): w is Win => !!w) : null;
  /**
   * 最大画面モード(21.2): ウィンドウを最大化しているか、グループを出している。タスクバーにはページ(ウィンドウ・グループ)を並べ、
   * h / l でページを送る。でなければタイルモード(タスクバーにはウィンドウを並べ、hjkl でウィンドウを選ぶ)。幅の狭い画面は使わない
   */
  const fullView = !compact && (stageGroup !== undefined || (maximized !== null && ws.some((w) => w.id === maximized)));
  /** セットを読み込んで出したグループ(読み込んだウィンドウが増えても、グループの表示を解かない) */
  const [keepStage, setKeepStage] = useState(false);
  /**
   * 操作モード(5.1)のウィンドウ。空ならノーマルモード。先頭はフォーカス中のウィンドウで、選択中の同じ種類の
   * ウィンドウがあれば続けて並ぶ(まとめて操作する。ADR 0030)
   */
  const [opIds, setOpIds] = useState<number[]>([]);
  /** ライブの入力モード(操作モードのライブウィンドウに、キーとマウスを送る。L6、5.5) */
  const [liveInput, setLiveInput] = useState(false);
  /** 操作モードのキーを受け取るウィンドウ(ドキュメントと CSV) */
  const opWins = useRef(new Map<number, OpWindow>());
  /** I の送信用の入力欄 */
  const [textBox, setTextBox] = useState<string | null>(null);
  /** 戻すのを待っている自由配置の位置(割合) */
  const pendingRects = useRef<Map<number, Rect> | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);
  useEffect(() => {
    const rects = pendingRects.current;
    if (!rects || !area.current?.clientWidth) return;
    pendingRects.current = null;
    setFree(new Map([...rects].map(([id, r]) => [id, { x: r.x * size.w, y: r.y * size.h, w: r.w * size.w, h: r.h * size.h }])));
  }, [size, layoutTick]);
  /**
   * 名前を変えているウィンドウと、入力中の名前(20.1)。タイトルバーの入力欄は、確定・取り消しのあとに外れたときにも
   * 終わりを知らせてくるので、終えたことはすぐに分かるよう ref にも持つ
   */
  const [renaming, setRenamingState] = useState<{ id: number; value: string } | null>(null);
  const renamingRef = useRef<{ id: number; value: string } | null>(null);
  const setRenaming = (r: { id: number; value: string } | null) => {
    renamingRef.current = r;
    setRenamingState(r);
  };
  /** スクリーンショットモード(20.3)。scope は撮る範囲、save は保存(でなければコピー) */
  const [shot, setShot] = useState<{ scope: ShotScope; save: boolean } | null>(null);
  /**
   * キーで選んでいる上部のバーの項目。入ったときはバーを選んでいて(h/l で選んで Enter)、撮る範囲を決めると null になり、
   * 撮るもの(ウィンドウ・CSV の範囲)を hjkl で選ぶ。Esc でバーに戻る
   */
  const [barAt, setBarAt] = useState<BarItem | null>(null);
  /** マウスを載せているウィンドウ(ウィンドウ全体・表示範囲のとき、撮る対象として示す) */
  const [hover, setHover] = useState<number | null>(null);
  /** CSV で選んでいる範囲と、マウスで選んでいる途中か */
  const [part, setPart] = useState<PartRange | null>(null);
  const [dragging, setDragging] = useState(false);
  /** 撮る対象の枠(画面の座標)。描いたあとに測る。スクロールや大きさの変更でも測り直す */
  const [shotRect, setShotRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [, setShotTick] = useState(0);
  useEffect(() => {
    if (!shot) return;
    const tick = () => setShotTick((t) => t + 1);
    window.addEventListener('scroll', tick, true);
    window.addEventListener('resize', tick);
    return () => {
      window.removeEventListener('scroll', tick, true);
      window.removeEventListener('resize', tick);
    };
  }, [shot]);
  const focusedWin = ws.find((w) => w.id === p.focused);
  const focusedLive = focusedWin?.live && !focusedWin.live.ended ? focusedWin : undefined;
  const lead = opIds.length ? ws.find((w) => w.id === opIds[0]) : undefined;
  const leadKind = lead ? kindOf(lead) : null;
  /** リンクヒント(ドキュメント。操作モードの全ウィンドウのリンクにまとめて文字を割り当てる。17.4) */
  const [docHints, setDocHints] = useState<{ mode: HintMode; typed: string; owner: Map<string, number> } | null>(null);
  /** 下部のバーを隠しているウィンドウ(幅の狭い画面のタイトルバーで切り替える。18.2) */
  const [barsHidden, setBarsHidden] = useState<Set<number>>(new Set());
  const toggleBars = (id: number) =>
    setBarsHidden((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  /** スライド用 Markdown のウィンドウ(ヒントの帯の出し分けに使う) */
  const [slideDocs, setSlideDocs] = useState<Set<number>>(new Set());
  const onSlides = useCallback(
    (id: number, on: boolean) =>
      setSlideDocs((s) => {
        if (s.has(id) === on) return s;
        const n = new Set(s);
        if (on) n.add(id);
        else n.delete(id);
        return n;
      }),
    [],
  );
  /** 巻き戻し中のライブウィンドウ(ヒントの帯の出し分けに使う) */
  const [rewinding, setRewinding] = useState<Set<number>>(new Set());
  const onRewind = useCallback(
    (id: number, on: boolean) =>
      setRewinding((s) => {
        if (s.has(id) === on) return s;
        const n = new Set(s);
        if (on) n.add(id);
        else n.delete(id);
        return n;
      }),
    [],
  );
  /** ヒントの帯: ノーマルモードは共通のキー、操作モードはフォーカス中のウィンドウの種類と状態で効くキー(4.4) */
  const canvasHints = (): [string, string][] => {
    const H = ja.canvasHints;
    if (shot) return barAt !== null ? H.shotBar : shot.scope === 'part' ? H.shotPart : H.shot;
    if (!lead) {
      // 状態で変わるキーは、今押したら何が起きるかを出す
      const focusedWin = ws.find((w) => w.id === p.focused);
      const now: Record<string, string> = {
        ...(hideBar && { s: ja.hintBarShow }),
        ...(p.globalMuted && { M: ja.hintUnmute }),
        ...(fullView && { f: ja.hintRestore, 'h/j/k/l': ja.hintFullMove }),
        ...(fullView && minimized.has(pages[currentPage()]?.id ?? -1) && { m: ja.hintUnminimize }),
        ...(focusedWin?.live?.recording && { R: ja.hintRecordStop }),
      };
      return H.normal.map(([k, l]) => [k, now[k] ?? l]);
    }
    if (docHints) return H.docHinting;
    if (liveInput) return H.input;
    let own: [string, string][];
    switch (kindOf(lead)) {
      case 'doc':
        own = lead.slide !== undefined ? H.slideSection : paged.has(lead.id) ? H.slideDoc : H.doc;
        // ソースに切り替えられるのは Markdown・HTML だけ(21.6)
        if (!hasSource(lead.path)) own = own.filter(([k]) => k !== 'c');
        // JS を動かせるのは HTML だけ
        if (!isHtmlPath(lead.path)) own = own.filter(([k]) => k !== 'J');
        // スライドの表示と展開は、スライド用 Markdown だけ(21.5)
        if (!slideDocs.has(lead.id)) own = own.filter(([k]) => k !== 's/E');
        break;
      case 'csv': own = H.csv; break;
      case 'pdf': own = H.pdf; break;
      case 'compare': own = lead.members!.some((m) => m.media === 'video') ? H.compareVideo : H.compare; break;
      case 'image': own = H.image; break;
      case 'video': own = H.video; break;
      case 'live':
        own = lead.live!.exact ? H.exact : rewinding.has(lead.id) ? H.rewind : H.live;
        if (lead.live!.recording) own = own.map(([k, l]) => [k, k === 'R' ? ja.hintRecordStop : l]);
        break;
    }
    return own;
  };
  // 操作モードのウィンドウが閉じたら外す。フォーカスが操作モードの外へ移ったら抜ける。ライブが終わったら入力モードを抜ける
  const opAlive = opIds.filter((id) => ws.some((w) => w.id === id));
  if (opAlive.length !== opIds.length || (opIds.length > 0 && opIds[0] !== p.focused)) {
    setOpIds(opAlive.length && opAlive[0] === p.focused ? opAlive : []);
    setLiveInput(false);
  }
  if (liveInput && !(lead?.live && !lead.live.ended)) setLiveInput(false);
  if (docHints && leadKind !== 'doc') setDocHints(null);
  // 開いた直後は操作モードで始める(15.3、ADR 0030)。フォーカスが移ったのを見てから入る
  const [handledRequest, setHandledRequest] = useState<number | null>(null);
  if (p.opRequest && p.opRequest.seq !== handledRequest && p.focused === p.opRequest.id) {
    setHandledRequest(p.opRequest.seq);
    setOpIds([p.opRequest.id]);
    setLiveInput(false);
  }
  /** 音声のある動画のウィンドウ(全体のミュートボタンに「ミュートを解除」と出すかに使う) */
  const [withAudio, setWithAudio] = useState<Set<number>>(new Set());
  // ライブ描画の音。動いているライブウィンドウがある間だけ受け取る。どのウィンドウにも結びつかない音(セッション音声)は
  // 常に鳴らし、アプリの音はそのウィンドウで鳴らす(7.6、ADR 0013)
  const liveRunning = ws.some((w) => w.live && !w.live.ended);
  const [audioMix] = useState(() => new LiveAudioMix());
  useLiveSound(audioMix, liveRunning ? '/ws/live-audio' : null, p.visible && !p.globalMuted ? 1 : 0);
  const hasAudio = ws.some((w) => withAudio.has(w.id)) || liveRunning;
  // ウィンドウの読み込み処理をやり直させないよう、変わらない関数にしてウィンドウの ID と一緒に呼んでもらう
  const onHasAudio = useCallback(
    (id: number, has: boolean) =>
      setWithAudio((s) => {
        if (s.has(id) === has) return s;
        const n = new Set(s);
        if (has) n.add(id);
        else n.delete(id);
        return n;
      }),
    [],
  );
  // 閉じたウィンドウの状態を捨てる
  const ids = ws.map((w) => w.id).join(',');
  const [lastIds, setLastIds] = useState(ids);
  if (ids !== lastIds) {
    setLastIds(ids);
    const alive = (s: Set<number>) => new Set([...s].filter((id) => ws.some((w) => w.id === id)));
    setSelected(alive);
    // 最小化にはグループも入る
    setMinimized((s) => new Set([...s].filter((id) => items.some((w) => w.id === id))));
    if (maximized !== null && !ws.some((w) => w.id === maximized)) setMaximized(null);
    if (stage !== null && !stageGroup) setStage(null);
    // グループを出している間に開いたウィンドウは、グループの表示を解いて出す(新しく開いたものが隠れないように)
    const before = new Set(lastIds.split(','));
    if (keepStage) setKeepStage(false);
    else if (stage !== null && ws.some((w) => !before.has(String(w.id)))) setStage(null);
  }
  // 最大化している間に、隠れているウィンドウへフォーカスが移ったら(Home から開いたときなど)、そのウィンドウを最大化して出す。
  // でないと、操作モードの枠も見えないまま、隠れたウィンドウへキーが行く
  if (fullView && stageGroup === undefined && p.focused !== null && p.focused !== maximized && ws.some((w) => w.id === p.focused)) setMaximized(p.focused);

  // グループを出している間は、そのウィンドウだけをキャンバス全体にタイルで並べる(最小化していても出す)。
  // 最大化しているウィンドウは、最小化していても出す(H / L で出しても最小化は解かない。21.2)
  const shown = stageMembers ?? ws.filter((w) => !minimized.has(w.id) || w.id === maximized);
  const tiles = tile(shown.length, size.w, size.h, stageGroup ? stageGroup.grid : grid);
  const full: Rect = { x: 0, y: 0, w: size.w, h: size.h };
  const rectOf = new Map<number, Rect>();
  shown.forEach((w, i) => {
    if (stageMembers) rectOf.set(w.id, tiles[i]!);
    else if (shown.length === 1 || maximized === w.id) rectOf.set(w.id, full);
    else if (mode === 'free') rectOf.set(w.id, free.get(w.id) ?? cascade(i, size.w, size.h));
    else rectOf.set(w.id, tiles[i]!);
  });
  const shownRects = shown.map((w) => rectOf.get(w.id)!);
  const shownIndex = shown.findIndex((w) => w.id === p.focused);

  const focusedApi = () => (p.focused === null ? null : (apis.current.get(p.focused) ?? null));

  /** 再生のキーの対象: 操作モードのウィンドウ、なければ選択中、それもなければフォーカス中 */
  const targets = (): PlayerApi[] => {
    const idsToUse = opIds.length ? opIds : selected.size ? [...selected] : p.focused !== null ? [p.focused] : [];
    return idsToUse.map((id) => apis.current.get(id)).filter((x): x is PlayerApi => !!x);
  };

  /** 操作モードに入る。選択中のウィンドウなら、選択中の同じ種類のウィンドウもまとめて */
  const enterOp = (id = p.focused) => {
    const w = ws.find((x) => x.id === id);
    if (!w) return;
    const group = selected.has(w.id) ? ws.filter((x) => x.id !== w.id && selected.has(x.id) && !minimized.has(x.id) && kindOf(x) === kindOf(w)).map((x) => x.id) : [];
    if (id !== p.focused) p.onFocus(w.id);
    setOpIds([w.id, ...group]);
    setLiveInput(false);
  };
  const exitOp = () => {
    setOpIds([]);
    setLiveInput(false);
    clearHints();
  };
  /**
   * 本体を押した: そのウィンドウで操作モードに入る。すでに操作モードのウィンドウなら、まとめて操作しているものはそのままで、
   * 押したウィンドウを先頭(フォーカス)にする(先頭のウィンドウの小さな画面などを押しても、まとまりを崩さない)
   */
  const activate = (id: number) => {
    if (opIds.includes(id)) {
      if (opIds[0] === id) return;
      p.onFocus(id);
      return setOpIds([id, ...opIds.filter((x) => x !== id)]);
    }
    p.onFocus(id);
    setOpIds([id]);
    setLiveInput(false);
  };
  /** タイトルバーなどを押した: フォーカスだけ移す(ほかのウィンドウの操作モードは抜ける) */
  const focusOnly = (id: number) => {
    if (!opIds.includes(id)) exitOp();
    p.onFocus(id);
  };

  /** リンクヒントを出す。ids のドキュメントウィンドウのリンクにまとめて文字を割り当てる(17.4) */
  const startHints = (mode: HintMode, ids: number[]) => {
    const counts = ids.map((id) => [id, opWins.current.get(id)?.hints?.targets() ?? 0] as const);
    const total = counts.reduce((a, [, n]) => a + n, 0);
    if (!total) return;
    const labels = hintLabels(total);
    const owner = new Map<string, number>();
    let i = 0;
    for (const [id, n] of counts) {
      const mine = labels.slice(i, i + n);
      i += n;
      for (const l of mine) owner.set(l, id);
      opWins.current.get(id)?.hints?.show(mode, mine);
    }
    setDocHints({ mode, typed: '', owner });
  };
  function clearHints() {
    for (const id of new Set(docHints?.owner.values() ?? [])) opWins.current.get(id)?.hints?.clear();
    setDocHints(null);
  }
  /** ヒントを出している間のキー。ほかのキーは受け付けない */
  const typeHint = (key: string) => {
    if (!docHints) return;
    if (key === 'Backspace' || isLeaveKey(key)) return clearHints();
    if (!HINT_CHARS.includes(key)) return;
    const typed = docHints.typed + key;
    const left = [...docHints.owner.keys()].filter((l) => l.startsWith(typed));
    if (!left.length) return;
    const ids = new Set(docHints.owner.values());
    if (left.length === 1 && left[0] === typed) {
      const owner = docHints.owner.get(typed)!;
      for (const id of ids) if (id !== owner) opWins.current.get(id)?.hints?.clear();
      opWins.current.get(owner)?.hints?.pick(typed);
      return setDocHints(null);
    }
    for (const id of ids) opWins.current.get(id)?.hints?.type(typed);
    setDocHints({ ...docHints, typed });
  };
  /** 先頭のウィンドウで決めた操作を、一緒に操作モードに入っているほかのウィンドウにも渡す */
  const share = (from: number, m: unknown) => {
    if (!opIds.includes(from) || opIds.length < 2) return;
    let failed = 0;
    for (const id of opIds) if (id !== from && opWins.current.get(id)?.share?.(m) === false) failed++;
    if (failed) p.onMessage(ja.skippedWindows(failed));
  };

  const focus = (id: number) => {
    setMinimized((s) => {
      if (!s.has(id)) return s;
      const n = new Set(s);
      n.delete(id);
      return n;
    });
    p.onFocus(id);
  };

  const minimize = (id: number) => {
    // 最大画面モードでは、今のページ(そのウィンドウか、それを出しているグループ)を最小化して次のページへ
    if (fullView) {
      const page = pages[currentPage()];
      if (page && (page.id === id || stageMembers?.some((w) => w.id === id))) return minimizePage(page);
    }
    setMinimized((s) => new Set(s).add(id));
    if (maximized === id) setMaximized(null);
    // フォーカスは表示中の別のウィンドウへ
    if (p.focused === id) p.onFocus(shown.filter((w) => w.id !== id).at(-1)?.id ?? null);
  };
  const unminimize = (id: number) =>
    setMinimized((s) => {
      if (!s.has(id)) return s;
      const n = new Set(s);
      n.delete(id);
      return n;
    });

  /** 最大画面モードを抜けてタイルモードへ。フォーカスは、見えていればそのまま、隠れるなら表示中の最後のウィンドウへ */
  const leaveFull = (focusTo = p.focused) => {
    setStage(null);
    setMaximized(null);
    const visible = (id: number | null) => id !== null && ws.some((w) => w.id === id) && !minimized.has(id);
    p.onFocus(visible(focusTo) ? focusTo : (ws.filter((w) => !minimized.has(w.id)).at(-1)?.id ?? null));
  };

  const toggleMaximize = (id: number) => {
    // 最大画面モード(グループを出しているときも)は、それを解いて元の表示へ
    if (stageGroup || maximized === id) return leaveFull(id);
    unminimize(id);
    setMaximized(id);
    p.onFocus(id);
  };

  // ---- ページ送り(21.2) ----
  /** 今のページ: 出しているグループ、なければ最大化中のウィンドウ、なければフォーカス中のウィンドウ(グループに入っていれば、それを含む最初のグループ) */
  const currentPage = () => {
    if (stageGroup) return pages.indexOf(stageGroup);
    const id = maximized ?? p.focused;
    if (id === null) return -1;
    const i = pages.findIndex((x) => x.id === id);
    return i >= 0 ? i : pages.findIndex((x) => x.group?.includes(id));
  };
  /** ページを出す(最大画面モードへ)。最小化しているページも、最小化を解かずに出す */
  const showPage = (item: Win) => {
    if (item.group) {
      setMaximized(null);
      setStage(item.id);
      const first = item.group.find((id) => ws.some((w) => w.id === id));
      if (first !== undefined) p.onFocus(first);
      return;
    }
    setStage(null);
    setMaximized(item.id);
    p.onFocus(item.id);
  };
  /** 前 / 次のページへ。端では回り込む。skipMin なら最小化しているページを飛ばす(最大画面モードの h / l) */
  const turnPage = (dir: 1 | -1, skipMin = false) => {
    if (!pages.length) return p.onMessage(ja.noPages);
    const cur = currentPage();
    const n = pages.length;
    for (let step = 1; step <= n; step++) {
      const i = cur < 0 ? (dir > 0 ? step - 1 : n - step) : (((cur + dir * step) % n) + n) % n;
      const page = pages[i]!;
      if (skipMin && minimized.has(page.id)) continue;
      if (i === cur) break;
      return showPage(page);
    }
    p.onMessage(skipMin ? ja.noOtherPage : ja.noPages);
  };
  /** ページを最小化して、次の最小化していないページへ(なければタイルモードへ) */
  const minimizePage = (page: Win) => {
    setMinimized((s) => new Set(s).add(page.id));
    const i = pages.indexOf(page);
    for (let step = 1; step < pages.length; step++) {
      const next = pages[(i + step) % pages.length]!;
      if (!minimized.has(next.id)) return showPage(next);
    }
    setStage(null);
    setMaximized(null);
    const ids = new Set(page.group ?? [page.id]);
    p.onFocus(ws.filter((w) => !minimized.has(w.id) && !ids.has(w.id)).at(-1)?.id ?? null);
  };
  /** 最大画面モードの m: 今のページが最小化していれば戻し(H / L で出したもの)、でなければ最小化して次へ */
  const toggleMinPage = (page: Win) => {
    if (!minimized.has(page.id)) return minimizePage(page);
    unminimize(page.id);
    p.onMessage(ja.pageRestored);
  };
  /** 番号へ(数字 + G。21.2): 最大画面モードではその番号のページを出し、タイルモードではその番号のウィンドウを選ぶ(最小化していれば戻す) */
  const jumpTo = (n: number) => {
    if (fullView) {
      const page = pages[n - 1];
      return page ? showPage(page) : p.onMessage(ja.noSuchNumber(n));
    }
    const w = ws[n - 1];
    return w ? focus(w.id) : p.onMessage(ja.noSuchNumber(n));
  };
  /** ノーマルモードで打ちかけの番号(数字 + G) */
  const typedCount = useRef('');
  // ---- スライドモード(21.4) ----
  /** スライドモード中なら、入る前の表示(抜けたときに戻す) */
  const [slide, setSlide] = useState<{ stage: number | null; maximized: number | null; focused: number | null } | null>(null);
  /** ブラウザの全画面にできたか(全画面を抜けたら、スライドモードも抜ける) */
  const slideFs = useRef(false);
  /** スライドモードで打ちかけの番号(数字 + G でその枚目へ)と、g を1回押したところか(gg で最初へ) */
  const slideTyped = useRef({ count: '', g: false });
  const startSlide = () => {
    if (!pages.length) return p.onMessage(ja.noPages);
    exitOp();
    setWindowMode(false);
    setSlide({ stage, maximized, focused: p.focused });
    slideTyped.current = { count: '', g: false };
    const cur = currentPage();
    const item = pages[cur < 0 ? 0 : cur]!;
    showPage(item);
    slideFs.current = false;
    document.documentElement
      .requestFullscreen?.()
      .then(() => {
        slideFs.current = true;
      })
      .catch(() => {
        // 全画面にできなくても、スライドモードは続ける
      });
  };
  const endSlide = () => {
    if (!slide) return;
    setSlide(null);
    setStage(slide.stage);
    setMaximized(slide.maximized);
    if (slide.focused !== null && ws.some((w) => w.id === slide.focused)) p.onFocus(slide.focused);
    slideFs.current = false;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  };
  // 全画面を抜けたら(ブラウザの Esc など)、スライドモードも抜ける
  const onFullscreen = useStable(() => {
    if (!document.fullscreenElement && slideFs.current) endSlide();
  });
  const sliding = slide !== null;
  useEffect(() => {
    if (!sliding) return;
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, [sliding, onFullscreen]);
  /** 次 / 前へ: ファイルの中のページ(スライド用 Markdown・PDF)を先に送り、端ではページを移る。端のページでは止まる */
  const slideStep = (dir: 1 | -1) => {
    const cur = pages[currentPage()];
    const inner = cur && !cur.group ? pagers.current.get(cur.id) : undefined;
    if (inner) {
      const n = inner.page() + dir;
      if (n >= 0 && n < inner.count()) return inner.go(n);
    }
    const i = currentPage();
    const next = pages[i + dir];
    if (!next) return p.onMessage(dir > 0 ? ja.lastPage : ja.firstPage);
    showPage(next);
    const pager = next.group ? undefined : pagers.current.get(next.id);
    if (pager) pager.go(dir > 0 ? 0 : pager.count() - 1);
  };
  /** スライドの1枚ずつの並び: ページ(ウィンドウ・グループ)を、ファイルの中のページ(スライド用 Markdown・PDF)に開いたもの */
  const slideList = () =>
    pages.flatMap((page): { page: Win; inner: number | null }[] => {
      const pager = page.group ? undefined : pagers.current.get(page.id);
      if (!pager) return [{ page, inner: null }];
      return Array.from({ length: Math.max(1, pager.count()) }, (_, inner) => ({ page, inner }));
    });
  /** n 枚目(0 から)へ。範囲の外なら端へ */
  const slideJump = (n: number) => {
    const list = slideList();
    const i = Math.max(0, Math.min(list.length - 1, n));
    const to = list[i];
    if (!to) return;
    showPage(to.page);
    if (to.inner !== null) pagers.current.get(to.page.id)?.go(to.inner);
    p.onMessage(ja.slideAt(i + 1, list.length));
  };
  const slideKey = (key: string) => {
    // 数字 + G でその枚目へ、gg・Home で最初へ、G・End で最後へ(数字 + gg でもその枚目へ)
    const typed = slideTyped.current;
    if (/^[0-9]$/.test(key) && !typed.g) {
      typed.count += key;
      return;
    }
    slideTyped.current = { count: '', g: false };
    const count = typed.count ? Number(typed.count) : null;
    if (key === 'g') {
      if (!typed.g) {
        slideTyped.current = { count: typed.count, g: true };
        return;
      }
      return slideJump(count === null ? 0 : count - 1);
    }
    if (key === 'G') return slideJump(count === null ? Infinity : count - 1);
    if (key === 'Home') return slideJump(0);
    if (key === 'End') return slideJump(Infinity);
    if (isLeaveKey(key)) return endSlide();
    if (['L', 'l', 'ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter'].includes(key)) return slideStep(1);
    if (['H', 'h', 'ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(key)) return slideStep(-1);
    if (key === '+' || key === '-' || key === '=') return zoomWindow(key === '+' ? 1 : key === '-' ? -1 : 0);
    // k: 出している動画を再生 / 停止
    if (key === 'k') {
      const cur = pages[currentPage()];
      for (const id of cur?.group ?? (cur ? [cur.id] : [])) apis.current.get(id)?.toggle();
    }
  };
  /** グループの名前(付けていなければウィンドウの名前をつないだもの) */
  const groupName = (g: Win) => g.title || g.group!.map((id) => ws.find((w) => w.id === id)).filter((w): w is Win => !!w).map((w) => w.title || defaultName(w, fileName)).join(' + ');
  /** グループの名前を変えている間の入力 */
  const [groupRename, setGroupRename] = useState<{ id: number; value: string } | null>(null);
  /**
   * ウィンドウの表示倍率(21.2)。ウィンドウごとの拡大・縮小を使う: 文書・CSV は文字の大きさ、PDF は倍率、画像は倍率(= でフィット)。
   * dir が 0 なら元に戻す。ほかの種類は拡大・縮小できないと知らせる
   */
  const zoomWindow = (dir: 1 | -1 | 0) => {
    const w = ws.find((x) => x.id === p.focused);
    if (!w) return p.onMessage(ja.snapNoWindow);
    const kind = kindOf(w);
    if (kind === 'image') {
      const a = apis.current.get(w.id);
      return dir === 0 ? a?.zoomFit?.() : a?.zoomBy?.(dir > 0 ? 1.25 : 0.8);
    }
    if (kind !== 'doc' && kind !== 'pdf' && kind !== 'csv') return p.onMessage(ja.noZoom);
    const z = kind === 'pdf' ? pdfZoomStep(w.zoom, dir) : docZoomStep(w.zoom, dir);
    p.onZoom(w.id, z);
    p.onMessage(ja.winZoomed(Math.round(z * 100)));
  };

  const toggleSelect = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  // 自由配置に切り替えたら、今のタイルの位置から始める
  const toggleLayout = () => {
    if (mode === 'tile') setFree(new Map(shown.map((w, i) => [w.id, tiles[i]!])));
    setMode((m) => (m === 'tile' ? 'free' : 'tile'));
  };

  const updateFree = (id: number, f: (r: Rect) => Rect) =>
    setFree((m) => new Map(m).set(id, f(m.get(id) ?? rectOf.get(id) ?? full)));

  const closeIds = (list: number[]) => {
    if (!list.length) return;
    // 動いているライブウィンドウは、アプリにも閉じるよう頼む(WM_DELETE_WINDOW。7.9)
    for (const w of ws) if (list.includes(w.id) && w.live && !w.live.ended) (apis.current.get(w.id) as LiveApi | null | undefined)?.closeApp?.();
    p.onClose(list);
  };

  const runPlay = (a: PlayAction) => {
    for (const t of targets()) {
      switch (a.do) {
        case 'toggle': t.toggle(); break;
        case 'seek': t.seekBy(a.sec); break;
        case 'step': t.step(a.dir); break;
        case 'percent': t.seekFraction(a.n / 10); break;
        case 'speed': t.speed(a.dir); break;
        case 'ab': t.ab(); break;
        case 'mute': t.toggleMute(); break;
        case 'zoom': t.toggleZoom(); break;
        case 'zoomBy': t.zoomBy?.(a.f); break;
        case 'pan': t.panBy?.(a.dx, a.dy); break;
      }
    }
  };

  const runNormal = (a: NormalAction) => {
    switch (a.do) {
      case 'focusDir': return runWindow(a);
      case 'operate': return enterOp();
      case 'maximize': return p.focused !== null && toggleMaximize(p.focused);
      case 'minimize':
        if (fullView) return toggleMinPage(pages[currentPage()]!);
        return p.focused !== null && minimize(p.focused);
      case 'all': {
        // 1つでも止まっていれば全部再生、全部再生中なら全部止める(比較用)
        const list = [...apis.current.values()].filter((x): x is PlayerApi => x !== null);
        const anyPaused = list.some((x) => x.isPaused());
        return list.forEach((x) => x.setPlaying(anyPaused));
      }
      case 'home': return p.onHome();
      case 'select': return runWindow(a);
      case 'help': return p.onHelp();
      case 'history': return p.onHistory();
      case 'windowMode': return setWindowMode(true);
      case 'sync': return setSynced((s) => !s);
      case 'autoHideBar': return p.onToggleAutoHideBar();
      case 'globalMute': return p.onToggleGlobalMute();
      case 'input':
        if (!focusedLive) return p.onMessage(ja.inputNeedsLive);
        // 操作モードのライブウィンドウ(なければフォーカス中のもの)で、入力モードに入る
        if (!opIds.includes(focusedLive.id)) setOpIds([focusedLive.id]);
        return setLiveInput(true);
      case 'sendText':
        if (!focusedLive) return p.onMessage(ja.inputNeedsLive);
        return setTextBox('');
      case 'record':
        if (!focusedLive) return p.onMessage(ja.recordNeedsLive);
        return (apis.current.get(focusedLive.id) as LiveApi | null | undefined)?.toggleRecord?.();
      case 'live': return targets().forEach((t) => (t as LiveApi).goLive?.());
      case 'compareMode': return focusedApi()?.cycleMode?.(a.dir);
      // スライダーの表示では境目を動かし、ほかの表示では動画の5秒の移動
      case 'compareArrow': return targets().forEach((t) => t.nudgeSlider?.(a.dir) || t.seekBy(5 * a.dir));
      case 'escape': return exitOp();
      case 'copyWindow':
        if (p.focused === null) return p.onMessage(ja.snapNoWindow);
        return copyWindow(p.focused);
      case 'shot': return startShot();
      case 'page': return turnPage(a.dir);
      case 'winZoom': return zoomWindow(a.dir);
      case 'slide': return startSlide();
      default:
        return runPlay(a);
    }
  };

  /**
   * 最大化中は、ほかのウィンドウが裏に隠れていて見えないので、hjkl で選ぶ・入れ替えるのをやめて知らせる
   * (グループを出しているときは、並んでいるグループのウィンドウの間で選べる)
   */
  const coveredByMax = () => {
    if (stageMembers || maximized === null || !shown.some((w) => w.id === maximized)) return false;
    p.onMessage(ja.maximizedNoMove);
    return true;
  };

  const runWindow = (a: WindowAction) => {
    const f = p.focused;
    switch (a.do) {
      case 'focusN': return jumpTo(a.n);
      case 'focusDir': {
        // 最大画面モード: h / l で前 / 次のページ(最小化しているものは飛ばす)、j / k でグループの中の次 / 前のウィンドウ
        if (fullView) {
          if (a.dir === 'h' || a.dir === 'l') return turnPage(a.dir === 'l' ? 1 : -1, true);
          if (!stageMembers || stageMembers.length < 2) return;
          const i = stageMembers.findIndex((w) => w.id === f);
          const d = a.dir === 'j' ? 1 : -1;
          return p.onFocus(stageMembers[(((i < 0 ? 0 : i + d) % stageMembers.length) + stageMembers.length) % stageMembers.length]!.id);
        }
        const n = neighbor(shownRects, shownIndex, a.dir);
        return n !== null && p.onFocus(shown[n]!.id);
      }
      case 'moveDir': {
        if (f === null) return;
        if (mode === 'free') {
          const step = 40;
          const d = { h: [-step, 0], l: [step, 0], k: [0, -step], j: [0, step] }[a.dir];
          return updateFree(f, (r) => ({ ...r, x: r.x + d[0]!, y: r.y + d[1]! }));
        }
        // タイル配置では、その方向の隣と入れ替える
        if (coveredByMax()) return;
        const n = neighbor(shownRects, shownIndex, a.dir);
        if (n === null) return;
        return swap(f, shown[n]!.id);
      }
      case 'select': return f !== null && toggleSelect(f);
      case 'selectAll': return setSelected((s) => (s.size === ws.length ? new Set() : new Set(ws.map((w) => w.id))));
      case 'grow': {
        if (f === null) return;
        const scale = (r: Rect) => ({ ...r, w: r.w * a.f, h: r.h * a.f });
        // タイル配置では大きさを変えられないので、自由配置でできる操作だと伝える
        if (mode !== 'free') return p.onMessage(ja.freeOnly);
        return updateFree(f, scale);
      }
      case 'equalize':
        setMaximized(null);
        setMinimized(new Set());
        return setMode('tile');
      case 'layout': return toggleLayout();
      case 'minimize':
        if (fullView) return toggleMinPage(pages[currentPage()]!);
        return f !== null && minimize(f);
      case 'maximize': return f !== null && toggleMaximize(f);
      case 'only': return closeIds(ws.filter((w) => w.id !== f).map((w) => w.id));
      case 'close': return closeIds(selected.size ? [...selected] : f !== null ? [f] : []);
      case 'closeAll':
        setWindowMode(false);
        return closeIds(ws.map((w) => w.id));
      case 'fitApp': {
        if (!focusedLive) return p.onMessage(ja.fitNeedsLive);
        return (apis.current.get(focusedLive.id) as LiveApi | null | undefined)?.fitApp?.();
      }
      case 'exit': return setWindowMode(false);
      // 名前・セットの書き出しと読み込みのあとも、ウィンドウ操作モードのまま(q で抜けるまで続けて操作できるように)
      case 'rename':
        if (stageGroup) return setGroupRename({ id: stageGroup.id, value: groupName(stageGroup) });
        return focusedWin ? startRename(focusedWin.id) : p.onMessage(ja.snapNoWindow);
      case 'group': {
        const members = selected.size ? ws.filter((w) => selected.has(w.id)).map((w) => w.id) : f !== null ? [f] : [];
        if (!members.length) return p.onMessage(ja.snapNoWindow);
        const id = p.onGroup(members);
        setSelected(new Set());
        setMaximized(null);
        setStage(id);
        const names = members.map((m) => ws.find((w) => w.id === m)).filter((w): w is Win => !!w).map((w) => w.title || defaultName(w, fileName));
        return p.onMessage(ja.groupMade(names.join(' + ')));
      }
      case 'ungroup':
        if (!stageGroup) return p.onMessage(ja.noGroupShown);
        p.onMessage(ja.groupUnmade(groupName(stageGroup)));
        setStage(null);
        return p.onUngroup(stageGroup.id);
      case 'movePage': {
        const cur = currentPage();
        const item = pages[cur];
        const target = pages[cur + a.dir];
        if (!item || !target) return;
        const order = items.map((x) => x.id).filter((id) => id !== item.id);
        const to = order.indexOf(target.id);
        order.splice(a.dir > 0 ? to + 1 : to, 0, item.id);
        return p.onReorder(order);
      }
      case 'exportSet': return p.onExportSet();
      case 'importSet': return p.onImportSet();
      case 'exportSlides': return p.onExportSlides();
      case 'compare': {
        // Home の比較と同じく、読める画像・動画のファイルのウィンドウだけ(21.9)
        const picked = ws.filter((w) => selected.has(w.id));
        const files = picked.filter((w) => !w.live && !w.members && (w.media === 'image' || w.media === 'video')).map((w) => ({ path: w.path, media: w.media }));
        if (files.length < 2) return p.onMessage(ja.compareNeedTwoWindows);
        setSelected(new Set());
        setWindowMode(false);
        p.onCompare(files);
        if (picked.length > files.length) p.onMessage(ja.compareSkipped(picked.length - files.length));
        return;
      }
      case 'grid': {
        const g = stageGroup ? stageGroup.grid : grid;
        return setGridEdit({ group: stageGroup?.id ?? null, cols: g?.cols ? String(g.cols) : '', rows: g?.rows ? String(g.rows) : '' });
      }
    }
  };
  /** 列と行の数を決める画面(21.8)。group はグループを出しているときのそのグループ(なければキャンバス全体) */
  const [gridEdit, setGridEdit] = useState<{ group: number | null; cols: string; rows: string } | null>(null);
  const applyGrid = () => {
    if (!gridEdit) return;
    const read = (v: string) => {
      const t = v.trim();
      if (t === '') return undefined;
      const n = Number(t.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10)));
      return Number.isInteger(n) && n >= 1 && n <= GRID_MAX ? n : null;
    };
    const cols = read(gridEdit.cols);
    const rows = read(gridEdit.rows);
    if (cols === null || rows === null) return p.onMessage(ja.gridInvalid(GRID_MAX));
    const g: Grid | undefined = cols || rows ? { ...(cols && { cols }), ...(rows && { rows }) } : undefined;
    if (gridEdit.group !== null) p.onGroupGrid(gridEdit.group, g);
    else {
      setGrid(g);
      if (g) setMode('tile');
    }
    setGridEdit(null);
    p.onMessage(g ? ja.gridSet(g.cols, g.rows) : ja.gridAuto);
  };

  // ---- 名前を変える(20.1): タイトルバーの名前の所が入力欄になる ----
  const startRename = (id: number) => {
    const w = ws.find((x) => x.id === id);
    if (!w) return;
    exitOp();
    if (minimized.has(id)) focus(id);
    else p.onFocus(id);
    setRenaming({ id, value: w.title ?? defaultName(w, fileName) });
  };
  const endRename = (commit: boolean) => {
    const r = renamingRef.current;
    if (!r) return;
    setRenaming(null);
    const w = ws.find((x) => x.id === r.id);
    // 元の名前と同じなら付けない(元の名前に戻す)
    if (commit && w) p.onRename(w.id, r.value.trim() === defaultName(w, fileName) ? '' : r.value.trim());
  };

  // ---- 画像にする(20.3) ----
  const sectionOf = (id: number) => area.current?.querySelector<HTMLElement>(`section[data-win="${id}"]`) ?? null;
  /** 撮る。canvas はキャンバス全体、whole はウィンドウ全体、visible は表示している範囲、part は CSV の範囲 */
  const capture = async (scope: ShotScope, id: number | null, range?: ShotRange): Promise<{ canvas: HTMLCanvasElement; note?: string } | null> => {
    const root = area.current;
    if (!root) return null;
    if (scope === 'canvas') {
      const c = await captureCanvas(root);
      return c && { canvas: c };
    }
    const w = ws.find((x) => x.id === id);
    const section = id === null ? null : sectionOf(id);
    if (!w || !section) return null;
    const csv = csvShots.current.get(w.id);
    if (scope === 'part') return csv && range ? csv.capture(range) : null;
    if (scope === 'visible') {
      const c = await captureWindow(section);
      return c && { canvas: c };
    }
    if (isCsv(w)) return csv ? csv.capture() : null;
    const target = section.querySelector<HTMLElement>('[data-capture]');
    if (target?.dataset.capture === 'dom') {
      const r = await captureDomWhole(target);
      return { canvas: r.canvas, note: r.cut ? ja.snapCut : undefined };
    }
    const c = target ? await captureMediaWhole(target) : null;
    return c && { canvas: c };
  };
  /**
   * 撮ったものをコピーするか保存する(保存先は App の画面で選ぶ)。コピーは、画像を作り終える前に
   * クリップボードへ渡す(押したキー・クリックの許可が切れないように)
   */
  const deliver = async (made: Promise<{ canvas: HTMLCanvasElement; note?: string } | null>, name: string, save: boolean, copied = ja.snapCopied(name)) => {
    let note: string | undefined;
    const blob = made.then((r) => {
      if (!r) throw new Error(ja.snapNothing);
      note = r.note;
      return toBlob(r.canvas);
    });
    try {
      if (save) return p.onSave(await blob, pngName(name), note);
      await copyPng(blob);
      p.onMessage([copied, note].filter(Boolean).join('\n'));
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      p.onMessage(m === ja.snapNothing ? m : ja.snapFailed(m));
    }
  };
  const nameOf = (id: number | null) => {
    const w = ws.find((x) => x.id === id);
    return w ? w.title || defaultName(w, fileName) : 'dew-canvas';
  };
  /** y・タイトルバーのコピー: ウィンドウ全体をコピーする */
  const copyWindow = (id: number) => void deliver(capture('whole', id), nameOf(id), false);

  // ---- スクリーンショットモード(20.3) ----
  const startShot = () => {
    if (!shown.length) return p.onMessage(ja.snapNoWindow);
    exitOp();
    setWindowMode(false);
    setHover(null);
    setPart(null);
    const prefs = loadShot();
    // 前回の「範囲を選ぶ」は、フォーカス中のウィンドウが CSV のときだけ引き継ぐ。まずは画面を暗くして、上部のバーを選ぶ
    const csv = focusedWin && isCsv(focusedWin) && csvShots.current.has(focusedWin.id);
    const next = prefs.scope === 'part' && !csv ? { ...prefs, scope: 'whole' as const } : prefs;
    setShot(next);
    setBarAt(next.scope);
  };
  const endShot = () => {
    setShot(null);
    setBarAt(null);
    setPart(null);
    setHover(null);
    setDragging(false);
  };
  /** 撮るものを選んでいるところから、上部のバーに戻る */
  const backToBar = () => {
    if (!shot) return;
    setBarAt(shot.scope);
    setPart(null);
    setHover(null);
    setDragging(false);
  };
  const changeShot = (next: { scope: ShotScope; save: boolean }) => {
    setShot(next);
    try {
      localStorage.setItem(SHOT_KEY, JSON.stringify(next));
    } catch {
      // 覚えられなくても撮れる
    }
  };
  /** 範囲を選べる CSV のウィンドウ: フォーカス中のもの、なければ表示中の最初のもの */
  const focusedCsv = () => {
    const list = shown.filter((w) => isCsv(w) && csvShots.current.has(w.id));
    return list.find((w) => w.id === p.focused)?.id ?? list[0]?.id ?? null;
  };
  /** CSV の範囲を、選択中のセル1つから始める。CSV でなければ始めない */
  const beginPart = (cur: { scope: ShotScope; save: boolean }, id: number | null) => {
    const api = id === null ? undefined : csvShots.current.get(id);
    if (id === null || !api) {
      p.onMessage(ja.shotNeedCsv);
      return false;
    }
    if (id !== p.focused) p.onFocus(id);
    const c = api.current();
    setPart({ win: id, a: c, b: c });
    changeShot({ ...cur, scope: 'part' });
    setBarAt(null);
    return true;
  };
  /** 撮る範囲を決める。キャンバス全体はすぐ撮り、ほかは撮るものを選ぶところへ */
  const setScope = (scope: ShotScope) => {
    if (!shot) return;
    if (scope === 'canvas') return take({ ...shot, scope });
    if (scope === 'part') return void beginPart(shot, focusedCsv());
    setPart(null);
    changeShot({ ...shot, scope });
    setBarAt(null);
  };
  const partEnabled = shown.some((w) => isCsv(w));
  /** 上部のバーの項目を押す(Enter・クリック) */
  const pressBar = (item: BarItem) => {
    if (!shot) return;
    if (item === 'save' || item === 'copy') return changeShot({ ...shot, save: item === 'save' });
    if (item === 'close') return endShot();
    setScope(item);
  };
  /** 範囲の列と行(選んだ2つの角から) */
  const rangeOf = (r: PartRange): ShotRange | null => {
    const api = csvShots.current.get(r.win);
    if (!api) return null;
    const order = api.order();
    const [i, j] = [order.indexOf(r.a.col), order.indexOf(r.b.col)].sort((x, y) => x - y);
    if (i! < 0) return null;
    return { p0: Math.min(r.a.pos, r.b.pos), p1: Math.max(r.a.pos, r.b.pos), cols: order.slice(i, j! + 1) };
  };
  /** 撮る(撮ったらモードを抜ける) */
  const take = (cur = shot, id = hover ?? p.focused, range = part) => {
    if (!cur) return;
    let made: ReturnType<typeof capture>;
    let name: string;
    let copied: string | undefined;
    if (cur.scope === 'part') {
      const r = range && rangeOf(range);
      if (!range || !r) return p.onMessage(ja.shotNeedRange);
      made = capture('part', range.win, r);
      name = nameOf(range.win);
    } else if (cur.scope === 'canvas') {
      made = capture('canvas', null);
      name = 'dew-canvas';
      copied = ja.snapCanvasCopied;
    } else {
      if (id === null || !shown.some((w) => w.id === id)) return p.onMessage(ja.snapNoWindow);
      made = capture(cur.scope, id);
      name = nameOf(id);
    }
    endShot();
    void deliver(made, name, cur.save, copied);
  };
  /** CSV の範囲の端(b)を動かす */
  const extendPart = (dr: number, dc: number) => {
    const api = part && csvShots.current.get(part.win);
    if (!part || !api) return;
    const order = api.order();
    const ci = Math.max(0, Math.min(order.length - 1, order.indexOf(part.b.col) + dc));
    const b = { pos: Math.max(0, Math.min(api.total() - 1, part.b.pos + dr)), col: order[ci] ?? part.b.col };
    setPart({ ...part, b });
    api.reveal(b.pos, b.col);
  };
  const shotKey = (key: string) => {
    if (!shot) return;
    const a = shotKeys[key];
    // Esc・q: 撮るものを選んでいるときはバーに戻り、バーではモードを抜ける
    if (a === 'exit') return barAt === null ? backToBar() : endShot();
    if (a === 'toggle') return changeShot({ ...shot, save: !shot.save });
    // キーで撮るときは、マウスを載せているものではなくフォーカス中のウィンドウ
    if (a === 'take') return barAt !== null ? pressBar(barAt) : take(shot, p.focused);
    if (a) return setScope(a);
    // 1–9: 番号のウィンドウを選ぶ(範囲のときは CSV だけ)。バーからは、撮るものを選ぶところへ移る
    if (/^[1-9]$/.test(key)) {
      const w = ws[Number(key) - 1];
      if (!w || minimized.has(w.id)) return;
      setHover(null);
      if (shot.scope === 'part') return void beginPart(shot, isCsv(w) ? w.id : null);
      setBarAt(null);
      return p.onFocus(w.id);
    }
    // バー: h/l で項目を選ぶ
    if (barAt !== null) {
      const d = ({ h: -1, ArrowLeft: -1, l: 1, ArrowRight: 1 } as Record<string, number>)[key];
      if (!d) return;
      const items = barItems(partEnabled);
      const i = items.indexOf(barAt);
      return setBarAt(items[Math.max(0, Math.min(items.length - 1, (i < 0 ? 0 : i) + d))]!);
    }
    const dir = ({ h: [0, -1], l: [0, 1], k: [-1, 0], j: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] } as Record<string, [number, number]>)[key];
    const big = ({ H: [0, -10], L: [0, 10], K: [-10, 0], J: [10, 0] } as Record<string, [number, number]>)[key];
    if (shot.scope === 'part') {
      const d = dir ?? big;
      return d && extendPart(d[0], d[1]);
    }
    if (dir) {
      setHover(null);
      return runWindow({ do: 'focusDir', dir: ({ h: 'h', l: 'l', k: 'k', j: 'j', ArrowLeft: 'h', ArrowRight: 'l', ArrowUp: 'k', ArrowDown: 'j' } as const)[key as 'h']! });
    }
  };
  /** その位置にあるウィンドウ・CSV のセル(重ね物の下も見る) */
  const winAt = (x: number, y: number) => {
    for (const el of document.elementsFromPoint(x, y)) {
      const sec = el.closest<HTMLElement>('section.window[data-win]');
      if (sec) return Number(sec.dataset.win);
    }
    return null;
  };
  const cellAt = (x: number, y: number) => {
    for (const el of document.elementsFromPoint(x, y)) {
      const row = el.closest<HTMLElement>('[data-pos]');
      const sec = row?.closest<HTMLElement>('section.window[data-win]');
      if (!row || !sec) continue;
      const win = Number(sec.dataset.win);
      const api = csvShots.current.get(win);
      if (!api) continue;
      const cell = el.closest<HTMLElement>('[role="gridcell"][data-col]');
      return { win, pos: Number(row.dataset.pos), col: cell ? Number(cell.dataset.col) : (api.order()[0] ?? 0) };
    }
    return null;
  };
  /** 撮る対象の枠(画面の座標)。範囲は、見えているセルの重なり */
  const shotBox = (): DOMRect | null => {
    if (!shot) return null;
    if (shot.scope === 'canvas') return area.current?.getBoundingClientRect() ?? null;
    if (shot.scope !== 'part') {
      // バーを選んでいる間は、マウスを載せたウィンドウだけ示す(画面全体を暗くしておく)
      const id = hover ?? (barAt === null ? p.focused : null);
      return id === null || !shown.some((w) => w.id === id) ? null : (sectionOf(id)?.getBoundingClientRect() ?? null);
    }
    const r = part && rangeOf(part);
    const grid = part && sectionOf(part.win)?.querySelector<HTMLElement>('.csv-scroll');
    if (!r || !grid) return null;
    const cols = new Set(r.cols);
    let box: { l: number; t: number; r: number; b: number } | null = null;
    for (const row of grid.querySelectorAll<HTMLElement>('[data-pos]')) {
      const pos = Number(row.dataset.pos);
      if (pos < r.p0 || pos > r.p1) continue;
      for (const cell of row.querySelectorAll<HTMLElement>('[role="gridcell"][data-col]')) {
        if (!cols.has(Number(cell.dataset.col))) continue;
        const c = cell.getBoundingClientRect();
        box = box ? { l: Math.min(box.l, c.left), t: Math.min(box.t, c.top), r: Math.max(box.r, c.right), b: Math.max(box.b, c.bottom) } : { l: c.left, t: c.top, r: c.right, b: c.bottom };
      }
    }
    if (!box) return null;
    // 見出しの下・枠の中に収める
    const g = grid.getBoundingClientRect();
    const head = grid.querySelector('[role="row"]:not([data-row])')?.getBoundingClientRect().bottom ?? g.top;
    const l = Math.max(box.l, g.left + grid.clientLeft);
    const t = Math.max(box.t, head);
    const rr = Math.min(box.r, g.left + grid.clientLeft + grid.clientWidth);
    const b = Math.min(box.b, g.top + grid.clientTop + grid.clientHeight);
    return rr > l && b > t ? new DOMRect(l, t, rr - l, b - t) : null;
  };
  // 描いたあとに測る(変わっていなければ描き直さない)
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const b = shot ? shotBox() : null;
      const next = b && { x: b.left, y: b.top, w: b.width, h: b.height };
      setShotRect((r) => (r === next || (r && next && r.x === next.x && r.y === next.y && r.w === next.w && r.h === next.h) ? r : next));
    });
    return () => cancelAnimationFrame(id);
  });
  /** ホイールは下の画面へ渡す(撮る前にスクロールできるように) */
  const passWheel = (e: React.WheelEvent) => {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (el.closest('.shot-layer')) continue;
      for (let x: Element | null = el; x; x = x.parentElement) {
        const st = getComputedStyle(x);
        if (/(auto|scroll)/.test(st.overflowY + st.overflowX) && (x.scrollHeight > x.clientHeight || x.scrollWidth > x.clientWidth)) {
          x.scrollBy(e.deltaX, e.deltaY);
          return;
        }
      }
      return;
    }
  };

  /** 今の配置。自由配置の位置と大きさは、キャンバスの大きさに対する割合にする(画面の大きさが違っても戻せるように) */
  const layout = (): CanvasLayout => ({
    mode,
    rects: new Map(
      mode === 'free'
        ? shown.map((w) => {
            const r = free.get(w.id) ?? rectOf.get(w.id) ?? full;
            return [w.id, { x: r.x / size.w, y: r.y / size.h, w: r.w / size.w, h: r.h / size.h }] as const;
          })
        : [],
    ),
    minimized: new Set(minimized),
    maximized,
    stage,
    ...(grid && { grid }),
  });
  const setLayout = (l: CanvasLayout) => {
    setMode(l.mode);
    setMinimized(new Set(l.minimized));
    setMaximized(l.stage !== null ? null : l.maximized);
    setStage(l.stage);
    setKeepStage(l.stage !== null);
    setGrid(l.grid);
    // 隠れている間(Home にいるとき)は大きさが分からないので、出たときに位置を戻す
    pendingRects.current = l.rects;
    if (area.current?.clientWidth) setLayoutTick((t) => t + 1);
  };
  // 配置が変わったら知らせる(自動の復元のために覚え直してもらう)
  const { onLayoutChange, onView } = p;
  useEffect(() => onLayoutChange(), [mode, free, minimized, maximized, stage, grid, onLayoutChange]);
  useEffect(() => onView({ synced, free: mode === 'free' }), [synced, mode, onView]);

  /** 並び順で `a` と `b` を入れ替える(番号も変わる) */
  const swap = (a: number, b: number) => {
    const order = items.map((w) => w.id);
    const i = order.indexOf(a);
    const j = order.indexOf(b);
    [order[i], order[j]] = [order[j]!, order[i]!];
    p.onReorder(order);
  };

  // タスクバーのタブのドラッグ(21.3): 落としたタブの位置へ動かす(ページの並びが変わる)。少し動かすまではクリック
  const [dragTab, setDragTab] = useState<{ id: number; target: number | null } | null>(null);
  const tabDragged = useRef(false);
  const startTabDrag = (id: number, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    tabDragged.current = false;
    let target: number | null = null;
    const move = (ev: PointerEvent) => {
      if (!tabDragged.current && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      tabDragged.current = true;
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-item]');
      target = over ? Number(over.dataset.item) : null;
      if (target === id) target = null;
      setDragTab({ id, target });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDragTab(null);
      if (target === null) return;
      const order = items.map((x) => x.id);
      const from = order.indexOf(id);
      const to = order.indexOf(target);
      order.splice(from, 1);
      order.splice(to, 0, id);
      p.onReorder(order);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // タイル配置のドラッグ: ポインタの下にあるウィンドウと入れ替える
  const startReorder = (id: number, e: React.PointerEvent) => {
    e.preventDefault();
    const box = area.current!.getBoundingClientRect();
    const targetAt = (x: number, y: number) => {
      const px = x - box.left;
      const py = y - box.top;
      const hit = shown.find((w) => {
        const r = rectOf.get(w.id)!;
        return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
      });
      return hit && hit.id !== id ? hit.id : null;
    };
    let target: number | null = null;
    setReorder({ id, target: null });
    const move = (ev: PointerEvent) => {
      target = targetAt(ev.clientX, ev.clientY);
      setReorder({ id, target });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setReorder(null);
      if (target !== null) swap(id, target);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  useImperativeHandle(p.runRef, () => ({
    normal: runNormal,
    window: runWindow,
    // ライブウィンドウは止めない(戻ったときにライブのまま見られるように。7.6 は動画の話)
    pauseAll: () => apis.current.forEach((a, id) => !ws.find((w) => w.id === id)?.live && a?.setPlaying(false)),
    doc: (a) => p.focused !== null && docRuns.current.get(p.focused)?.(a),
    csv: (a) => p.focused !== null && csvRuns.current.get(p.focused)?.(a),
    layout,
    setLayout,
  }));

  const windowMap = new KeySequence(windowKeys);
  useKeys((k, e) => {
    // スライドモード: ページ送りと抜けるキーだけ受け付ける(21.4)
    if (slide) {
      e.preventDefault();
      return slideKey(k.key);
    }
    // スクリーンショットモード: そのモードのキーだけ受け付ける
    if (shot) {
      e.preventDefault();
      return shotKey(k.key);
    }
    if (windowMode) {
      const a = windowMap.push(k.key);
      if (a === null || a === 'pending') return;
      e.preventDefault();
      return runWindow(a);
    }
    // リンクヒントを出している間は、ほかのキーを受け付けない(17.4)
    if (docHints) {
      e.preventDefault();
      return typeHint(k.key);
    }
    if (lead && leadKind) {
      // 操作モード: キーはフォーカス中のウィンドウの種類で決まる。ドキュメントと CSV はウィンドウが受け持つ
      let used = false;
      let failed = 0;
      if (leadKind === 'doc' || leadKind === 'csv' || leadKind === 'pdf') {
        for (const id of opIds) {
          const ctx = { lead: id === lead.id, fail: () => void failed++ };
          used = (opWins.current.get(id)?.key(k, ctx) ?? false) || used;
        }
      } else {
        const a = opMaps[leadKind].push(k.key);
        if (a !== null) {
          used = true;
          if (a !== 'pending') runNormal(a);
        }
      }
      if (failed) p.onMessage(ja.skippedWindows(failed));
      if (used) return e.preventDefault();
      // ウィンドウが使わなかった抜けるキーで、操作モードを抜ける
      if (isLeaveKey(k.key)) {
        e.preventDefault();
        return exitOp();
      }
      // ウィンドウが使わなかったキーは、キャンバス全体のキー(Tab・w・r・f・? など)として効かせる。
      // ウィンドウを選ぶ hjkl・Space と、操作モードに入る i / Enter、ノーマルモードだけの画像のコピー・保存(20.3)とページ送り(21.2)は除く
      const g = normal[k.key];
      if (g && !['focusDir', 'operate', 'select', 'copyWindow', 'shot', 'page'].includes(g.do)) {
        e.preventDefault();
        return runNormal(g);
      }
      return;
    }
    // 数字 + G で番号のページ・ウィンドウへ(21.2)
    if (/^[0-9]$/.test(k.key) && (typedCount.current !== '' || k.key !== '0')) {
      e.preventDefault();
      normalMap.reset();
      typedCount.current += k.key;
      return;
    }
    const count = typedCount.current;
    typedCount.current = '';
    if (count && k.key === 'G') {
      e.preventDefault();
      return jumpTo(Number(count));
    }
    const a = normalMap.push(k.key);
    if (a === null) return;
    e.preventDefault();
    if (a !== 'pending') runNormal(a);
  }, p.active && !liveInput && textBox === null && renaming === null && groupRename === null && gridEdit === null);
  // 画面を離れたら(Home へ移ったときなど)、スクリーンショットモードを抜ける
  if (shot && !p.visible) {
    setShot(null);
    setBarAt(null);
    setPart(null);
    setHover(null);
  }

  // ライブの入力モード: ページのキーをすべて受け取り、操作モードのライブウィンドウへ送る。Ctrl+[ で抜ける(5.5。Esc はアプリへ)。
  // 複数のウィンドウへ送るときは、キーの行き先が1つしかないので、ウィンドウごとに「押して離す」を送る(押しっぱなしは送れない)
  const liveTargets = opIds.filter((id) => ws.find((w) => w.id === id)?.live && !ws.find((w) => w.id === id)!.live!.ended).join(',');
  useEffect(() => {
    if (!liveInput || !p.active) return;
    const ids = liveTargets.split(',').filter(Boolean).map(Number);
    const apiOf = (id: number) => apis.current.get(id) as LiveApi | null | undefined;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === '[') {
        if (e.type === 'keydown') setLiveInput(false);
        return;
      }
      // 変換中の文字は送らない(日本語は I の送信用の入力欄から)
      if (e.isComposing || e.key === 'Process') return;
      if (ids.length === 1) return apiOf(ids[0]!)?.sendKey?.(e.key, e.type === 'keydown');
      if (e.type !== 'keydown') return;
      for (const id of ids) apiOf(id)?.tapKey?.(e.key);
    };
    window.addEventListener('keydown', onKey, { capture: true });
    window.addEventListener('keyup', onKey, { capture: true });
    // 全画面なら Keyboard Lock でブラウザ予約キーも送れる(Chrome / Edge のみ)
    const kb = (navigator as Navigator & { keyboard?: { lock?: () => Promise<void>; unlock?: () => void } }).keyboard;
    if (document.fullscreenElement) void kb?.lock?.().catch(() => {});
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true });
      window.removeEventListener('keyup', onKey, { capture: true });
      kb?.unlock?.();
      for (const id of ids) apiOf(id)?.release?.();
    };
  }, [liveInput, p.active, liveTargets]);

  // 同期再生: フォーカス中のウィンドウを基準に、ほかの動画を合わせる。ウィンドウや基準が変わったら組み直す
  useEffect(() => {
    if (!synced || p.focused === null) return;
    const master = apis.current.get(p.focused)?.video();
    if (!master) return;
    const followers = ws
      .filter((w) => w.id !== p.focused)
      .map((w) => apis.current.get(w.id)?.video())
      .filter((v): v is HTMLVideoElement => !!v);
    const group = new SyncGroup(master, followers);
    group.start();
    return () => group.stop();
  }, [synced, p.focused, ids, ws]);

  // 閉じたウィンドウの操作を捨てる
  useEffect(() => {
    for (const id of apis.current.keys()) if (!ws.some((w) => w.id === id)) apis.current.delete(id);
  }, [ws]);

  // タブバー(4.2)。上部に横並び、または左端に縦並びで普段は隠す。
  // タイルモードはウィンドウを並べ(グループに入っているものには印)、最大画面モードはページ(グループと、グループに入っていない
  // ウィンドウ)を並べる。番号はそれぞれの並びで振る(21.2)。幅の狭い画面はウィンドウを並べ、タブで切り替える(18.2)
  const curPage = fullView ? pages[currentPage()] : undefined;
  const tabs = fullView ? pages : ws;
  // 幅の狭い画面では、出しているウィンドウのタブが見えるよう、タブバーを横にスクロールする(18.2)
  const taskbarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (compact) taskbarRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [compact, p.focused, ws.length]);
  const taskbar = (
        <div ref={taskbarRef} className={`chips ${tabbar}`} role="tablist" aria-label={ja.taskbar} data-testid="taskbar">
          {tabs.map((w, i) => {
            const now = fullView ? w === curPage : w.id === p.focused;
            const onClick = () => {
              exitOp();
              if (tabDragged.current) return;
              if (compact) return focus(w.id);
              if (fullView) {
                // ページのタブ: 出しているページなら最小化して次へ(最小化していれば戻す)、ほかはそのページを出す(最小化していれば戻す)
                if (now) return toggleMinPage(w);
                unminimize(w.id);
                return showPage(w);
              }
              // Windows のタスクバーと同じ: 最小化中なら戻し、フォーカス中なら最小化する。操作モードには入らない
              if (minimized.has(w.id)) focus(w.id);
              else if (now) minimize(w.id);
              else focus(w.id);
            };
            return (
              <button
                key={w.id}
                type="button"
                role="tab"
                aria-selected={now}
                aria-label={w.group ? ja.groupTab(groupName(w)) : undefined}
                data-item={w.id}
                className={`chip assist${w.group ? ' group-chip' : ''}${now ? ' selected' : ''}${minimized.has(w.id) ? ' minimized' : ''}${!fullView && grouped.has(w.id) ? ' grouped' : ''}${dragTab?.target === w.id ? ' drop-target' : ''}`}
                onPointerDown={(e) => startTabDrag(w.id, e)}
                onClick={onClick}
              >
                <span className="chip-number">{i + 1}</span>
                {w.group && <Icon name="group" size={16} />}
                <span className="chip-name">{w.group ? groupName(w) : w.title || defaultName(w, fileName)}</span>
                {!fullView && grouped.has(w.id) && (
                  <span className="chip-group-mark" title={ja.inGroup} aria-label={ja.inGroup}>
                    <Icon name="group" size={14} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
  );

  return (
    <div className={`canvas${windowMode ? ' window-mode' : ''}${opIds.length ? ' op-mode' : ''}${compact ? ' compact' : ''}${slide ? ' slide-mode' : ''}`} data-testid="canvas">
      {tabbar === 'side' && (
        <>
          <div className="side-edge" onPointerEnter={() => setSideOpen(true)} />
          <nav className={`side-tabs${sideOpen ? ' open' : ''}`} onPointerLeave={() => setSideOpen(false)} onPointerDown={exitOp}>
            {taskbar}
          </nav>
        </>
      )}
      {/* ウィンドウの外(上部のバー・タブバー・何もない所・ヒントの帯)を押したら、操作モードを抜ける */}
      {hideBar && <div className="top-edge" data-testid="top-edge" onPointerEnter={() => setBarOpen(true)} />}
      <header
        className={`canvas-bar${hideBar ? ' autohide' : ''}${hideBar && barOpen ? ' open' : ''}`}
        onPointerDown={exitOp}
      >
        <button type="button" className="icon-button" title={ja.toHome} aria-label={ja.toHome} onClick={p.onHome}>
          <Icon name="home" />
        </button>
        {tabbar === 'top' ? taskbar : <div className="chips" />}
        {synced && (
          <span className="chip sync-chip" data-testid="sync-indicator">
            {ja.syncing}
          </span>
        )}
        {/* 右側の並び: 全体のミュート → スライドモード → スクリーンショット → 履歴 → キー一覧 → 操作パネル → 停止(21.1)。同期と配置は操作パネルの設定 */}
        {/* 全体のミュート。キャンバスに入った直後は、音声のある動画があれば文字でも知らせる */}
        <button
          type="button"
          className={`global-mute${p.globalMuted ? ' muted' : ''}${p.globalMuted && p.muteLabel && hasAudio ? ' labeled' : ''}`}
          data-testid="global-mute"
          aria-pressed={p.globalMuted}
          aria-label={p.globalMuted ? ja.globalUnmute : ja.globalMute}
          title={`${p.globalMuted ? ja.globalUnmute : ja.globalMute}(M)`}
          onClick={p.onToggleGlobalMute}
        >
          <Icon name={p.globalMuted ? 'volumeOff' : 'volume'} />
          {p.globalMuted && p.muteLabel && hasAudio && <span>{ja.globalUnmute}</span>}
        </button>
        <Toolbar
          {...p.toolbar}
          lead={
            // 幅の狭い画面では、タブを押せる幅を残すため、スライドモードとスクリーンショットは出さない(18.2)
            !compact && (
            <>
            <button type="button" className="icon-button" title={ja.slideKey} aria-label={ja.slide} onClick={startSlide}>
              <Icon name="slideshow" />
            </button>
            <button type="button" className={`icon-button${shot ? ' toggled' : ''}`} title={ja.shotKey} aria-label={ja.shot} aria-pressed={!!shot} onClick={() => (shot ? endShot() : startShot())}>
              <Icon name="camera" />
            </button>
            </>
            )
          }
        />
      </header>
      <div
        ref={area}
        className={`canvas-area${mode === 'free' ? ' free' : ''}`}
        data-testid="canvas-area"
        onPointerDown={(e) => e.target === e.currentTarget && exitOp()}
      >
        {ws.length === 0 && <div className="canvas-empty">{ja.canvasEmpty}</div>}
        {ws.map((w, i) => {
          // 枠と配置は1ファイルのウィンドウと比較ウィンドウで共通
          const frame = {
            winId: w.id,
            title: w.title,
            renaming: renaming?.id === w.id ? renaming.value : null,
            onRenameStart: () => startRename(w.id),
            onRenameChange: (value: string) => setRenaming({ id: w.id, value }),
            onRenameEnd: endRename,
            onCopy: () => copyWindow(w.id),
            nameOf: fileName,
            barsHidden: compact && barsHidden.has(w.id),
            onToggleBars: () => toggleBars(w.id),
            number: i + 1,
            rect: compact ? full : (rectOf.get(w.id) ?? full),
            focused: w.id === p.focused,
            opMode: opIds.includes(w.id) && p.active,
            selected: selected.has(w.id),
            maximized: compact ? w.id === p.focused : !stageMembers && maximized === w.id,
            minimized: compact ? w.id !== p.focused : stageMembers ? !stageMembers.includes(w) : minimized.has(w.id) && w.id !== maximized,
            free: !compact && !stageMembers && mode === 'free' && shown.length > 1 && maximized !== w.id,
            dropTarget: reorder?.target === w.id,
            onFocus: () => focusOnly(w.id),
            onActivate: () => activate(w.id),
            onClose: () => closeIds([w.id]),
            onToggleSelect: () => toggleSelect(w.id),
            onMinimize: () => minimize(w.id),
            onToggleMaximize: () => toggleMaximize(w.id),
            onReorderStart: (e: React.PointerEvent) => startReorder(w.id, e),
            onMove: (dx: number, dy: number) => updateFree(w.id, (r) => ({ ...r, x: r.x + dx, y: r.y + dy })),
            onResize: (dw: number, dh: number) => updateFree(w.id, (r) => ({ ...r, w: Math.max(240, r.w + dw), h: Math.max(180, r.h + dh) })),
          };
          const audible =
            p.visible &&
            !p.globalMuted &&
            (compact ? w.id === p.focused : !minimized.has(w.id) && (shown.length === 1 || w.id === p.focused || (synced && p.syncAudio)));
          const register = (x: PlayerApi | null) => {
            apis.current.set(w.id, x);
          };
          const registerOp = (x: OpWindow | null) => (x ? opWins.current.set(w.id, x) : opWins.current.delete(w.id));
          // 操作モード・入力モードはキャンバスが表に出ている間だけ効かせる(Home や履歴へ移ったとき、キーを横取りしないように)
          if (w.live)
            return (
              <LiveWindow
                key={w.id}
                {...frame}
                live={w.live}
                audioMix={audioMix}
                audible={audible}
                onMessage={p.onMessage}
                onRewind={(on) => onRewind(w.id, on)}
                inputMode={liveInput && opIds.includes(w.id) && p.active}
                onToggleInput={() => {
                  // タイトルバーのボタンはフォーカスの操作を止めるので、ここでフォーカスする。入力モードは操作モードの中に入る
                  if (liveInput && opIds.includes(w.id)) return setLiveInput(false);
                  p.onFocus(w.id);
                  if (!opIds.includes(w.id)) setOpIds([w.id]);
                  setLiveInput(true);
                }}
                api={register}
              />
            );
          if (isCsv(w))
            return (
              <CsvWindow
                key={w.id}
                {...frame}
                id={w.id}
                path={w.path}
                events={p.events}
                onMessage={p.onMessage}
                onRegister={(run) => (run ? csvRuns.current.set(w.id, run) : csvRuns.current.delete(w.id))}
                onOp={registerOp}
                onShare={(m) => share(w.id, m)}
                onShot={(x) => (x ? csvShots.current.set(w.id, x) : csvShots.current.delete(w.id))}
                zoom={w.zoom}
              />
            );
          if (kindOf(w) === 'pdf')
            return (
              <PdfWindow
                key={w.id}
                {...frame}
                path={w.path}
                slide={slide !== null}
                zoom={w.zoom}
                onZoom={(z) => p.onZoom(w.id, z)}
                onOp={registerOp}
                onPager={(x) => onPager(w.id, x)}
              />
            );
          if (isDocument(w))
            return (
              <DocumentWindow
                key={w.id}
                {...frame}
                id={w.id}
                path={w.path}
                index={w.doc ?? 0}
                root={p.root}
                events={p.events}
                externalImages={p.externalImages}
                onNavigate={(path) => p.onPathChange(w.id, path)}
                onVisit={(index) => p.onVisit(w.id, index)}
                onRegister={(run) => (run ? docRuns.current.set(w.id, run) : docRuns.current.delete(w.id))}
                onOp={registerOp}
                onEnterOp={() => activate(w.id)}
                onStartHints={(mode) => startHints(mode, opIds.includes(w.id) ? opIds : [w.id])}
                onShare={(m) => share(w.id, m)}
                onOpenFiles={p.onOpenFiles}
                onOpenDir={p.onOpenDir}
                onMessage={p.onMessage}
                onPager={(x) => onPager(w.id, x)}
                onSlides={(on) => onSlides(w.id, on)}
                zoom={w.zoom}
                onZoom={(z) => p.onZoom(w.id, z)}
                section={w.slide}
                deck={w.deck ?? false}
                onDeck={(on) => p.onDeck(w.id, on)}
                source={w.source ?? false}
                onSource={(on) => p.onSource(w.id, on)}
                onExpand={p.onExpandSlides}
              />
            );
          return w.members ? (
            <CompareWindow
              key={w.id}
              {...frame}
              id={w.id}
              members={w.members}
              initialMode={w.compareMode}
              onModeChange={(m) => p.onCompareMode(w.id, m)}
              audible={audible}
              onHasAudio={onHasAudio}
              api={register}
              onError={p.onError}
            />
          ) : (
            <PlayerWindow
              key={w.id}
              {...frame}
              id={w.id}
              path={w.path}
              media={w.media}
              audible={audible}
              onHasAudio={onHasAudio}
              api={register}
              zoom={w.zoom}
              onZoom={(z) => p.onZoom(w.id, z)}
            />
          );
        })}
      </div>
      {/* ウィンドウ操作モードは、右下の小さな札で示す。キーはほかのモードと同じくヒントの帯とキー一覧に出す */}
      {windowMode && (
        <div className="which-key" role="group" aria-label={ja.windowMode} data-testid="window-mode">
          <div className="which-key-title">
            {ja.windowMode}
            <button type="button" className="icon-button small" title={ja.close} aria-label={ja.close} onClick={() => setWindowMode(false)}>
              <Icon name="close" size={18} />
            </button>
          </div>
        </div>
      )}
      {groupRename && (
        <Dialog
          title={ja.groupTitle}
          nav
          onClose={() => setGroupRename(null)}
          actions={
            <button
              type="button"
              className="filled-button primary"
              data-nav=""
              onClick={() => {
                p.onRename(groupRename.id, groupRename.value.trim());
                setGroupRename(null);
              }}
            >
              {ja.csv.apply}
            </button>
          }
        >
          <TextField
            label={ja.groupTitle}
            value={groupRename.value}
            onChange={(value) => setGroupRename({ ...groupRename, value })}
            onEnter={() => {
              p.onRename(groupRename.id, groupRename.value.trim());
              setGroupRename(null);
            }}
          />
        </Dialog>
      )}
      {gridEdit && (
        <Dialog
          title={gridEdit.group !== null ? ja.gridTitleGroup : ja.gridTitle}
          nav
          onClose={() => setGridEdit(null)}
          actions={
            <button type="button" className="filled-button primary" data-nav="" onClick={applyGrid}>
              {ja.csv.apply}
            </button>
          }
        >
          <p className="save-note">{ja.gridNote}</p>
          <TextField label={ja.gridCols} value={gridEdit.cols} onChange={(cols) => setGridEdit({ ...gridEdit, cols })} onEnter={applyGrid} />
          <TextField label={ja.gridRows} value={gridEdit.rows} onChange={(rows) => setGridEdit({ ...gridEdit, rows })} onEnter={applyGrid} />
        </Dialog>
      )}
      {textBox !== null && (
        <Dialog title={ja.sendText} onClose={() => setTextBox(null)}>
          <input
            className="filter"
            autoFocus
            value={textBox}
            placeholder={ja.sendTextHint}
            onChange={(e) => setTextBox(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                const target = p.focused === null ? null : (apis.current.get(p.focused) as LiveApi | null | undefined);
                target?.sendText?.(textBox);
                setTextBox(null);
              }
            }}
          />
        </Dialog>
      )}
      {shot && (
      <>
        {/* 画面を少し暗くし、撮る対象だけ明るく残す。押す・ドラッグは、この層が受け取る */}
        <div
          className="shot-layer"
          data-testid="shot-layer"
          onPointerMove={(e) => {
            if (shot.scope === 'part') {
              if (!dragging || !part) return;
              const c = cellAt(e.clientX, e.clientY);
              if (c && c.win === part.win && (c.pos !== part.b.pos || c.col !== part.b.col)) setPart({ ...part, b: { pos: c.pos, col: c.col } });
              return;
            }
            // 止まったマウスの上にこの層が出たときにも届くので、動かしたときだけ
            if (shot.scope !== 'canvas' && (e.movementX || e.movementY)) setHover(winAt(e.clientX, e.clientY));
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            if (shot.scope === 'canvas') return take();
            if (shot.scope !== 'part') {
              const id = winAt(e.clientX, e.clientY);
              if (id === null) return;
              p.onFocus(id);
              return take(shot, id);
            }
            const c = cellAt(e.clientX, e.clientY);
            if (!c) return;
            if (c.win !== p.focused) p.onFocus(c.win);
            setBarAt(null);
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            setPart({ win: c.win, a: { pos: c.pos, col: c.col }, b: { pos: c.pos, col: c.col } });
          }}
          onPointerUp={() => {
            if (!dragging) return;
            setDragging(false);
            take();
          }}
          onWheel={passWheel}
        >
          {shotRect ? (
            <div className={`shot-hole ${shot.scope}`} data-testid="shot-hole" style={{ left: shotRect.x, top: shotRect.y, width: shotRect.w, height: shotRect.h }} />
          ) : (
            <div className="shot-dim" />
          )}
        </div>
        <ShotBar
          save={shot.save}
          scope={shot.scope}
          at={barAt}
          partEnabled={partEnabled}
          onSave={(save) => changeShot({ ...shot, save })}
          onScope={setScope}
          onClose={endShot}
        />
      </>
      )}
      {p.hints && !compact && (
        <div className="canvas-hints" onPointerDown={exitOp}>
          <HintBar items={windowMode ? ja.windowHints : canvasHints()} onHide={p.onHideHints} />
        </div>
      )}
    </div>
  );
}

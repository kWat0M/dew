// キャンバス上のウィンドウの枠: タイトルバー(選択、番号、名前、コピー・最小化・最大化・閉じる)、ドラッグ、大きさの変更。
// 幅の狭い画面のタイトルバーは、下部のバーの表示の切り替え・最小化・閉じるだけにする(18.2)。
// 1ファイルのウィンドウと比較ウィンドウで共通。名前をダブルクリックすると、その場で名前を変えられる(20.1)
import type { ReactNode, Ref } from 'react';
import { ja } from '../i18n/ja';
import { leavesInput } from '../keys';
import { Icon, type IconName } from '../icons';
import { useCompact } from '../useCompact';
import type { Rect } from './layout';

/** キャンバスが渡す、配置と枠の操作 */
export type FrameProps = {
  /** ウィンドウの ID(画像にするときに、キャンバスがこのウィンドウを探すのに使う) */
  winId: number;
  number: number;
  /** 付けた名前(20.1)。あればファイル名などの代わりに出す */
  title?: string;
  /** 名前を変えている間の、入力中の名前(変えていなければ null) */
  renaming: string | null;
  onRenameStart: () => void;
  onRenameChange: (value: string) => void;
  /** 名前の入力を終えた(commit なら確定、でなければ取り消し) */
  onRenameEnd: (commit: boolean) => void;
  /** ファイルの出す名前。キャンバスに同じファイル名のものがあれば、違う階層まで親のディレクトリを付ける */
  nameOf: (path: string) => string;
  /** 中身全体を画像としてコピーする(20.3) */
  onCopy: () => void;
  rect: Rect;
  focused: boolean;
  /** 操作モード(ウィンドウの中をキーで操作する。5.1)。枠の色を変える */
  opMode: boolean;
  /** 複数選択に入っているか */
  selected: boolean;
  maximized: boolean;
  /** 最小化中(配置から外し、タスクバーにだけ残す) */
  minimized: boolean;
  /** タイルの並べ替えで、落とす先になっている */
  dropTarget: boolean;
  /** 自由配置(タイトルバーで移動、右下の角で大きさを変える) */
  free: boolean;
  /** タイトルバーを押した: フォーカスだけ移す */
  onFocus: () => void;
  /** 本体を押した: フォーカスして操作モードに入る */
  onActivate: () => void;
  onClose: () => void;
  onToggleSelect: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  /** 下部のバー(再生コントロール・文書のボタンなど)を隠しているか。幅の狭い画面のタイトルバーで切り替える */
  barsHidden: boolean;
  onToggleBars: () => void;
  /** タイル配置でタイトルバーのドラッグを始めた(並べ替えはキャンバスが行う) */
  onReorderStart: (e: React.PointerEvent) => void;
  onMove: (dx: number, dy: number) => void;
  onResize: (dw: number, dh: number) => void;
};

type Props = FrameProps & {
  testId: string;
  name: string;
  icon: IconName;
  sectionRef?: Ref<HTMLElement>;
  /** 最小化ボタンの左に足すボタン(ライブウィンドウの入力モードなど) */
  titleButtons?: ReactNode;
  children: ReactNode;
};

export function WindowFrame({ sectionRef, ...p }: Props) {
  // 自由配置ではタイトルバーで移動、右下の角で大きさを変える
  const drag = (kind: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (!p.free) {
      if (kind === 'move' && !p.maximized) p.onReorderStart(e);
      return;
    }
    e.preventDefault();
    let x = e.clientX;
    let y = e.clientY;
    const move = (ev: PointerEvent) => {
      (kind === 'move' ? p.onMove : p.onResize)(ev.clientX - x, ev.clientY - y);
      x = ev.clientX;
      y = ev.clientY;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const compact = useCompact();
  const shownName = p.title || p.name;

  return (
    <section
      ref={sectionRef}
      className={`window${p.barsHidden ? ' bars-hidden' : ''}${p.focused ? ' focused' : ''}${p.opMode ? ' op-mode' : ''}${p.selected ? ' selected' : ''}${p.maximized ? ' maximized' : ''}${p.dropTarget ? ' drop-target' : ''}`}
      style={{ left: p.rect.x, top: p.rect.y, width: p.rect.w, height: p.rect.h }}
      hidden={p.minimized}
      data-testid={p.testId}
      data-win={p.winId}
      data-focused={p.focused}
      data-op={p.opMode}
      data-selected={p.selected}
      aria-label={shownName}
      // タイトルバーを押したらフォーカスだけ、本体を押したら操作モードに入る(5.1)
      onPointerDown={(e) => ((e.target as HTMLElement).closest('.window-title') ? p.onFocus() : p.onActivate())}
    >
      <header className="window-title" data-testid="window-title" onPointerDown={drag('move')} onDoubleClick={p.onToggleMaximize}>
        {/* ボタンを押したときはドラッグを始めない */}
        {/* 幅の狭い画面では、選択・最小化・最大化は出さない(1つずつ全画面で出す。18.2) */}
        {!compact && (
          <span className="title-controls" onPointerDown={stop} onDoubleClick={stop}>
            <input type="checkbox" className="checkbox" checked={p.selected} aria-label={ja.select} onChange={p.onToggleSelect} />
          </span>
        )}
        <span className="window-number">{p.number}</span>
        <Icon name={p.icon} size={18} />
        {p.renaming !== null ? (
          <input
            className="window-name-input"
            autoFocus
            aria-label={ja.renameTitle}
            placeholder={ja.renameHint}
            value={p.renaming}
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => p.onRenameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') p.onRenameEnd(true);
              else if (leavesInput(e.nativeEvent)) p.onRenameEnd(false);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
            // 外を押したら確定する
            onBlur={() => p.onRenameEnd(true)}
            onPointerDown={stop}
            onDoubleClick={stop}
          />
        ) : (
          <>
            {/* 名前の文字の上でのダブルクリックは名前の変更、バーのほかの所は最大化 */}
            <span
              className="window-name"
              title={p.title ? `${p.name}(${ja.renameByDoubleClick})` : ja.renameByDoubleClick}
              onDoubleClick={(e) => {
                e.stopPropagation();
                p.onRenameStart();
              }}
            >
              {shownName}
            </span>
            <span className="window-title-space" />
          </>
        )}
        <span className="title-controls" onPointerDown={stop} onDoubleClick={stop}>
          {!compact && (
            <button type="button" className="icon-button small" title={ja.copyWindowKey} aria-label={ja.copyWindow} onClick={p.onCopy}>
              <Icon name="copy" size={18} />
            </button>
          )}
          {p.titleButtons}
          {compact ? (
            <>
              <button
                type="button"
                className="icon-button small"
                title={p.barsHidden ? ja.barsShow : ja.barsHide}
                aria-label={ja.barsToggle}
                aria-pressed={!p.barsHidden}
                onClick={p.onToggleBars}
              >
                <Icon name={p.barsHidden ? 'barShow' : 'barHide'} size={18} />
              </button>
              <button type="button" className="icon-button small" title={ja.minimize} aria-label={ja.minimize} onClick={p.onMinimize}>
                <Icon name="minimize" size={18} />
              </button>
            </>
          ) : (
            <>
              <button type="button" className="icon-button small" title={ja.minimize} aria-label={ja.minimize} onClick={p.onMinimize}>
                <Icon name="minimize" size={18} />
              </button>
              <button
                type="button"
                className="icon-button small"
                title={p.maximized ? ja.restore : ja.maximize}
                aria-label={p.maximized ? ja.restore : ja.maximize}
                onClick={p.onToggleMaximize}
              >
                <Icon name={p.maximized ? 'restore' : 'maximize'} size={18} />
              </button>
            </>
          )}
          <button type="button" className="icon-button small" title={ja.close} aria-label={ja.close} onClick={p.onClose}>
            <Icon name="close" size={18} />
          </button>
        </span>
      </header>
      {p.children}
      {p.free && <div className="resize-handle" onPointerDown={drag('resize')} />}
    </section>
  );
}

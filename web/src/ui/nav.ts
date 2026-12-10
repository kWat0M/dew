// 重ねて出す小さな画面(CSV のフィルター、保存先を選ぶ画面など)のキー操作。
// 欄(data-nav)は hjkl・矢印で選び、Enter で入る(文字の欄なら打てるように、チェックボックスなら切り替える。ボタンはブラウザが押す)。
// 文字の欄からは Esc・Ctrl+[ で欄に戻るだけ。欄の外では Esc・Ctrl+[・q で画面を閉じる
import type React from 'react';
import { isLeaveKey, leavesInput, readKey } from '../keys';
import { isTyping } from '../useKeys';

const NAV: Record<string, 'h' | 'j' | 'k' | 'l'> = { h: 'h', j: 'j', k: 'k', l: 'l', ArrowLeft: 'h', ArrowDown: 'j', ArrowUp: 'k', ArrowRight: 'l' };

function navItems(panel: HTMLElement) {
  return [...panel.querySelectorAll<HTMLElement>('[data-nav]')]
    .filter((el) => el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled)
    .map((el) => ({ el, r: el.getBoundingClientRect() }));
}

/** from から dir の方向の欄へ。h / l は同じ行の隣、j / k は上下の一番近い行で、横の位置が一番近い欄 */
export function moveFocus(panel: HTMLElement, from: HTMLElement | null, dir: 'h' | 'j' | 'k' | 'l') {
  const items = navItems(panel);
  const cur = items.find((i) => i.el === from);
  if (!cur) return items[0]?.el.focus();
  const sameRow = (r: DOMRect) => r.top < cur.r.bottom - 4 && r.bottom > cur.r.top + 4;
  const cx = cur.r.left + cur.r.width / 2;
  let next: (typeof items)[number] | undefined;
  if (dir === 'h' || dir === 'l') {
    next = items
      .filter((i) => i.el !== cur.el && sameRow(i.r) && (dir === 'l' ? i.r.left >= cur.r.right - 1 : i.r.right <= cur.r.left + 1))
      .sort((a, b) => (dir === 'l' ? a.r.left - b.r.left : b.r.right - a.r.right))[0];
  } else {
    const down = dir === 'j';
    const others = items.filter((i) => !sameRow(i.r) && (down ? i.r.top >= cur.r.bottom - 4 : i.r.bottom <= cur.r.top + 4));
    if (!others.length) return;
    const edge = down ? Math.min(...others.map((i) => i.r.top)) : Math.max(...others.map((i) => i.r.bottom));
    next = others
      .filter((i) => (down ? i.r.top < edge + 8 : i.r.bottom > edge - 8))
      .sort((a, b) => Math.abs(a.r.left + a.r.width / 2 - cx) - Math.abs(b.r.left + b.r.width / 2 - cx))[0];
  }
  next?.el.focus();
}

/** 開いたときに選んでおく欄: data-autofocus、なければ最初の欄(start が edit なら最初の文字の欄に入る) */
export function focusFirst(panel: HTMLElement, start: 'edit' | 'nav' = 'nav') {
  if (panel.contains(document.activeElement)) return;
  const first =
    start === 'edit'
      ? panel.querySelector<HTMLElement>('input[type="text"]')
      : (panel.querySelector<HTMLElement>('[data-autofocus]') ?? navItems(panel)[0]?.el);
  (first ?? panel).focus();
}

/** 画面の keydown。onClose がなければ、閉じるキーは外(Dialog など)に任せる */
export function navKeyDown(e: React.KeyboardEvent<HTMLElement>, onClose?: () => void) {
  if (e.nativeEvent.isComposing) return;
  const panel = e.currentTarget;
  const t = e.target as HTMLElement;
  const stop = () => {
    e.preventDefault();
    e.stopPropagation();
  };
  if (isTyping(t)) {
    // 文字を打つ欄からは抜けるだけ(画面は閉じない)
    if (!leavesInput(e.nativeEvent)) return;
    stop();
    return (t.closest<HTMLElement>('[data-nav]') ?? panel).focus();
  }
  const k = readKey(e.nativeEvent);
  if (!k) return;
  const dir = NAV[k.key];
  if (dir) {
    stop();
    return moveFocus(panel, t === panel ? null : t, dir);
  }
  if (onClose && (isLeaveKey(k.key) || (t === panel && k.key === 'Backspace'))) {
    stop();
    return onClose();
  }
  if (k.key !== 'Enter') return;
  // 文字の欄に入る(カーソルは末尾に)
  const input = t.matches('[data-nav]') ? t.querySelector<HTMLInputElement>('input[type="text"]') : null;
  if (input) {
    stop();
    input.focus();
    return input.setSelectionRange(input.value.length, input.value.length);
  }
  if (t instanceof HTMLInputElement && t.type === 'checkbox') {
    stop();
    return t.click();
  }
  if (t === panel && onClose) {
    stop();
    onClose();
  }
  // ボタンはブラウザが Enter で押す
}

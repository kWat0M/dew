// MD3 の Dialog。閉じるボタン付き。背景を押しても、Esc・Ctrl+[・q でも閉じる(文字を打つ欄では Esc・Ctrl+[ で欄から抜けるだけ)。
// nav を付けると、欄(data-nav)を hjkl・矢印で選んで Enter で入る(ui/nav.ts。CSV の小さな画面と同じ操作)
import { useEffect, useRef, type ReactNode } from 'react';
import { ja } from '../i18n/ja';
import { Icon } from '../icons';
import { isLeaveKey, readKey } from '../keys';
import { isTyping } from '../useKeys';
import { focusFirst, navKeyDown } from './nav';

export function Dialog({ title, onClose, children, actions, nav }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; nav?: boolean }) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // 後ろの画面のキー(Home の Esc など)より先に受け取る
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const k = readKey(e);
      if (!k || !isLeaveKey(k.key, isTyping(e.target))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!isTyping(e.target)) return close.current();
      // 欄の中の入力なら欄に戻る(続けて hjkl で動けるように)
      const t = e.target as HTMLElement;
      const field = t.closest<HTMLElement>('[data-nav]');
      if (field) field.focus();
      else t.blur();
    };
    window.addEventListener('keydown', f, { capture: true });
    return () => window.removeEventListener('keydown', f, { capture: true });
  }, []);
  return (
    <div className="dialog-scrim" onClick={onClose}>
      <div
        className={`dialog${nav ? ' nav-dialog' : ''}`}
        role="dialog"
        aria-label={title}
        tabIndex={nav ? -1 : undefined}
        onClick={(e) => e.stopPropagation()}
        ref={(el) => {
          if (el && nav) focusFirst(el);
        }}
        onKeyDown={nav ? (e) => navKeyDown(e) : undefined}
      >
        <div className="dialog-title">
          <h2>{title}</h2>
          <button type="button" className="icon-button small" title={ja.close} aria-label={ja.close} onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {children}
        {actions && <div className="dialog-actions">{actions}</div>}
      </div>
    </div>
  );
}

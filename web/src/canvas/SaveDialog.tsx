// 保存先を選ぶ画面(20.4): このパソコン(ブラウザのダウンロード)か、サーバー側のディレクトリか。
// キャンバスの画像の保存と、ウィンドウのセットの書き出しで使う。サーバー側なら保存先のディレクトリとファイル名を入れる。
// キーでは、欄を hjkl で選んで Enter(CSV の小さな画面と同じ操作。ui/nav.ts)。開いたときは「保存」を選んでおく
import { useState } from 'react';
import { ja } from '../i18n/ja';
import { Icon } from '../icons';
import { Dialog } from '../ui/Dialog';
import './Shot.css';

export type SaveWhere = 'local' | 'server';
export type SaveTarget = { where: 'local' } | { where: 'server'; dir: string; name: string };

type Props = {
  title: string;
  /** 保存する名前(サーバー側のときは変えられる) */
  name: string;
  /** 最初に出すサーバー側のディレクトリ */
  dir: string;
  /** 最初に選んでおく保存先(前回のもの) */
  where: SaveWhere;
  /** 保存する。失敗したら画面に出す文を返す(画面は開いたまま) */
  onSave: (t: SaveTarget) => Promise<string | null>;
  onClose: () => void;
};

/** 文字の欄。hjkl で選び、Enter で打てるようになる。打っている間の Enter は onEnter(なければ欄に戻る) */
export function TextField({ label, value, onChange, onEnter }: { label: string; value: string; onChange: (v: string) => void; onEnter?: () => void }) {
  return (
    <label className="save-field" data-nav="" tabIndex={0}>
      <span>{label}</span>
      <input
        type="text"
        tabIndex={-1}
        aria-label={label}
        value={value}
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.stopPropagation();
          if (onEnter) onEnter();
          else e.currentTarget.closest<HTMLElement>('[data-nav]')?.focus();
        }}
      />
    </label>
  );
}

/**
 * このパソコン / サーバー側 の切り替え(どちらもボタン。Enter・クリックで選ぶ)。
 * 選んでいる方はチェックの印と色、キーの位置(フォーカス)は太い枠で示す(両方が同じ所にあっても見分けられるように)
 */
export function WhereToggle({ where, onChange }: { where: SaveWhere; onChange: (w: SaveWhere) => void }) {
  const option = (v: SaveWhere, label: string, icon: 'download' | 'monitor') => (
    <button type="button" data-nav="" aria-pressed={where === v} className={where === v ? 'selected' : ''} onClick={() => onChange(v)}>
      <Icon name={where === v ? 'check' : icon} size={18} />
      {label}
    </button>
  );
  return (
    <div className="save-where" role="group" aria-label={ja.saveWhere}>
      {option('local', ja.saveLocal, 'download')}
      {option('server', ja.saveServer, 'monitor')}
    </div>
  );
}

export function SaveDialog(p: Props) {
  const [where, setWhere] = useState<SaveWhere>(p.where);
  const [dir, setDir] = useState(p.dir);
  const [name, setName] = useState(p.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const err = await p.onSave(where === 'local' ? { where } : { where, dir: dir.trim(), name: name.trim() });
    setBusy(false);
    if (err) setError(err);
  };
  return (
    <Dialog
      title={p.title}
      onClose={p.onClose}
      nav
      actions={
        <>
          <button type="button" className="text-button" data-nav="" onClick={p.onClose}>
            {ja.cancel}
          </button>
          <button type="button" className="filled-button primary" data-nav="" data-autofocus="" disabled={busy} onClick={() => void submit()}>
            {ja.saveDo}
          </button>
        </>
      }
    >
      <div className="save-form" data-testid="save-dialog">
        <WhereToggle where={where} onChange={setWhere} />
        {where === 'local' ? (
          <p className="save-note">{ja.saveLocalNote(p.name)}</p>
        ) : (
          <>
            <TextField label={ja.saveDir} value={dir} onChange={setDir} onEnter={() => void submit()} />
            <TextField label={ja.saveName} value={name} onChange={setName} onEnter={() => void submit()} />
            <p className="save-note">{ja.saveServerNote}</p>
          </>
        )}
        {error && (
          <p className="save-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

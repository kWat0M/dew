// 保存先を選ぶ画面(20.4): このパソコン(ブラウザのダウンロード)か、サーバのディレクトリか。
// キャンバスの画像の保存と、ウィンドウのセットの書き出しで使う。サーバなら保存先のディレクトリとファイル名を入れる
import { useState } from 'react';
import { ja } from '../i18n/ja';
import { Icon } from '../icons';
import { Dialog } from '../ui/Dialog';
import './Shot.css';

export type SaveWhere = 'local' | 'server';
export type SaveTarget = { where: 'local' } | { where: 'server'; dir: string; name: string };

type Props = {
  title: string;
  /** 保存する名前(サーバのときは変えられる) */
  name: string;
  /** 最初に出すサーバのディレクトリ */
  dir: string;
  /** 最初に選んでおく保存先(前回のもの) */
  where: SaveWhere;
  /** 保存する。失敗したら画面に出す文を返す(画面は開いたまま) */
  onSave: (t: SaveTarget) => Promise<string | null>;
  onClose: () => void;
};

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
  const option = (v: SaveWhere, label: string, icon: 'download' | 'monitor') => (
    <label className={where === v ? 'selected' : ''}>
      <input type="radio" name="save-where" value={v} checked={where === v} autoFocus={where === v} onChange={() => setWhere(v)} />
      <Icon name={icon} size={18} />
      {label}
    </label>
  );
  return (
    <Dialog
      title={p.title}
      onClose={p.onClose}
      actions={
        <>
          <button type="button" className="text-button" onClick={p.onClose}>
            {ja.cancel}
          </button>
          <button type="button" className="filled-button primary" disabled={busy} onClick={() => void submit()}>
            {ja.saveDo}
          </button>
        </>
      }
    >
      <form
        className="save-form"
        data-testid="save-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          // 保存先の選択(ラジオボタン)で Enter を押しても保存する
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.target instanceof HTMLButtonElement) return;
          e.preventDefault();
          void submit();
        }}
      >
        <div className="segmented save-where" role="radiogroup" aria-label={ja.saveWhere}>
          {option('local', ja.saveLocal, 'download')}
          {option('server', ja.saveServer, 'monitor')}
        </div>
        {where === 'local' ? (
          <p className="save-note">{ja.saveLocalNote(p.name)}</p>
        ) : (
          <>
            <label className="save-field">
              <span>{ja.saveDir}</span>
              <input type="text" value={dir} spellCheck={false} onChange={(e) => setDir(e.target.value)} />
            </label>
            <label className="save-field">
              <span>{ja.saveName}</span>
              <input type="text" value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} />
            </label>
            <p className="save-note">{ja.saveServerNote}</p>
          </>
        )}
        {error && (
          <p className="save-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

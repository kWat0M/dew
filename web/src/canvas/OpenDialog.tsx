// ウィンドウのセットを読み込む画面(20.2・20.4): このパソコンのファイルか、サーバー側のファイルか。
// サーバー側では、ディレクトリの中の JSON とディレクトリを並べる。ディレクトリは選ぶと中へ、JSON は選ぶと読み込む。
// キーでは、欄を hjkl で選んで Enter(ui/nav.ts。保存先を選ぶ画面と同じ操作)
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/http';
import { formatDate, join } from '../format';
import { ja } from '../i18n/ja';
import { Icon } from '../icons';
import type { Tree } from '../protocol/Tree';
import { Dialog } from '../ui/Dialog';
import { TextField, WhereToggle, type SaveWhere } from './SaveDialog';
import './Shot.css';

type Props = {
  /** 最初に出すサーバー側のディレクトリ */
  dir: string;
  /** 最初に選んでおく読み込み元(前回のもの) */
  where: SaveWhere;
  /** このパソコンのファイルを選ぶ画面を開く */
  onLocal: () => void;
  /** サーバー側のファイルを読み込む。失敗したら画面に出す文を返す(画面は開いたまま) */
  onServer: (path: string) => Promise<string | null>;
  onClose: () => void;
};

type Listing = { dir: string; tree: Tree } | { dir: string; error: string };

export function OpenDialog(p: Props) {
  const [where, setWhere] = useState<SaveWhere>(p.where);
  /** 入力中のディレクトリと、中身を出しているディレクトリ(入力は Enter で決める) */
  const [dir, setDir] = useState(p.dir);
  const [shownDir, setShownDir] = useState(p.dir);
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  /** 中身が届いたら、最初の JSON(なければ最初の項目)を選ぶ(開いたとき・ディレクトリを移ったとき) */
  const focusList = useRef(p.where === 'server');

  useEffect(() => {
    if (where !== 'server') return;
    let live = true;
    api.tree(shownDir).then(
      (tree) => live && setListing({ dir: shownDir, tree }),
      (e: unknown) => live && setListing({ dir: shownDir, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [where, shownDir]);
  const current = listing?.dir === shownDir ? listing : null;
  useEffect(() => {
    if (!current || !focusList.current) return;
    focusList.current = false;
    (list.current?.querySelector<HTMLElement>('[data-file]') ?? list.current?.querySelector<HTMLElement>('[data-nav]'))?.focus();
  }, [current]);

  const enter = (path: string) => {
    focusList.current = true;
    setDir(path);
    setShownDir(path);
  };
  const load = async (path: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const err = await p.onServer(path);
    setBusy(false);
    if (err) setError(err);
  };

  const tree = current && 'tree' in current ? current.tree : null;
  const dirs = tree?.entries.filter((e) => e.kind === 'dir' && !e.name.startsWith('.')) ?? [];
  const files = (tree?.entries.filter((e) => e.kind !== 'dir' && /\.json$/i.test(e.name)) ?? []).sort((a, b) => b.mtime - a.mtime);
  return (
    <Dialog
      title={ja.openSetTitle}
      onClose={p.onClose}
      nav
      actions={
        <>
          <button type="button" className="text-button" data-nav="" onClick={p.onClose}>
            {ja.cancel}
          </button>
          {where === 'local' && (
            <button type="button" className="filled-button primary" data-nav="" data-autofocus="" onClick={p.onLocal}>
              {ja.openChoose}
            </button>
          )}
        </>
      }
    >
      <div className="save-form" data-testid="open-dialog">
        <WhereToggle
          where={where}
          onChange={(w) => {
            if (w === 'server' && where !== 'server') focusList.current = true;
            setWhere(w);
          }}
        />
        {where === 'local' ? (
          <p className="save-note">{ja.openLocalNote}</p>
        ) : (
          <>
            <TextField label={ja.openDir} value={dir} onChange={setDir} onEnter={() => enter(dir.trim())} />
            {!current ? (
              <p className="save-note">{ja.loading}</p>
            ) : 'error' in current ? (
              <p className="save-error">{current.error}</p>
            ) : (
              <ul ref={list} className="open-list" aria-label={ja.openList}>
                {tree?.parent && (
                  <li>
                    <button type="button" data-nav="" onClick={() => enter(tree.parent!)}>
                      <Icon name="arrowUp" size={18} />
                      <span className="open-name">{ja.openParent}</span>
                    </button>
                  </li>
                )}
                {dirs.map((e) => (
                  <li key={e.name}>
                    <button type="button" data-nav="" onClick={() => enter(join(tree!.path, e.name))}>
                      <Icon name="folder" size={18} />
                      <span className="open-name">{e.name}</span>
                    </button>
                  </li>
                ))}
                {files.map((e) => (
                  <li key={e.name}>
                    <button type="button" data-nav="" data-file="" onClick={() => void load(join(tree!.path, e.name))}>
                      <Icon name="file" size={18} />
                      <span className="open-name">{e.name}</span>
                      <span className="open-time">{formatDate(e.mtime)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {tree && !files.length && <p className="save-note">{ja.openNoJson}</p>}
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

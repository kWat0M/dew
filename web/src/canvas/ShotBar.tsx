// スクリーンショットモード(20.3)の上部のバー。左から、保存かコピーかの切り替え、撮る範囲のボタン、モードを抜ける ×。
// 下に、今の範囲での撮り方を1行で出す。キーでは h/l で項目を選んで Enter(選んでいる項目は at。キーは Canvas が受け持つ)
import { ja } from '../i18n/ja';
import { Icon, type IconName } from '../icons';
import './Shot.css';

/** 撮る範囲: キャンバス全体 / ウィンドウ全体 / 表示している範囲 / CSV の範囲 */
export type ShotScope = 'canvas' | 'whole' | 'visible' | 'part';

/** バーの項目(キーで左右に選ぶ順) */
export type BarItem = 'save' | 'copy' | ShotScope | 'close';
export const barItems = (partEnabled: boolean): BarItem[] => ['save', 'copy', 'canvas', 'whole', 'visible', ...(partEnabled ? (['part'] as const) : []), 'close'];

const SCOPES: { scope: ShotScope; icon: IconName; key: string }[] = [
  { scope: 'canvas', icon: 'monitor', key: 'a' },
  { scope: 'whole', icon: 'canvas', key: 'w' },
  { scope: 'visible', icon: 'visibility', key: 'v' },
  { scope: 'part', icon: 'region', key: 'r' },
];

type Props = {
  save: boolean;
  scope: ShotScope;
  /** キーで選んでいる項目(撮るものを選んでいる間は null) */
  at: BarItem | null;
  /** CSV のウィンドウを表示しているか(範囲を選べるか) */
  partEnabled: boolean;
  onSave: (save: boolean) => void;
  onScope: (s: ShotScope) => void;
  onClose: () => void;
};

export function ShotBar(p: Props) {
  const kbd = (item: BarItem, selected: boolean) => [selected && 'selected', p.at === item && 'kbd'].filter(Boolean).join(' ');
  return (
    <div className={`shot-bar ${p.at !== null ? 'active' : 'picking'}`} role="toolbar" aria-label={ja.shot} data-testid="shot-bar">
      <div className="shot-row">
        <div className="shot-toggle" role="group" aria-label={`${ja.shotSave} / ${ja.shotCopy}(t)`}>
          <button type="button" aria-pressed={p.save} className={kbd('save', p.save)} onClick={() => p.onSave(true)}>
            <Icon name={p.save ? 'check' : 'download'} size={18} />
            {ja.shotSave}
          </button>
          <button type="button" aria-pressed={!p.save} className={kbd('copy', !p.save)} onClick={() => p.onSave(false)}>
            <Icon name={!p.save ? 'check' : 'copy'} size={18} />
            {ja.shotCopy}
          </button>
        </div>
        <div className="shot-scopes" role="group" aria-label={ja.shotScope}>
          {SCOPES.map(({ scope, icon, key }) => (
            <button
              key={scope}
              type="button"
              className={kbd(scope, p.scope === scope)}
              aria-pressed={p.scope === scope}
              disabled={scope === 'part' && !p.partEnabled}
              title={`${ja.shotScopes[scope]}(${key})`}
              onClick={() => p.onScope(scope)}
            >
              <Icon name={icon} size={18} />
              {ja.shotScopes[scope]}
            </button>
          ))}
        </div>
        <button type="button" className={`icon-button small${p.at === 'close' ? ' kbd' : ''}`} title={`${ja.shotExit}(Esc)`} aria-label={ja.shotExit} onClick={p.onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <p className="shot-guide">{p.at !== null ? ja.shotGuideBar : ja.shotGuide[p.scope]}</p>
    </div>
  );
}

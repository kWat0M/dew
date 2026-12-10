// テキスト・ログ・JSON・設定(21.6)。Markdown のコードブロックにして、ドキュメントウィンドウの描き方(色分け・検索・
// 文字の大きさ・文字コード・更新の追従)をそのまま使う。拡張子の一覧はサーバの media_kind と同じ
import { basename } from '../format';

const LANG: Record<string, string> = { json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini', conf: 'ini', cfg: 'ini', env: 'ini', txt: '', log: '' };

/** テキストとして開くファイルか(拡張子か、名前が .env) */
export function isTextPath(path: string): boolean {
  const name = basename(path);
  return name === '.env' || extOf(name) in LANG;
}

function extOf(name: string) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** 色分けの言語(なければ空) */
export function textLang(path: string): string {
  const name = basename(path);
  return name === '.env' ? 'ini' : (LANG[extOf(name)] ?? '');
}

/** 本文を Markdown のコードブロックにする。JSON は整形する(読めなければそのまま) */
export function textToMarkdown(path: string, text: string): string {
  const lang = textLang(path);
  let body = text.replace(/\n$/, '');
  if (lang === 'json') {
    try {
      body = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // 壊れた JSON・JSON Lines などは、そのまま出す
    }
  }
  // 本文の中の ``` で閉じてしまわないよう、それより長い囲みにする
  const longest = Math.max(0, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${body}\n${fence}\n`;
}

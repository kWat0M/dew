// テキスト・ログ・JSON・設定(21.6)。Markdown のコードブロックにして、ドキュメントウィンドウの描き方(色分け・検索・
// 文字の大きさ・文字コード・更新の追従)をそのまま使う。拡張子の一覧はサーバの media_kind と同じ
import { basename } from '../format';

const LANG: Record<string, string> = {
  json: 'json', yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini', conf: 'ini', cfg: 'ini', env: 'ini', txt: '', log: '',
  // ソースコード(色分けは rehype-highlight に入っている言語だけ。.ts はサーバが中身で動画と分ける)
  py: 'python', pyw: 'python', pyi: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', rs: 'rust', c: 'c', h: 'c',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp', go: 'go', java: 'java', kt: 'kotlin', kts: 'kotlin',
  cs: 'csharp', swift: 'swift', rb: 'ruby', php: 'php', pl: 'perl', pm: 'perl', lua: 'lua', r: 'r', sql: 'sql',
  sh: 'bash', bash: 'bash', zsh: 'bash', mk: 'makefile', css: 'css', scss: 'scss', less: 'less',
  html: 'xml', htm: 'xml', xml: 'xml', diff: 'diff', patch: 'diff', graphql: 'graphql', gql: 'graphql',
  ino: 'arduino', vb: 'vbnet', wat: 'wasm', wast: 'wasm',
};
/** 拡張子のない名前で開くもの */
const NAMES: Record<string, string> = { '.env': 'ini', Makefile: 'makefile', makefile: 'makefile', GNUmakefile: 'makefile' };

/** テキストとして開くファイルか(拡張子か、名前が .env・Makefile) */
export function isTextPath(path: string): boolean {
  const name = basename(path);
  return name in NAMES || extOf(name) in LANG;
}

/** 描いた表示とソースの表示を切り替えられるもの(Markdown・HTML。21.6) */
export function hasSource(path: string): boolean {
  return /\.(md|markdown|html?)$/i.test(path);
}

/** 描いて出す HTML か */
export function isHtmlPath(path: string): boolean {
  return /\.html?$/i.test(path);
}

function extOf(name: string) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

/** 色分けの言語(なければ空) */
export function textLang(path: string): string {
  const name = basename(path);
  return NAMES[name] ?? LANG[extOf(name)] ?? '';
}

/** 本文を Markdown のコードブロックにする。JSON は整形する(読めなければそのまま)。Markdown のソースは lang で渡す */
export function textToMarkdown(path: string, text: string, lang = textLang(path)): string {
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

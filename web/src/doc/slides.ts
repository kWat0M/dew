// スライド用 Markdown(21.5、21.7)。`<!-- dew: slide -->`(HTML のコメントなので、ふつうの Markdown の表示には出ない)か、
// 先頭のメタデータの `dew: slide` で決める。書き方は Marp の一部に合わせる: `---` だけの行でのページの区切り、
// `![bg](a.png)`(left / right / contain・fit)の背景、ページ番号(`<!-- dew: paginate -->` か `paginate: true`)。
// キャンバスに広げるときは、画像・リンクだけの行のファイルをそれぞれのウィンドウにし、残りの文章をスライドのウィンドウにする

/** 先頭のメタデータ(--- で囲んだ YAML)と本文に分ける */
export function splitFrontmatter(text: string): { meta: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  return m ? { meta: m[1]!, body: text.slice(m[0].length) } : { meta: null, body: text };
}

export type SlideBg = { src: string; fit: 'cover' | 'contain'; side: 'full' | 'left' | 'right' };
export type SlidePage = { body: string; bgs: SlideBg[] };
export type SlideDeck = { pages: SlidePage[]; paginate: boolean };

const flag = (meta: string, key: string, value: string) => new RegExp(`^\\s*${key}\\s*:\\s*${value}\\s*$`, 'm').test(meta);

/** dew の指示(HTML のコメント)。`;` で区切って複数書ける */
const DIRECTIVE = /<!--\s*dew\s*:([\s\S]*?)-->/g;

/** 指示の中身(`compare; layout 3x1`)を、指示ごとの語の並びにする */
export function directiveWords(content: string): string[][] {
  return content
    .split(';')
    .map((d) => d.trim().split(/\s+/).filter(Boolean))
    .filter((d) => d.length > 0);
}

/**
 * 文章をコード(コードブロックとインラインコード)とそれ以外に分ける。コードの中に書いた指示は、
 * 書き方の説明などとして見せるものなので、dew の指示として読まない
 */
function splitCode(text: string): { code: boolean; s: string }[] {
  const out: { code: boolean; s: string }[] = [];
  const push = (code: boolean, s: string) => s && out.push({ code, s });
  let plain: string[] = [];
  let block: string[] = [];
  let fence: string | null = null;
  const flushPlain = () => {
    const t = plain.join('');
    plain = [];
    let at = 0;
    for (const m of t.matchAll(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g)) {
      push(false, t.slice(at, m.index));
      push(true, m[0]);
      at = m.index + m[0].length;
    }
    push(false, t.slice(at));
  };
  for (const line of text.split(/(?<=\n)/)) {
    const open = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence === null && open) {
      flushPlain();
      fence = open[1]![0]!;
      block = [line];
    } else if (fence !== null) {
      block.push(line);
      if (open && open[1]![0] === fence) {
        push(true, block.join(''));
        fence = null;
      }
    } else plain.push(line);
  }
  if (fence !== null) push(true, block.join(''));
  flushPlain();
  return out;
}

/** 文章の中の dew の指示をすべて読む(コードの中は除く) */
function directivesIn(text: string): string[][] {
  return splitCode(text)
    .filter((x) => !x.code)
    .flatMap((x) => [...x.s.matchAll(DIRECTIVE)].flatMap((m) => directiveWords(m[1]!)));
}

/** dew の指示のコメントを除く(コードの中はそのまま) */
const stripDirectives = (text: string) =>
  splitCode(text)
    .map((x) => (x.code ? x.s : x.s.replace(DIRECTIVE, '')))
    .join('');

/** 本文を `---` だけの行でページに分ける(コードブロックの中は分けない) */
function splitPages(body: string): string[] {
  const pages: string[] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  for (const line of body.split(/\r?\n/)) {
    const open = /^\s*(`{3,}|~{3,})/.exec(line);
    if (open) {
      if (fence === null) fence = open[1]![0]!;
      else if (open[1]![0] === fence) fence = null;
    }
    if (fence === null && /^---\s*$/.test(line)) {
      pages.push(cur.join('\n'));
      cur = [];
      continue;
    }
    cur.push(line);
  }
  pages.push(cur.join('\n'));
  return pages;
}

/** スライド用 Markdown ならページ(印を除く前の本文)と、ページ番号を出すかを返す。違えば null */
function slidePages(text: string): { pages: string[]; paginate: boolean } | null {
  const { meta, body } = splitFrontmatter(text);
  const pages = splitPages(body);
  // 印は、先頭のメタデータか、最初のページの中の <!-- dew: slide -->
  const first = directivesIn(pages[0] ?? '').map((d) => d[0]);
  if (!(meta && flag(meta, 'dew', 'slide')) && !first.includes('slide')) return null;
  return { pages, paginate: (meta !== null && flag(meta, 'paginate', 'true')) || first.includes('paginate') };
}

/** 背景の画像(alt に bg を含む画像)を本文から抜き出す */
function takeBackgrounds(page: string): SlidePage {
  const bgs: SlideBg[] = [];
  const body = page.replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (all, alt: string, src: string) => {
    const words = alt.trim().split(/\s+/);
    if (!words.includes('bg')) return all;
    bgs.push({
      src,
      fit: words.includes('contain') || words.includes('fit') ? 'contain' : 'cover',
      side: words.includes('left') ? 'left' : words.includes('right') ? 'right' : 'full',
    });
    return '';
  });
  return { body, bgs };
}

/** スライド用 Markdown ならページに分ける。違えば null */
export function parseSlides(text: string): SlideDeck | null {
  const d = slidePages(text);
  return d && { pages: d.pages.map((p) => takeBackgrounds(stripDirectives(p))), paginate: d.paginate };
}

/** キャンバスに広げるときのファイル(画像・リンク)。label は alt・リンクの文字、zoom は後ろに書いた表示倍率 */
export type SlideFile = { image: boolean; src: string; label: string; zoom?: number };
/** 続けて並べたファイルのまとまり。compare なら比較ウィンドウにする */
export type SlideBlock = { files: SlideFile[]; compare: boolean };
/**
 * キャンバスのページ1つ分(21.7)。text はファイルの行と dew の指示を除いた文章、page はそれを描く形(スライドのウィンドウに描く)、
 * hasText はそれがあるか。zoom はスライドのウィンドウの表示倍率、grid はグループのタイルの列と行(`<!-- dew: layout 3x1 -->`)
 */
export type SlidePlanPage = { text: string; page: SlidePage; hasText: boolean; blocks: SlideBlock[]; zoom?: number; grid?: string };
export type SlidePlan = { pages: SlidePlanPage[]; paginate: boolean };

/** 画像・リンク1つ(後ろに dew の指示を続けてもよい)。パスに空白などがあれば <> で囲む */
const FILE_TOKEN = /\s*(!?)\[([^\]]*)\]\(\s*(?:<([^>]*)>|([^)\s]*))(?:\s+"[^"]*")?\s*\)((?:\s*<!--\s*dew\s*:[\s\S]*?-->)*)/y;

/** 表示倍率として読む値(1 と読めないものは undefined) */
function zoomOf(words: string[][]): number | undefined {
  const z = Number(words.find((d) => d[0] === 'zoom')?.[1]);
  return Number.isFinite(z) && z > 0 && z !== 1 ? Math.min(64, Math.max(1 / 32, z)) : undefined;
}

/** サーバーのファイルを指すか(外部の URL・ページ内のリンク・data: などは除く) */
const isLocal = (src: string) => src !== '' && !src.startsWith('#') && !src.startsWith('//') && !/^[a-z][a-z0-9+.-]*:/i.test(src);

/**
 * 画像・リンクだけの行なら、そのファイルの並び。違えば null。背景(bg)・大きさ(w: / h:)を書いた画像はスライドの飾りなので、
 * その行は文章として残す
 */
function fileLine(line: string): SlideFile[] | null {
  const files: SlideFile[] = [];
  FILE_TOKEN.lastIndex = 0;
  let at = 0;
  while (at < line.length) {
    FILE_TOKEN.lastIndex = at;
    const m = FILE_TOKEN.exec(line);
    if (!m) break;
    const [, bang, label, angled, plain, after] = m;
    const src = (angled ?? plain ?? '').trim();
    const image = bang === '!';
    if (!isLocal(src)) return null;
    if (image && /(^|\s)(bg|(w|width|h|height):\d+(px)?)(\s|$)/.test(label!)) return null;
    files.push({ image, src, label: image ? imageSize(label!).alt.trim() : label!.trim(), ...(zoomOf(directivesIn(after ?? '')) !== undefined && { zoom: zoomOf(directivesIn(after ?? ''))! }) });
    at = FILE_TOKEN.lastIndex;
  }
  return files.length && line.slice(at).trim() === '' ? files : null;
}

/** スライド用 Markdown を、キャンバスに広げるページに分ける(21.7)。スライド用でなければ null */
export function planSlides(text: string): SlidePlan | null {
  const d = slidePages(text);
  if (!d) return null;
  const pages = d.pages.map((raw): SlidePlanPage => {
    const kept: string[] = [];
    const blocks: SlideBlock[] = [];
    const words: string[][] = [];
    let compare = false;
    let block: SlideBlock | null = null;
    let fence: string | null = null;
    for (const line of raw.split(/\r?\n/)) {
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (open) {
        if (fence === null) fence = open[1]![0]!;
        else if (open[1]![0] === fence) fence = null;
      }
      if (fence !== null || open) {
        block = null;
        kept.push(line);
        continue;
      }
      // 指示だけの行: ページへの指示。compare は次のファイルのまとまりを比較ウィンドウにする
      if (line.trim() !== '' && stripDirectives(line).trim() === '') {
        const ws = directivesIn(line);
        words.push(...ws);
        if (ws.some((w) => w[0] === 'compare')) compare = true;
        continue;
      }
      const files = fileLine(line);
      if (files) {
        if (!block) {
          block = { files: [], compare };
          compare = false;
          blocks.push(block);
        }
        block.files.push(...files);
        continue;
      }
      block = null;
      kept.push(line);
    }
    const text = stripDirectives(kept.join('\n'));
    const page = takeBackgrounds(text);
    const grid = words.find((w) => w[0] === 'layout')?.[1];
    const zoom = zoomOf(words);
    return {
      text,
      page,
      hasText: page.body.trim() !== '' || page.bgs.length > 0,
      blocks,
      ...(zoom !== undefined && { zoom }),
      ...(grid && { grid }),
    };
  });
  return { pages, paginate: d.paginate };
}

/** 画像の alt の w:300 / h:200(width: / height: も。px は付けても付けなくてもよい)。残りの文字は alt に戻す */
export function imageSize(alt: string): { alt: string; width?: number; height?: number } {
  let width: number | undefined;
  let height: number | undefined;
  const rest = alt
    .split(/\s+/)
    .filter((w) => {
      const m = /^(w|width|h|height):(\d+)(px)?$/.exec(w);
      if (!m) return true;
      if (m[1]!.startsWith('w')) width = Number(m[2]);
      else height = Number(m[2]);
      return false;
    })
    .join(' ');
  return { alt: rest, ...(width !== undefined && { width }), ...(height !== undefined && { height }) };
}

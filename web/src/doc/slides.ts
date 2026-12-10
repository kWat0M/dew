// スライド用 Markdown(21.5)。Marp の書き方の一部: 先頭のメタデータの `marp: true` か `dew: slide`、`---` だけの行での
// ページの区切り、`![bg](a.png)`(left / right / contain・fit)の背景、`paginate: true` のページ番号

/** 先頭のメタデータ(--- で囲んだ YAML)と本文に分ける */
export function splitFrontmatter(text: string): { meta: string | null; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  return m ? { meta: m[1]!, body: text.slice(m[0].length) } : { meta: null, body: text };
}

export type SlideBg = { src: string; fit: 'cover' | 'contain'; side: 'full' | 'left' | 'right' };
export type SlidePage = { body: string; bgs: SlideBg[] };
export type SlideDeck = { pages: SlidePage[]; paginate: boolean };

const flag = (meta: string, key: string, value: string) => new RegExp(`^\\s*${key}\\s*:\\s*${value}\\s*$`, 'm').test(meta);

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
  const { meta, body } = splitFrontmatter(text);
  if (!meta || !(flag(meta, 'marp', 'true') || flag(meta, 'dew', 'slide'))) return null;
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
  return { pages: pages.map(takeBackgrounds), paginate: flag(meta, 'paginate', 'true') };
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

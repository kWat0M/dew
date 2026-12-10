// CSV の見えている範囲を表としてコピーする(20.3)。画面に出ている列(固定した列を含む)と行を、画面の並びと表示の形のまま
// タブ区切りの文字と HTML の表にする。PowerPoint・Excel・Word に貼ると表になる

export type Table = { header: string[]; rows: string[][] };

const overlaps = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0) > 1;

/** 表の枠(.csv-scroll)から、見えている見出しと行を読む */
export function visibleTable(root: HTMLElement): Table {
  const box = root.getBoundingClientRect();
  const left = box.left + root.clientLeft;
  const right = left + root.clientWidth;
  const head = root.querySelector('[role="row"]:not([data-row])');
  const headBottom = head ? head.getBoundingClientRect().bottom : box.top;
  const bottom = box.top + root.clientTop + root.clientHeight;
  const cols = [...root.querySelectorAll<HTMLElement>('[role="columnheader"]')]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => overlaps(r.left, r.right, left, right))
    .sort((a, b) => a.r.left - b.r.left);
  const ids = cols.map(({ el }) => el.dataset.col!);
  const header = cols.map(({ el }) => el.querySelector('.csv-th-name')?.textContent ?? '');
  const rows = [...root.querySelectorAll<HTMLElement>('[role="row"][data-row]')]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => overlaps(r.top, r.bottom, headBottom, bottom))
    .sort((a, b) => a.r.top - b.r.top)
    .map(({ el }) => ids.map((c) => el.querySelector(`[role="gridcell"][data-col="${c}"]`)?.textContent ?? ''));
  return { header, rows };
}

/** タブ区切り。タブ・改行・" を含むセルは " で囲む */
export function toTsv(t: Table): string {
  const cell = (s: string) => (/[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [t.header, ...t.rows].map((r) => r.map(cell).join('\t')).join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function toHtml(t: Table): string {
  const row = (r: string[], tag: string) => `<tr>${r.map((c) => `<${tag}>${esc(c)}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${row(t.header, 'th')}</thead><tbody>${t.rows.map((r) => row(r, 'td')).join('')}</tbody></table>`;
}

/** クリップボードへ表として入れる(HTML が使えなければ文字だけ) */
export async function copyTable(t: Table): Promise<void> {
  const text = toTsv(t);
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([toHtml(t)], { type: 'text/html' }) }),
      ]);
      return;
    } catch {
      // 文字だけで入れ直す
    }
  }
  await navigator.clipboard.writeText(text);
}

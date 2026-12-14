// 表示用の書式

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function formatDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 秒を 1:02:03 / 2:03 の形に */
export function formatTime(sec: number): string {
  if (!Number.isFinite(sec)) return '0:00';
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60) % 60;
  const h = Math.floor(sec / 3600);
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || path;
}

/**
 * 並べて出すファイルの名前。ファイル名が同じものは、違いが出る階層までさかのぼって親のディレクトリを付ける
 * (`a/img.png` と `b/img.png`)。間の階層が2つ以上なら、違う階層とファイル名の間を `…` で縮める(`a/…/img.png`)
 */
export function distinctNames(paths: string[]): string[] {
  const segs = paths.map((p) => p.split('/').filter(Boolean));
  const suffix = (s: string[], k: number) => s.slice(-k).join('/');
  return segs.map((s, i) => {
    const name = basename(paths[i]!);
    const same = segs.filter((t, j) => j !== i && t.at(-1) === s.at(-1));
    if (same.length === 0) return name;
    // 自分の末尾 k 階層が、同じ名前のほかのどれとも違う最小の k
    let k = 2;
    while (k < s.length && same.some((t) => suffix(t, k) === suffix(s, k))) k++;
    const top = s[s.length - k]!;
    return k === 2 ? `${top}/${name}` : k === 3 ? `${top}/${s[s.length - 2]}/${name}` : `${top}/…/${name}`;
  });
}

export function join(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`;
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i <= 0 ? '/' : path.slice(0, i);
}

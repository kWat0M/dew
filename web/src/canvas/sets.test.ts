import { describe, expect, it } from 'vitest';
import { buildSet, layoutOf, parseSet, setFileName, withGroups } from './sets';

const layout = {
  mode: 'free' as const,
  rects: new Map([[3, { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }]]),
  minimized: new Set([4]),
  maximized: 4,
  stage: null,
};

describe('ウィンドウのセット', () => {
  it('書き出したものを読み込むと、順番・名前・比較・配置が戻る', () => {
    const set = buildSet(
      [
        { id: 3, path: '/w/a.mp4', media: 'video', title: '改善前' },
        { id: 4, path: '/w/b.png', media: 'image', members: [{ path: '/w/b.png', media: 'image' }, { path: '/w/c.png', media: 'image' }], compareMode: 'diff' },
        { id: 7, path: '/w/d.csv', media: 'csv' },
      ],
      layout,
      7,
      new Date('2026-12-10T01:02:03Z'),
    );
    const back = parseSet(JSON.stringify(set));
    expect(back).toEqual(set);
    expect(back.windows.map((w) => w.title ?? null)).toEqual(['改善前', null, null]);
    expect(back.windows[1]!.compareMode).toBe('diff');
    expect(back.focused).toBe(2);
    expect(back.maximized).toBe(1);
    // 新しい ID を振ると、配置もその ID に付く
    const l = layoutOf(back, [10, 11, 12]);
    expect(l.mode).toBe('free');
    expect(l.rects.get(10)).toEqual({ x: 0.1, y: 0.2, w: 0.5, h: 0.4 });
    expect([...l.minimized]).toEqual([11]);
    expect(l.maximized).toBe(11);
  });

  it('グループ(21.3)と表示倍率(21.2)が戻る。1つのウィンドウを2つのグループに入れられる', () => {
    const set = buildSet(
      [
        { id: 1, path: '/w/a.png', media: 'image', zoom: 1.5 },
        { id: 9, path: '', media: 'other', group: [1] },
        { id: 2, path: '/w/b.png', media: 'image' },
        { id: 3, path: '/w/c.csv', media: 'csv' },
        { id: 8, path: '', media: 'other', group: [1, 3], title: '比べる' },
      ],
      { mode: 'tile', rects: new Map(), minimized: new Set(), maximized: null, stage: null },
      2,
    );
    expect(set.windows.map((w) => w.path)).toEqual(['/w/a.png', '/w/b.png', '/w/c.csv']);
    expect(set.windows[0]!.zoom).toBe(1.5);
    expect(set.windows[1]!.zoom).toBeUndefined();
    expect(set.groups).toEqual([
      { at: 1, members: [0] },
      { at: 3, members: [0, 2], title: '比べる' },
    ]);
    expect(set.focused).toBe(1);
    const back = parseSet(JSON.stringify(set));
    expect(back).toEqual(set);
    // 読み込むとき: 開けなかったウィンドウ(b)はグループから外し、グループはもとの位置に戻す
    let next = 20;
    const wins = [
      { index: 0, win: { id: 10, path: '/w/a.png' } },
      { index: 2, win: { id: 12, path: '/w/c.csv' } },
    ];
    const items = withGroups(wins, back.groups, [10, undefined, 12], () => next++);
    expect(items).toEqual([
      { id: 10, path: '/w/a.png' },
      { id: 20, path: '', media: 'other', group: [10] },
      { id: 12, path: '/w/c.csv' },
      { id: 21, path: '', media: 'other', group: [10, 12], title: '比べる' },
    ]);
    // 壊れたグループ・範囲外の番号は読み飛ばし、倍率は範囲に収める
    const odd = parseSet('{"format":"dew-canvas","version":1,"layout":"tile","windows":[{"path":"/a","media":"image","zoom":99}],"groups":[{"at":0,"members":[5]},{"members":[0,0]}]}');
    expect(odd.windows[0]!.zoom).toBe(64);
    expect(odd.groups).toEqual([{ at: 1, members: [0] }]);
  });

  it('dew のセットでないもの・新しい版のものは理由を付けて断る', () => {
    expect(() => parseSet('{')).toThrow('JSON として読めません');
    expect(() => parseSet('{"windows":[]}')).toThrow('dew のウィンドウのセットではありません');
    expect(() => parseSet('{"format":"dew-canvas","version":99,"windows":[]}')).toThrow('dew を更新してください');
  });

  it('壊れたウィンドウは読み飛ばし、番号の範囲外は無視する', () => {
    const set = parseSet(
      JSON.stringify({
        format: 'dew-canvas',
        version: 1,
        layout: 'grid',
        focused: 5,
        maximized: -1,
        windows: [{ path: '/w/a.mp4', media: 'video', rect: { x: 0, y: 0, w: 0, h: 1 }, title: '  ' }, { media: 'video' }, { path: '/w/x', media: 'nope', members: [{ path: '/w/x' }] }],
      }),
    );
    expect(set.layout).toBe('tile');
    expect(set.focused).toBeNull();
    expect(set.maximized).toBeNull();
    expect(set.windows).toEqual([{ path: '/w/a.mp4', media: 'video' }]);
  });

  it('書き出す名前は日時入り', () => {
    expect(setFileName(new Date(2026, 11, 10, 9, 5, 7))).toBe('dew-canvas-20261210-090507.json');
  });
  it('出しているグループ・最小化したグループ・列と行の数・スライドのページ・ソースの表示(21.2、21.6、21.7、21.8)が戻る', () => {
    const set = buildSet(
      [
        { id: 1, path: '/w/s.md', media: 'markdown', slide: 2, deck: true },
        { id: 2, path: '/w/b.png', media: 'image' },
        { id: 3, path: '/w/i.html', media: 'text', source: true },
        { id: 8, path: '', media: 'other', group: [1, 2], grid: { cols: 3, rows: 1 } },
        { id: 9, path: '', media: 'other', group: [2] },
      ],
      { mode: 'tile', rects: new Map(), minimized: new Set([9]), maximized: null, stage: 8, grid: { rows: 2 } },
      1,
    );
    expect(set.windows[0]).toEqual({ path: '/w/s.md', media: 'markdown', slide: 2, deck: true });
    expect(set.windows[2]).toEqual({ path: '/w/i.html', media: 'text', source: true });
    expect(set.groups).toEqual([
      { at: 3, members: [0, 1], grid: { cols: 3, rows: 1 } },
      { at: 3, members: [1], minimized: true },
    ]);
    expect(set.stage).toBe(0);
    expect(set.grid).toEqual({ rows: 2 });
    const back = parseSet(JSON.stringify(set));
    expect(back).toEqual(set);
    let next = 30;
    const groupIds: (number | undefined)[] = [];
    withGroups([{ index: 0, win: { id: 10 } }, { index: 1, win: { id: 11 } }], back.groups, [10, 11], () => next++, groupIds);
    expect(groupIds).toEqual([30, 31]);
    const l = layoutOf(back, [10, 11], groupIds);
    expect(l.stage).toBe(30);
    expect([...l.minimized]).toEqual([31]);
    expect(l.grid).toEqual({ rows: 2 });
    // 読めない列と行の数は自動
    expect(parseSet('{"format":"dew-canvas","version":1,"layout":"tile","windows":[],"grid":{"cols":0,"rows":"2"}}').grid).toBeUndefined();
  });
});

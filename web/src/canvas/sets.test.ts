import { describe, expect, it } from 'vitest';
import { buildSet, layoutOf, parseSet, setFileName } from './sets';

const layout = {
  mode: 'free' as const,
  rects: new Map([[3, { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }]]),
  minimized: new Set([4]),
  maximized: 4,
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
});

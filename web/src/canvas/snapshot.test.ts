import { describe, expect, it } from 'vitest';
import { contentBox, insetClip, limitScale, pngName } from './snapshot';

describe('画像にするときの位置の計算', () => {
  const box = { x: 10, y: 20, w: 400, h: 300 };

  it('object-fit: contain は枠に収めて中央に置く', () => {
    expect(contentBox(box, 1920, 1080, 'contain')).toEqual({ x: 10, y: 20 + (300 - 225) / 2, w: 400, h: 225 });
    expect(contentBox(box, 100, 100, 'fill')).toEqual(box);
    // none は元の大きさのまま中央
    expect(contentBox(box, 100, 50, 'none')).toEqual({ x: 160, y: 145, w: 100, h: 50 });
  });

  it('スライダーの clip-path: inset は左から切る', () => {
    expect(insetClip(box, 'inset(0px 0px 0px 25%)')).toEqual({ x: 110, y: 20, w: 300, h: 300 });
    expect(insetClip(box, 'circle(10px)')).toEqual(box);
  });

  it('一辺が上限を超えないように倍率を抑える', () => {
    expect(limitScale(4, 1000, 500)).toBe(4);
    expect(limitScale(4, 4096, 500)).toBe(2);
  });

  it('保存する名前は、名前から拡張子と使えない文字を除き、日時を付ける', () => {
    const now = new Date(2026, 11, 10, 9, 5, 7);
    expect(pngName('a.mp4', now)).toBe('a-20261210-090507.png');
    expect(pngName('改善前 / 後: 比較', now)).toBe('改善前_後_比較-20261210-090507.png');
    expect(pngName('', now)).toBe('dew-20261210-090507.png');
  });
});

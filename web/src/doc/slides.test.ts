import { describe, expect, it } from 'vitest';
import { imageSize, parseSlides } from './slides';

describe('スライド用 Markdown(21.5)', () => {
  it('dew: slide のときだけ、--- でページに分ける(コードブロックの中は分けない。marp: true では分けない)', () => {
    expect(parseSlides('# a\n---\n# b')).toBeNull();
    expect(parseSlides('---\ntitle: x\n---\n# a\n---\n# b')).toBeNull();
    expect(parseSlides('---\nmarp: true\n---\n# a\n---\n# b')).toBeNull();
    expect(parseSlides('---\ndew : slide\n---\n# a\n---\n# b')!.pages).toHaveLength(2);
    const d = parseSlides('---\ndew: slide\npaginate: true\n---\n# 1\n\n---\n# 2\n```\n---\n```\n---\n# 3\n')!;
    expect(d.pages.map((p) => p.body.trim())).toEqual(['# 1', '# 2\n```\n---\n```', '# 3']);
    expect(d.paginate).toBe(true);
    expect(parseSlides('---\ndew: slide\n---\nonly')!.pages).toHaveLength(1);
  });
  it('背景の画像を抜き出す', () => {
    const d = parseSlides('---\ndew: slide\n---\n![bg](a.png)\n# t\n---\n![bg left contain](b.png)\n![w:300](c.png)')!;
    expect(d.pages[0]!.bgs).toEqual([{ src: 'a.png', fit: 'cover', side: 'full' }]);
    expect(d.pages[0]!.body.trim()).toBe('# t');
    expect(d.pages[1]!.bgs).toEqual([{ src: 'b.png', fit: 'contain', side: 'left' }]);
    expect(d.pages[1]!.body).toContain('![w:300](c.png)');
  });
  it('画像の大きさ', () => {
    expect(imageSize('w:300 図')).toEqual({ alt: '図', width: 300 });
    expect(imageSize('height:200px')).toEqual({ alt: '', height: 200 });
    expect(imageSize('ふつう')).toEqual({ alt: 'ふつう' });
  });
});

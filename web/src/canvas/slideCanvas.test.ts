import { describe, expect, it } from 'vitest';
import { planSlides } from '../doc/slides';
import { relativePath, slideSet, slidesMarkdown, type SlideSource } from './slideCanvas';

const md = [
  '<!-- dew: slide -->',
  '',
  '# 表紙',
  '',
  '---',
  '',
  '![](img/a.png)',
  '',
  '---',
  '',
  '<!-- dew: layout 3x1 -->',
  '## 比べる',
  '',
  '![前](img/a.png) ![](/w/b.png)<!-- dew: zoom 2 -->',
  '',
  '---',
  '',
  '<!-- dew: compare -->',
  '![](x.mp4) ![](y.mp4)',
].join('\n');

describe('スライド用 Markdown をキャンバスに広げる(21.7)', () => {
  it('ページごとにウィンドウを作り、2つ以上ならグループにする。最初のページを出す', () => {
    const set = slideSet(planSlides(md)!, '/w/talk/slides.md');
    expect(set.windows).toEqual([
      { path: '/w/talk/slides.md', media: 'markdown', slide: 0 },
      { path: '/w/talk/img/a.png', media: 'other' },
      { path: '/w/talk/slides.md', media: 'markdown', slide: 2 },
      { path: '/w/talk/img/a.png', media: 'other', title: '前' },
      { path: '/w/b.png', media: 'other', zoom: 2 },
      { path: '/w/talk/x.mp4', media: 'other', members: [{ path: '/w/talk/x.mp4', media: 'other' }, { path: '/w/talk/y.mp4', media: 'other' }] },
    ]);
    expect(set.groups).toEqual([{ at: 5, members: [2, 3, 4], grid: { cols: 3, rows: 1 } }]);
    expect(set.maximized).toBe(0);
    expect(set.stage).toBeUndefined();
  });
  it('最初のページがグループなら、そのグループを出す', () => {
    const set = slideSet(planSlides('<!-- dew: slide -->\n\n![](a.png) ![](b.png)')!, '/w/s.md');
    expect(set.stage).toBe(0);
    expect(set.focused).toBe(0);
    expect(set.maximized).toBeNull();
  });
});

describe('キャンバスをスライド用 Markdown に書き出す(21.7)', () => {
  const items: SlideSource[] = [
    { id: 1, path: '/w/a.png', media: 'image' },
    { id: 2, path: '/w/b.png', media: 'image', zoom: 1.5 },
    { id: 3, path: '/w/data (1).csv', media: 'csv', title: '売上' },
    { id: 9, path: '', media: 'other', group: [2, 3], grid: { cols: 2, rows: 1 } },
    { id: 4, path: '/w/s.md', media: 'markdown', slide: 0 },
    { id: 5, path: '/w/x.mp4', media: 'video', members: [{ path: '/w/x.mp4', media: 'video' }, { path: '/w/y.png', media: 'image' }] },
  ];
  it('画像だけなら ![]() を並べ、グループは同じ行に並べる', () => {
    expect(slidesMarkdown([items[0]!, { id: 7, path: '/w/c.png', media: 'image' }], null, () => null)).toBe('<!-- dew: slide -->\n\n![](/w/a.png)\n\n---\n\n![](/w/c.png)\n');
    const out = slidesMarkdown(items, '/w/talk', (p, i) => (p === '/w/s.md' && i === 0 ? '# 表紙\n' : null));
    expect(out).toBe(
      [
        '<!-- dew: slide -->',
        '',
        '![](../a.png)',
        '',
        '---',
        '',
        '<!-- dew: layout 2x1 -->',
        '',
        '![](../b.png)<!-- dew: zoom 1.5 --> [売上](<../data (1).csv>)',
        '',
        '---',
        '',
        '# 表紙',
        '',
        '---',
        '',
        '<!-- dew: compare -->',
        '[x.mp4](../x.mp4) ![](../y.png)',
        '',
      ].join('\n'),
    );
  });
  it('書き出したものを広げると、同じページの並びに戻る', () => {
    const text = slidesMarkdown(items, '/w', (p, i) => (p === '/w/s.md' && i === 0 ? '# 表紙' : null));
    const set = slideSet(planSlides(text)!, '/w/out.md');
    expect(set.windows.map((w) => [w.path, w.slide, w.members?.length, w.zoom, w.title])).toEqual([
      ['/w/a.png', undefined, undefined, undefined, undefined],
      ['/w/b.png', undefined, undefined, 1.5, undefined],
      ['/w/data (1).csv', undefined, undefined, undefined, '売上'],
      ['/w/out.md', 2, undefined, undefined, undefined],
      ['/w/x.mp4', undefined, 2, undefined, undefined],
    ]);
    expect(set.groups).toEqual([{ at: 3, members: [1, 2], grid: { cols: 2, rows: 1 } }]);
  });
  it('相対パス', () => {
    expect(relativePath('/w/talk', '/w/a.png')).toBe('../a.png');
    expect(relativePath('/w', '/w/img/a.png')).toBe('img/a.png');
    expect(relativePath('/', '/a.png')).toBe('a.png');
  });
});

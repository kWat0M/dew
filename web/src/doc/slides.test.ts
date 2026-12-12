import { describe, expect, it } from 'vitest';
import { imageSize, parseSlides, planSlides } from './slides';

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
  it('<!-- dew: slide --> の印(ふつうの Markdown の表示には出ない)。ページ番号も <!-- dew: paginate --> で', () => {
    const d = parseSlides('<!-- dew: slide; paginate -->\n\n# 1\n\n---\n\n# 2')!;
    expect(d.pages).toHaveLength(2);
    expect(d.paginate).toBe(true);
    expect(d.pages[0]!.body).not.toContain('dew');
    expect(parseSlides('<!-- dew : slide -->\n# a')!.paginate).toBe(false);
    // 印は最初のページに置く
    expect(parseSlides('# a\n\n---\n\n<!-- dew: slide -->')).toBeNull();
    expect(parseSlides('<!-- slide -->\n# a')).toBeNull();
  });
  it('コードの中に書いた印は、書き方の説明なので読まない(コードの中の印も消さない)', () => {
    expect(parseSlides('# 確認\n\n先頭に `<!-- dew: slide; paginate -->` と書く\n\n---\n\n# b')).toBeNull();
    expect(parseSlides('```md\n<!-- dew: slide -->\n```\n\n---\n\n# b')).toBeNull();
    const d = parseSlides('<!-- dew: slide -->\n\n印は `<!-- dew: slide -->` と書く\n\n```\n<!-- dew: paginate -->\n```')!;
    expect(d.paginate).toBe(false);
    expect(d.pages[0]!.body).toContain('`<!-- dew: slide -->`');
    expect(d.pages[0]!.body).toContain('```\n<!-- dew: paginate -->\n```');
  });
});

describe('キャンバスに広げるページ(21.7)', () => {
  it('画像・リンクだけの行をファイルにし、残りを文章にする', () => {
    const plan = planSlides(
      [
        '<!-- dew: slide -->',
        '',
        '# 表紙',
        '',
        '---',
        '',
        '![](a.png)',
        '',
        '---',
        '',
        '## 並べる',
        '',
        '![左](a.png) ![](<b c.png>)<!-- dew: zoom 2 -->',
        '[データ](d.csv)',
        '',
        '文の中の[リンク](e.md)は文章',
        '',
        '---',
        '',
        '<!-- dew: compare; layout 2x1 -->',
        '![](x.mp4) ![](y.mp4)',
        '',
        '---',
        '',
        '![bg](bg.png)',
        '![w:300](small.png)',
        '[外](https://example.com)',
        '',
        '<!-- dew: zoom 1.15 -->',
        '```',
        '![](code.png)',
        '```',
      ].join('\n'),
    )!;
    expect(plan.pages).toHaveLength(5);
    const [cover, single, group, cmp, deco] = plan.pages;
    expect(cover!.hasText).toBe(true);
    expect(cover!.blocks).toEqual([]);
    expect(single!.hasText).toBe(false);
    expect(single!.blocks).toEqual([{ compare: false, files: [{ image: true, src: 'a.png', label: '' }] }]);
    expect(group!.page.body).toContain('## 並べる');
    expect(group!.page.body).toContain('[リンク](e.md)');
    expect(group!.page.body).not.toContain('a.png');
    expect(group!.blocks).toEqual([
      {
        compare: false,
        files: [
          { image: true, src: 'a.png', label: '左' },
          { image: true, src: 'b c.png', label: '', zoom: 2 },
          { image: false, src: 'd.csv', label: 'データ' },
        ],
      },
    ]);
    expect(cmp!.hasText).toBe(false);
    expect(cmp!.grid).toBe('2x1');
    expect(cmp!.blocks).toEqual([{ compare: true, files: [{ image: true, src: 'x.mp4', label: '' }, { image: true, src: 'y.mp4', label: '' }] }]);
    // 背景・大きさを書いた画像、外部のリンク、コードブロックの中はスライドの文章に残す
    expect(deco!.blocks).toEqual([]);
    expect(deco!.page.bgs).toHaveLength(1);
    expect(deco!.text).toContain('![bg](bg.png)');
    expect(deco!.page.body).toContain('![w:300](small.png)');
    expect(deco!.page.body).toContain('![](code.png)');
    expect(deco!.zoom).toBe(1.15);
    expect(planSlides('# ふつう\n\n![](a.png)')).toBeNull();
  });
});

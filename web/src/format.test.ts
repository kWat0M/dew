import { describe, expect, it } from 'vitest';
import { distinctNames } from './format';

describe('並べて出すファイルの名前', () => {
  it('ファイル名が違えば、ファイル名だけ', () => {
    expect(distinctNames(['/w/a/x.png', '/w/b/y.png'])).toEqual(['x.png', 'y.png']);
  });
  it('同じ名前は、違いが出る階層の親を付ける', () => {
    expect(distinctNames(['/w/a/img.png', '/w/b/img.png', '/w/c.png'])).toEqual(['a/img.png', 'b/img.png', 'c.png']);
    expect(distinctNames(['/w/a/out/img.png', '/w/b/out/img.png'])).toEqual(['a/out/img.png', 'b/out/img.png']);
  });
  it('違う階層が遠ければ、間を … で縮める', () => {
    expect(distinctNames(['/w/run1/out/png/img.png', '/w/run2/out/png/img.png'])).toEqual(['run1/…/img.png', 'run2/…/img.png']);
  });
  it('3つ以上でも、それぞれ見分けられる', () => {
    expect(distinctNames(['/w/a/x/img.png', '/w/b/x/img.png', '/w/a/y/img.png'])).toEqual(['a/x/img.png', 'b/x/img.png', 'y/img.png']);
  });
});

import { describe, expect, it } from 'vitest';
import { docScaleIndex, docZoomStep, pdfZoomStep } from './zoom';

describe('ウィンドウの表示倍率(21.2)', () => {
  it('文書は文字の大きさの段階で変える', () => {
    expect(docZoomStep(undefined, 1)).toBe(1.15);
    expect(docZoomStep(1.3, 1)).toBe(1.3);
    expect(docZoomStep(0.8, -1)).toBe(0.8);
    expect(docZoomStep(1.15, 0)).toBe(1);
    // セットに書いた段階にない倍率は、一番近い段階にする
    expect(docScaleIndex(1.2)).toBe(3);
    expect(docScaleIndex(3)).toBe(4);
  });
  it('PDF は 1.25 倍ずつ、0.25〜4 倍', () => {
    expect(pdfZoomStep(undefined, 1)).toBe(1.25);
    expect(pdfZoomStep(1, -1)).toBe(0.8);
    expect(pdfZoomStep(4, 1)).toBe(4);
    expect(pdfZoomStep(2, 0)).toBe(1);
  });
});

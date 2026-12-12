// ウィンドウの表示倍率(21.2)。ウィンドウごとの拡大・縮小(文書の文字の大きさ・PDF の倍率・画像の倍率)を、
// ノーマルモードの + / - / = とスライドモードからも使い、ウィンドウのセットに入れる

/** 文書(Markdown・テキスト・スライド)の文字の大きさの段階。既定は 1 */
export const DOC_SCALES = [0.8, 0.9, 1, 1.15, 1.3];
const DOC_DEFAULT = DOC_SCALES.indexOf(1);

/** 倍率に一番近い文字の大きさの段階 */
export function docScaleIndex(zoom = 1): number {
  let best = DOC_DEFAULT;
  DOC_SCALES.forEach((s, i) => {
    if (Math.abs(s - zoom) < Math.abs(DOC_SCALES[best]! - zoom)) best = i;
  });
  return best;
}

/** 文書の文字の大きさを1段変える(dir が 0 なら元に戻す) */
export function docZoomStep(zoom: number | undefined, dir: 1 | -1 | 0): number {
  if (dir === 0) return 1;
  return DOC_SCALES[Math.max(0, Math.min(DOC_SCALES.length - 1, docScaleIndex(zoom) + dir))]!;
}

/** PDF の倍率(幅に合わせた大きさに対する倍率) */
export const PDF_ZOOM_MIN = 0.25;
export const PDF_ZOOM_MAX = 4;
export function pdfZoomStep(zoom: number | undefined, dir: 1 | -1 | 0): number {
  if (dir === 0) return 1;
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round((zoom ?? 1) * (dir > 0 ? 1.25 : 0.8) * 1000) / 1000));
}

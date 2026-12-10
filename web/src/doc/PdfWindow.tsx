// PDF のウィンドウ(21.6)。描画は pdf.js を使う別のチャンク(PdfView)で、最初に PDF を開いたときに読み込む
import { lazy, Suspense } from 'react';
import type { OpWindow, Pager } from '../canvas/op';
import { WindowFrame, type FrameProps } from '../canvas/WindowFrame';
import { basename } from '../format';
import { ja } from '../i18n/ja';

const PdfView = lazy(() => import('./PdfView'));

type Props = FrameProps & {
  path: string;
  /** スライドモード: 1ページずつ全体を収めて出す(21.4) */
  slide: boolean;
  onOp: (w: OpWindow | null) => void;
  onPager: (p: Pager | null) => void;
};

export function PdfWindow({ path, slide, onOp, onPager, ...frame }: Props) {
  return (
    <WindowFrame {...frame} testId="pdf-window" name={basename(path)} icon="pdf">
      <Suspense fallback={<div className="doc-message">{ja.loading}</div>}>
        <PdfView path={path} slide={slide} onOp={onOp} onPager={onPager} />
      </Suspense>
    </WindowFrame>
  );
}

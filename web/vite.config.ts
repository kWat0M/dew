import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** pdf.js(21.6)が実行中に読む CMap(日本語などの文字)・標準フォント・画像の復号(wasm)・色の変換を、/pdfjs/ で出す */
const PDFJS_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];
function pdfjsAssets(): Plugin {
  const src = (d: string) => fileURLToPath(new URL(`./node_modules/pdfjs-dist/${d}`, import.meta.url));
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/pdfjs\/([a-z_]+)\/([\w.-]+)$/.exec((req.url ?? '').split('?')[0]!);
        if (!m || !PDFJS_DIRS.includes(m[1]!)) return next();
        try {
          res.end(readFileSync(join(src(m[1]!), m[2]!)));
        } catch {
          next();
        }
      });
    },
    writeBundle(opts) {
      for (const d of PDFJS_DIRS) cpSync(src(d), join(opts.dir!, 'pdfjs', d), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
  // Windows のブラウザから開くため全インターフェイスで待ち受ける。API と WebSocket は dew サーバへ転送する
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'https://localhost:8765', secure: false },
      '/ws': { target: 'wss://localhost:8765', ws: true, secure: false },
    },
  },
  test: { environment: 'jsdom' },
});

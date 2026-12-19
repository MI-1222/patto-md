import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import cloudflare from '@astrojs/cloudflare';
import tailwindcss from '@tailwindcss/vite';

/**
 * Web Worker のバンドルで、`decode-named-character-reference` を DOM を使わない実装へ向ける Vite プラグイン。
 *
 * このパッケージは `browser` 条件で DOM を使う実装 (`index.dom.js`) を選ぶが、Web Worker には `document` が無く、
 * 読み込みの時点で `ReferenceError` になる。`worker` 条件が指す実装 (`index.js`) へ置き換える。
 * 効くのは本番のビルドだけである。開発サーバー (`astro dev`) は、事前にまとめた依存を配信するため効かず、
 * Web Worker での描画は失敗して、原文の表示になる。
 *
 * @returns Vite プラグイン。
 */
function useWorkerSafeEntityDecoder() {
  return {
    name: 'use-worker-safe-entity-decoder',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source !== 'decode-named-character-reference') {
        return null;
      }
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      if (resolved?.id.endsWith('index.dom.js')) {
        return {
          ...resolved,
          id: resolved.id.replace(/index\.dom\.js$/, 'index.js'),
        };
      }
      return resolved;
    },
  };
}

/**
 * Astro 設定ファイル。
 * Cloudflare Pages/Workers 上でのエッジSSR、Reactアイランド、およびTailwind CSS v4を有効化する。
 */
export default defineConfig({
  // 静的なページ (`prerender`) の `og:url` と `og:image` は、ビルドの時点の `Astro.url` で決まる。
  // Web の正規のオリジンを、ビルド時の環境変数 `FRONTEND_ORIGIN` で渡す。未設定なら、ローカルの URL になる。
  site: process.env.FRONTEND_ORIGIN?.trim() || undefined,
  output: 'server',
  // 静的なページを `documents.html` の形で出力する。ディレクトリ形式 (`documents/index.html`) だと、
  // 資産の配信が `/documents` を `/documents/` へ 307 で転送し、往復が増えて、正規の URL も変わる。
  build: { format: 'file' },
  adapter: cloudflare({
    imageService: 'compile',
    // Vitest の Vite サーバーは HTTP サーバーを持たず、ローカルの Workers ランタイムが破棄されずに残るため、テストの実行中は起動しない。
    platformProxy: { enabled: process.env.VITEST !== 'true' },
    // 閲覧ページの殻を先に処理する入口。Astro の既定の入口を包む。
    workerEntryPoint: { path: 'src/worker.ts' },
  }),
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    worker: {
      plugins: () => [useWorkerSafeEntityDecoder()],
    },
    build: {
      rollupOptions: {
        onwarn(warning, warn) {
          // Zodパッケージ内のアノテーション位置起因によるRollup警告を抑制する。
          if (
            warning.code === 'INVALID_ANNOTATION' &&
            warning.id?.includes('zod')
          ) {
            return;
          }
          warn(warning);
        },
      },
    },
  },
});

/// <reference types="vitest/config" />
import { getViteConfig } from 'astro/config';

/**
 * Vitest の設定。
 *
 * `astro.config.mjs` の Vite の設定を引き継ぎ、`.astro` のコンポーネントと、
 * `astro:container` などの仮想モジュールをテストから読み込めるようにする。
 * Astro の設定は `PUBLIC_` の環境変数を公開するため、`.env` 系のファイルは読まない。
 * 開発者の手元の値で、既定値を検査するテストの結果が変わらないようにするためである。
 */
export default getViteConfig({
  envDir: false,
  test: {
    // `tests/` はビルドの出力を使う `node:test` のテストで、`test:dist` で実行する。
    include: ['src/**/*.test.{ts,tsx}'],
    // `vi.stubGlobal` で差し替えたグローバルを、テストごとに元へ戻す。
    unstubGlobals: true,
  },
});

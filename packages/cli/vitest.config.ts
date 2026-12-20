import { defineConfig } from 'vitest/config';

/** CLI のテストの Vitest 設定。 */
export default defineConfig({
  test: {
    // `vi.stubGlobal` で差し替えたグローバルを、テストごとに元へ戻す。
    unstubGlobals: true,
  },
});

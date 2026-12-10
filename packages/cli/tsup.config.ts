import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';
import { thirdPartyLicensesPlugin } from './scripts/third-party-licenses.ts';

/**
 * @patto-md/cli 用の tsup ビルド設定。
 *
 * Node.js 18+ 向けの ESM 単一出力として、`@patto-md/shared` を含むすべての依存をバンドルする。
 * `dist` と `bin` だけで動くため、`npm pack` の tgz を依存の取得なしにインストールできる。
 * バンドルした第三者のパッケージのライセンスは `dist/THIRD_PARTY_LICENSES.md` に、
 * patto-md 自身のライセンスはリポジトリのルートの `LICENSE` から `dist/LICENSE` に写す。
 */
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node18',
  platform: 'node',
  noExternal: [/.*/],
  clean: true,
  sourcemap: true,
  esbuildOptions(options) {
    options.metafile = true;
  },
  esbuildPlugins: [thirdPartyLicensesPlugin()],
  async onSuccess() {
    await fs.copyFile(
      fileURLToPath(new URL('../../LICENSE', import.meta.url)),
      fileURLToPath(new URL('./dist/LICENSE', import.meta.url)),
    );
  },
});

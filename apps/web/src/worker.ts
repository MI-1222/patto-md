/**
 * Worker の入口。
 *
 * Astro が生成する既定の入口を包み、閲覧ページとフォルダのページの殻の経路
 * (`handleViewerShell`、`handleFolderShell`) を先に処理する。
 * 殻で扱わない要求は、そのまま Astro へ渡す。
 *
 * @module
 */

import { createExports as createAstroExports } from '@astrojs/cloudflare/entrypoints/server.js';
import type { SSRManifest } from 'astro';
import {
  handleViewerShell,
  type ViewerShellEnv,
} from './lib/shell/viewerShellHandler';
import { handleFolderShell } from './lib/shell/folderShellHandler';

/**
 * Astro の既定の入口を包んだ入口を作る。
 *
 * @param manifest - Astro のビルドが生成するマニフェスト。
 * @returns Worker の `fetch` を持つ入口。
 */
export function createExports(manifest: SSRManifest) {
  const astro = createAstroExports(manifest);
  const astroFetch = astro.default.fetch;

  return {
    default: {
      async fetch(
        request: Parameters<typeof astroFetch>[0],
        env: Parameters<typeof astroFetch>[1] & ViewerShellEnv,
        context: Parameters<typeof astroFetch>[2],
      ) {
        const shell =
          (await handleViewerShell(request as unknown as Request, env)) ??
          (await handleFolderShell(request as unknown as Request, env));
        return shell ?? astroFetch(request, env, context);
      },
    },
  };
}

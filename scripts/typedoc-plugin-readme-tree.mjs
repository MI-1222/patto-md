/**
 * ディレクトリの README の表示名から、先頭の `src/` を外す TypeDoc のプラグイン。
 *
 * 表示名は、取り込む README に共通する親ディレクトリを起点に決まる。`src/` の外にも
 * README があるパッケージでは起点がパッケージの直下になり、README のツリーだけに
 * `src` の階層ができて、モジュールのツリーと分かれる。
 *
 * @module
 */

import { Converter } from 'typedoc';

/**
 * TypeDoc がプラグインの読み込み時に呼ぶ関数。
 *
 * @param {import('typedoc').Application} app - TypeDoc のアプリケーション。
 */
export function load(app) {
  app.converter.on(Converter.EVENT_CREATE_DOCUMENT, (_context, document) => {
    document.name = document.name.replace(/^src\//, '');
  });
}

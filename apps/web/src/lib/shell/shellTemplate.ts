/**
 * 閲覧ページの殻 (静的な HTML) に、文書ごとの OGP のメタタグを差し込む処理。
 *
 * 殻はビルド時に作られ、題名や画像の位置に、文書によらない目印の文字列 (`SHELL_TOKENS`) を入れてある。
 * Worker は、文書のメタデータから決めた値で、目印を置き換えて返す。
 * Astro で描画せず、文字列の置き換えだけで済ませるため、CPU 時間は小さい。
 *
 * @module
 */

import type { OgpMetadata } from '../ogp';

/** 殻に入れる目印を使うホスト名。実在しない名前にして、置き換え漏れが本物の URL と取り違えられないようにする。 */
const SHELL_HOST = 'https://patto-shell.invalid';

/** 殻のメタタグに入れる目印の文字列。 */
export const SHELL_TOKENS = {
  title: '__PATTO_SHELL_TITLE__',
  description: '__PATTO_SHELL_DESCRIPTION__',
  imageUrl: `${SHELL_HOST}/__PATTO_SHELL_IMAGE__`,
  canonicalUrl: `${SHELL_HOST}/__PATTO_SHELL_CANONICAL__`,
  cardType: '__PATTO_SHELL_CARD__',
  publishedTime: '__PATTO_SHELL_PUBLISHED__',
  modifiedTime: '__PATTO_SHELL_MODIFIED__',
} as const;

/** 殻が既定で持つ、検索エンジンの巡回を拒むタグ。文書が公開で、巡回してよい場合は取り除く。 */
const ROBOTS_NOINDEX_PATTERN =
  /<meta\s+name="robots"\s+content="noindex, nofollow"\s*\/?>/;

/**
 * 公開と更新の日時のタグを見つける正規表現を作る。
 * 日時が無い文書では、値が空のタグを出さず、タグごと取り除く (従来の SSR と同じ)。
 *
 * @param property - タグの `property` の値。
 * @param token - タグの `content` に入っている目印。
 * @returns 目印を持つタグに一致する正規表現。
 */
function createArticleTimePattern(property: string, token: string): RegExp {
  return new RegExp(
    `<meta\\s+property="${property}"\\s+content="${token}"\\s*/?>`,
  );
}

/** 公開の日時のタグ。 */
const PUBLISHED_TAG_PATTERN = createArticleTimePattern(
  'article:published_time',
  SHELL_TOKENS.publishedTime,
);

/** 更新の日時のタグ。 */
const MODIFIED_TAG_PATTERN = createArticleTimePattern(
  'article:modified_time',
  SHELL_TOKENS.modifiedTime,
);

/** 目印を見つける正規表現。長い目印から先に並べ、短い目印が長い目印の一部に一致しないようにする。 */
const TOKEN_PATTERN = new RegExp(
  Object.values(SHELL_TOKENS)
    .toSorted((a, b) => b.length - a.length)
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|'),
  'g',
);

/** 殻を組み立てるときの追加の指定。 */
export interface BuildShellHtmlOptions {
  /** 実行時の API のベース URL。指定すると、ブラウザの API の接続先として埋め込む。 */
  apiBaseUrl?: string;
}

/**
 * HTML の属性と本文に入れる文字列をエスケープする。
 *
 * @param value - 元の文字列。
 * @returns エスケープ後の文字列。
 */
export function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * 殻の目印を、文書の OGP のメタデータで置き換える。
 *
 * - 公開で巡回してよい文書は、殻が持つ `noindex` のタグを取り除く。
 * - 公開や更新の日時が無い場合、その `article:*` のタグを取り除く。
 * - API のベース URL を指定すると、ブラウザの API の接続先を上書きする。
 *
 * @param template - ビルドで作った殻の HTML。
 * @param ogp - 文書の OGP のメタデータ。
 * @param options - 追加の指定。
 * @returns 文書ごとのメタタグを持つ HTML。
 */
export function buildShellHtml(
  template: string,
  ogp: OgpMetadata,
  options: BuildShellHtmlOptions = {},
): string {
  const values = new Map<string, string>([
    [SHELL_TOKENS.title, ogp.title],
    [SHELL_TOKENS.description, ogp.description],
    [SHELL_TOKENS.imageUrl, ogp.imageUrl],
    [SHELL_TOKENS.canonicalUrl, ogp.canonicalUrl],
    [SHELL_TOKENS.cardType, ogp.cardType],
    [SHELL_TOKENS.publishedTime, ogp.publishedTime ?? ''],
    [SHELL_TOKENS.modifiedTime, ogp.modifiedTime ?? ''],
  ]);

  let html = template;
  if (!ogp.publishedTime) {
    html = html.replace(PUBLISHED_TAG_PATTERN, '');
  }
  if (!ogp.modifiedTime) {
    html = html.replace(MODIFIED_TAG_PATTERN, '');
  }
  html = html.replace(TOKEN_PATTERN, (token) =>
    escapeHtmlText(values.get(token) ?? ''),
  );

  if (!ogp.noindex) {
    html = html.replace(ROBOTS_NOINDEX_PATTERN, '');
  }

  if (options.apiBaseUrl) {
    // `</script>` で閉じられないよう、`<` をエスケープして、文字列として埋め込む。
    const encoded = JSON.stringify(options.apiBaseUrl).replaceAll(
      '<',
      '\\u003c',
    );
    html = html.replace(
      '</head>',
      () => `<script>window.__PATTO_API_URL__=${encoded};</script></head>`,
    );
  }

  return html;
}

/**
 * MCP の入力と一覧の取得に関する制約値。
 *
 * @module
 */

/** MCP の 1 回の要求で渡せる添付画像の最大件数。 */
export const MAX_MCP_IMAGES_PER_REQUEST = 10;

/**
 * MCP で受け付ける Markdown 本文の最大サイズ(UTF-8 のバイト数、1 MiB)。
 *
 * MCP の本文は JSON に埋め込んで Workers が受け取るため、直接アップロードする経路の上限より小さい。
 * 入力の本文に加え、画像パスを配信 URL に置換して保存する本文にも適用する。
 * MCP で保存した本文は、そのまま `update_document` に渡せる大きさになる。
 */
export const MAX_MCP_CONTENT_BYTES = 1024 * 1024;

/** MCP の一覧の取得 (`list_documents`、`list_folders`) の、1 ページあたりの既定の件数。 */
export const MCP_LIST_DEFAULT_LIMIT = 20;

/** MCP の一覧の取得の、1 ページあたりの最大件数。 */
export const MCP_LIST_MAX_LIMIT = 50;

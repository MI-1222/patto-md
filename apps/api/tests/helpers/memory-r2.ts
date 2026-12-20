/**
 * テスト用の R2 の代用品。
 *
 * キーごとの本文をメモリ上の `Map` に持つ。R2 の `head`、`get`、`put`、`delete` だけを持ち、
 * `put` と `delete` を受けたキーを記録する。保存の有無を、最終状態ではなく呼び出しで検査するためである。
 * 操作の前に割り込むフックと、操作を失敗させるフックを持つ。
 */

/** `head` が返す、実体の大きさと `Content-Type`。 */
export interface MemoryR2ObjectInfo {
  /** 実体の大きさ (バイト)。 */
  size: number;
  /** 実体の `Content-Type`。 */
  contentType: string;
}

/** 操作の前に割り込むフックと、操作を失敗させるフック。テストの途中で差し替えられる。 */
export interface MemoryR2Hooks {
  /** `head` の直前に呼ぶ。 */
  beforeHead?: (key: string) => void;

  /** `get` の直前に呼ぶ。 */
  beforeGet?: (key: string) => void;

  /** `put` の直前に呼ぶ。待つ関数を渡すと、保存を遅らせられる。 */
  beforePut?: (key: string) => void | Promise<void>;

  /** `delete` の直前に呼ぶ。待つ関数を渡すと、削除を遅らせられる。 */
  beforeDelete?: (key: string) => void | Promise<void>;

  /** 真を返すキーの `get` を、読み取りに失敗した例外にする。 */
  failGet?: (key: string) => boolean;

  /** 真を返すキーの `put` を、保存せずに例外にする。 */
  failPut?: (key: string) => boolean;

  /** 真を返すキーの `delete` を、削除せずに例外にする。 */
  failDelete?: (key: string) => boolean;
}

/** `createMemoryR2` に渡す設定。 */
export interface MemoryR2Options {
  /**
   * `head` が返す実体の情報を決める。
   * 省略した場合は、本文の UTF-8 のバイト数と、拡張子から推測した `Content-Type` (`.md` は Markdown、それ以外は PNG) を返す。
   */
  describeObject?: (key: string, body: string) => MemoryR2ObjectInfo;

  /**
   * フックの置き場。省略した場合は、空のものを作る。
   * 別の割り込みの一覧と同じ場所にまとめたい場合は、そのオブジェクトを渡す。
   */
  hooks?: MemoryR2Hooks;
}

/** `createMemoryR2` が返す、R2 の代用品と、検査に使う記録。 */
export interface MemoryR2 {
  /** キーごとの本文。テストの準備と確認に直接使う。 */
  store: Map<string, string>;

  /** `put` を受けたキー。保存を断られたキーも含む。 */
  putKeys: string[];

  /** `delete` を受けたキー。削除を断られたキーも含む。 */
  deletedKeys: string[];

  /** 操作の前に割り込むフックと、操作を失敗させるフック。 */
  hooks: MemoryR2Hooks;

  head: (key: string) => Promise<{
    key: string;
    size: number;
    httpMetadata: { contentType: string };
  } | null>;
  get: (key: string) => Promise<{
    key: string;
    body: string;
    size: number;
    httpMetadata: { contentType: string };
    customMetadata: Record<string, string>;
    text: () => Promise<string>;
  } | null>;
  put: (
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
  ) => Promise<{ key: string }>;
  delete: (key: string) => Promise<void>;
}

/** 本文として受け取った値を、文字列にする。 */
function toText(value: string | ArrayBuffer | ArrayBufferView): string {
  return typeof value === 'string' ? value : new TextDecoder().decode(value);
}

/** キーの拡張子から、`Content-Type` を推測する。 */
function guessContentType(key: string): string {
  return key.endsWith('.md') ? 'text/markdown' : 'image/png';
}

/**
 * メモリ上の R2 の代用品を作る。
 *
 * @param options - `head` が返す実体の情報の決め方と、フックの置き場。
 * @returns R2 の代用品。`env.BUCKET` に渡せる。
 */
export function createMemoryR2(options: MemoryR2Options = {}): MemoryR2 {
  const store = new Map<string, string>();
  const putKeys: string[] = [];
  const deletedKeys: string[] = [];
  const hooks: MemoryR2Hooks = options.hooks ?? {};

  const describe = (key: string, body: string): MemoryR2ObjectInfo =>
    options.describeObject?.(key, body) ?? {
      size: Buffer.byteLength(body),
      contentType: guessContentType(key),
    };

  return {
    store,
    putKeys,
    deletedKeys,
    hooks,
    async head(key) {
      hooks.beforeHead?.(key);
      const body = store.get(key);
      if (body === undefined) {
        return null;
      }
      const info = describe(key, body);
      return {
        key,
        size: info.size,
        httpMetadata: { contentType: info.contentType },
      };
    },
    async get(key) {
      hooks.beforeGet?.(key);
      if (hooks.failGet?.(key)) {
        throw new Error('R2 の読み取りの失敗: テストで注入');
      }
      const body = store.get(key);
      if (body === undefined) {
        return null;
      }
      const info = describe(key, body);
      return {
        key,
        body,
        size: info.size,
        httpMetadata: { contentType: info.contentType },
        customMetadata: {},
        text: async () => body,
      };
    },
    async put(key, value) {
      putKeys.push(key);
      await hooks.beforePut?.(key);
      if (hooks.failPut?.(key)) {
        throw new Error('R2 の保存の失敗: テストで注入');
      }
      store.set(key, toText(value));
      return { key };
    },
    async delete(key) {
      deletedKeys.push(key);
      await hooks.beforeDelete?.(key);
      if (hooks.failDelete?.(key)) {
        throw new Error('R2 の削除の失敗: テストで注入');
      }
      store.delete(key);
    },
  };
}

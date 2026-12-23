import type {
  AllowedImageMimeType,
  DocumentVisibility,
  ExpirationPreset,
} from '@patto-md/shared';

/** CLI設定ファイルに保存されるデータ構造の定義。 */
export interface CliConfigData {
  /** 保存されたパーソナルアクセストークン(PAT)。 */
  token?: string;
  /** 既定のAPIサーバー接続先URL。 */
  apiUrl?: string;
  /** 既定のフロントエンド接続先URL。 */
  frontendUrl?: string;
}

/** `publish` コマンドの実行オプション定義。 */
export interface PublishCommandOptions {
  /** ドキュメントタイトル。未指定時は本文の最初の見出しの行、またはファイル名から自動抽出する。 */
  title?: string;
  /** 有効期限プリセット(`'1day' | '7days' | '30days' | 'never'`)。既定値は `'7days'`。 */
  expiration?: ExpirationPreset;
  /** ドキュメントの公開範囲(`'public' | 'unlisted' | 'protected'`)。既定値は `'unlisted'`。 */
  visibility?: DocumentVisibility;
  /** パスコード保護時の暗証番号(8〜32文字)。 */
  passcode?: string;
  /** ワンタイムで指定するパーソナルアクセストークン(PAT)。 */
  token?: string;
  /** 投稿先のフォルダ。slug、別名、またはフォルダのページの URL。繰り返して指定した場合は配列で届き、エラーにする。 */
  folder?: string | string[];
  /** 文書に付けるタグ。`--tag` の繰り返しと、カンマ・空白区切りの両方を受け付ける。 */
  tag?: string | string[];
  /** 接続先APIベースURL。 */
  apiUrl?: string;
  /** 公開URL生成用フロントエンドベースURL。 */
  frontendUrl?: string;
  /** クリップボードへの自動コピーを有効にするかどうか(既定値は `true`)。 */
  copy?: boolean;
  /** 参照先画像が存在しない場合でもスキップして公開を継続するかどうか。 */
  allowMissing?: boolean;
  /** `allowMissing` のエイリアス。 */
  allowIncomplete?: boolean;
  /** 画像の読み込みを許可するディレクトリ。未指定時は Markdown ファイルのあるディレクトリ。 */
  root?: string;
}

/** `login` コマンドの実行オプション定義。 */
export interface LoginCommandOptions {
  /** コマンドライン引数で直接渡すパーソナルアクセストークン(PAT)。 */
  token?: string;
  /** 設定するAPIサーバー接続先URL。 */
  apiUrl?: string;
  /** 設定するフロントエンド接続先URL。 */
  frontendUrl?: string;
}

/** `whoami` コマンドの実行オプション定義。 */
export interface WhoamiCommandOptions {
  /** ワンタイムで指定するパーソナルアクセストークン(PAT)。 */
  token?: string;
  /** 接続先APIベースURL。 */
  apiUrl?: string;
}

/** ローカルで検出された画像アセット情報の定義。 */
export interface LocalAssetItem {
  /** Markdown本文内の元の参照パス(代表値)。 */
  originalPath: string;
  /** Markdown本文内で同一の実体ファイルを参照しているすべての元のパス一覧。 */
  originalPaths: string[];
  /** ローカルファイルシステム上の絶対パス。 */
  absolutePath: string;
  /** ファイル名。 */
  fileName: string;
  /** ファイルサイズ(バイト単位)。 */
  size: number;
  /** 判定されたMIMEタイプ。 */
  mimeType: AllowedImageMimeType;
  /** ファイル実体バッファ。 */
  buffer: Buffer;
}

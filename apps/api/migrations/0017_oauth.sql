-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- Remote MCP の OAuth 認可で使うテーブル。
-- Client Secret、認可コード、リフレッシュトークンは、SHA-256 のハッシュだけを保存する。
-- 期限 (`expires_at`) は文字列のまま比較するため、`Date#toISOString` の書式でだけ書く。

-- 利用者が画面で発行する OAuth クライアント。`id` は `client_id` として外部へ渡す公開値。
CREATE TABLE IF NOT EXISTS oauth_clients (
    id TEXT NOT NULL PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 利用者単位の一覧と、件数の上限の確認用。
CREATE INDEX IF NOT EXISTS idx_oauth_clients_user ON oauth_clients(user_id);

-- 認可コード。`used_at` が入ったコードは使えない。
CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
    code_hash TEXT NOT NULL PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    scopes TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- クライアントの削除の連動と、クライアント単位の期限切れの削除用。
CREATE INDEX IF NOT EXISTS idx_oauth_codes_client
    ON oauth_authorization_codes(client_id, expires_at);

-- 利用者の許可。1 件の許可につき 1 行で、許可した権限とリフレッシュトークンを持つ。
-- `authorization_code_hash` は交換に使った認可コードのハッシュで、コードの再利用を検知したときに許可を取り消すために使う。
-- コードの行は期限切れで消すため、外部キーは張らない。
CREATE TABLE IF NOT EXISTS oauth_grants (
    id TEXT NOT NULL PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    scopes TEXT NOT NULL,
    refresh_token_hash TEXT NOT NULL,
    authorization_code_hash TEXT NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- リフレッシュトークンの照合用の UNIQUE インデックス。
CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_grants_refresh_token
    ON oauth_grants(refresh_token_hash);

-- 認可コードからの許可の特定用。UNIQUE で、1 つのコードからの許可を 1 件にする。
CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_grants_authorization_code
    ON oauth_grants(authorization_code_hash);

-- クライアントの削除の連動と、クライアント単位の期限切れの削除用。
CREATE INDEX IF NOT EXISTS idx_oauth_grants_client
    ON oauth_grants(client_id, expires_at);

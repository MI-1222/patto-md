-- ユーザーのプロフィール (同時編集で他の参加者に見せる表示名)。
-- ユーザーは `provider:providerUserId` の文字列で識別する (user_api_tokens と同じ)。
-- 未設定のユーザーは行を持たない。
CREATE TABLE IF NOT EXISTS user_profiles (
    user_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    -- ISO 8601 (`Date#toISOString` の書式)。
    updated_at TEXT NOT NULL
);

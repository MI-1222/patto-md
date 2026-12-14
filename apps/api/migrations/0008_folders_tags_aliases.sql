-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- フォルダ本体のテーブル。URL は /f/<slug> で、slug は小文字に限る。
-- 所有者が無い行は、匿名で作られたフォルダを表し、edit_token_hash で管理する。
-- slug の大文字小文字の区別による重複を防ぐため、小文字であることを DB 側でも検査する。
-- visibility と accept_submissions は、新しい表なので DB 側でも値を制限する。
CREATE TABLE IF NOT EXISTS folders (
    id TEXT NOT NULL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE CHECK (slug = lower(slug)),
    title TEXT NOT NULL,
    description TEXT,
    owner_user_id TEXT,
    owner_provider TEXT,
    visibility TEXT NOT NULL DEFAULT 'public'
        CHECK (visibility IN ('public', 'unlisted', 'protected')),
    passcode_hash TEXT,
    accept_submissions INTEGER NOT NULL DEFAULT 0
        CHECK (accept_submissions IN (0, 1)),
    edit_token_hash TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 所有フォルダの一覧と、所有者ごとの集計のためのインデックス。
CREATE INDEX IF NOT EXISTS idx_folders_owner ON folders(owner_provider, owner_user_id);

-- フォルダの別名。別名は folders.slug へ解決し、正規の URL へ誘導するために使う。
-- 別名どうしの重複は主キーで防ぎ、folders.slug との重複は下のトリガーで防ぐ。
CREATE TABLE IF NOT EXISTS folder_aliases (
    alias_slug TEXT NOT NULL PRIMARY KEY CHECK (alias_slug = lower(alias_slug)),
    folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- フォルダごとの別名を引くためのインデックス。
CREATE INDEX IF NOT EXISTS idx_folder_aliases_folder ON folder_aliases(folder_id);

-- 別名と同じ slug のフォルダは作れず、改名もできない。
CREATE TRIGGER IF NOT EXISTS trg_folders_slug_not_alias_insert
BEFORE INSERT ON folders
WHEN EXISTS (SELECT 1 FROM folder_aliases WHERE alias_slug = NEW.slug)
BEGIN
    SELECT RAISE(ABORT, 'slug conflicts with an existing folder alias');
END;

CREATE TRIGGER IF NOT EXISTS trg_folders_slug_not_alias_update
BEFORE UPDATE OF slug ON folders
WHEN EXISTS (SELECT 1 FROM folder_aliases WHERE alias_slug = NEW.slug)
BEGIN
    SELECT RAISE(ABORT, 'slug conflicts with an existing folder alias');
END;

-- フォルダの slug と同じ別名は登録できず、変更もできない。
CREATE TRIGGER IF NOT EXISTS trg_folder_aliases_not_slug_insert
BEFORE INSERT ON folder_aliases
WHEN EXISTS (SELECT 1 FROM folders WHERE slug = NEW.alias_slug)
BEGIN
    SELECT RAISE(ABORT, 'alias conflicts with an existing folder slug');
END;

CREATE TRIGGER IF NOT EXISTS trg_folder_aliases_not_slug_update
BEFORE UPDATE OF alias_slug ON folder_aliases
WHEN EXISTS (SELECT 1 FROM folders WHERE slug = NEW.alias_slug)
BEGIN
    SELECT RAISE(ABORT, 'alias conflicts with an existing folder slug');
END;

-- 文書のタグ。同じ文書に同じタグは 1 つだけ付けられる。
-- doc_created_at は、文書の作成日時の写しである。タグを軸に、文書を新しい順に先頭から読むための列で、
-- 下の索引と合わせて、タグから文書を新しい順に読む問い合わせの土台になる。
-- 索引は文書の公開状態を持たないため、非公開の文書の行は、読みながら飛ばす。
-- 写しがずれないよう、文書の作成日時との一致を下のトリガーで検査し、文書の作成日時の変更を拒否する。
CREATE TABLE IF NOT EXISTS document_tags (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    doc_created_at TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (document_id, tag)
);

-- タグから文書を新しい順に引くためのインデックス。
CREATE INDEX IF NOT EXISTS idx_document_tags_tag
    ON document_tags(tag, doc_created_at DESC, document_id);

-- 写しが、文書の作成日時と一致しないタグは挿入できない。
CREATE TRIGGER IF NOT EXISTS trg_document_tags_created_at_insert
BEFORE INSERT ON document_tags
WHEN NEW.doc_created_at IS NOT (SELECT created_at FROM documents WHERE id = NEW.document_id)
BEGIN
    SELECT RAISE(ABORT, 'doc_created_at does not match documents.created_at');
END;

-- 写しや文書の ID を、文書の作成日時と一致しない値へ更新することもできない。
CREATE TRIGGER IF NOT EXISTS trg_document_tags_created_at_update
BEFORE UPDATE OF document_id, doc_created_at ON document_tags
WHEN NEW.doc_created_at IS NOT (SELECT created_at FROM documents WHERE id = NEW.document_id)
BEGIN
    SELECT RAISE(ABORT, 'doc_created_at does not match documents.created_at');
END;

-- 文書の作成日時は変更できない (タグの写しがずれるため)。
CREATE TRIGGER IF NOT EXISTS trg_documents_created_at_immutable
BEFORE UPDATE OF created_at ON documents
WHEN NEW.created_at IS NOT OLD.created_at
BEGIN
    SELECT RAISE(ABORT, 'documents.created_at is immutable');
END;

-- 文書が所属するフォルダ (1 文書につき最大 1 つ)。既存の文書は、どのフォルダにも属さない。
-- フォルダを消すと、保護を引き継いでいた文書が公開されてしまうため、文書が残る間はフォルダを消せない。
ALTER TABLE documents ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE RESTRICT;

-- フォルダ内の文書を新着順に引くためのインデックス。大半の文書はフォルダに属さないため、所属する行だけを対象にする。
CREATE INDEX IF NOT EXISTS idx_documents_folder ON documents(folder_id, created_at) WHERE folder_id IS NOT NULL;

-- 公開一覧 (GET /api/documents) が、作成日時の新しい順に先頭だけを読めるようにする索引。
-- 公開一覧の条件 (status = 'published' かつ visibility = 'public') に合う文書だけを対象にする部分索引で、
-- 同じ条件の問い合わせでだけ使われる。有効期限とフォルダの条件は、索引の順に読みながら検査する。
-- 作成日時が同じ文書の順を固定するため、文書の ID も索引に含める。
CREATE INDEX IF NOT EXISTS idx_documents_public_feed
    ON documents(created_at DESC, id)
    WHERE status = 'published' AND visibility = 'public';

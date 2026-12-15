-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- フォルダ本体のテーブル。URL は /f/<slug> で、slug は小文字に限る。
-- 所有者が無い行は、匿名で作られたフォルダを表し、edit_token_hash で管理する。
-- slug の大文字小文字の区別による重複を防ぐため、小文字であることを DB 側でも検査する。
-- visibility と accept_submissions は、新しい表なので DB 側でも値を制限する。
--
-- フォルダは階層を持てる。親 (parent_id) は、文書も子も無い場合に限って削除できる。
-- 読み取りの多い経路 (一覧の除外、添付の配信) が祖先をたどらずに済むよう、
-- 経路 (path)、深さ (depth)、継承の結果 (effective_visibility、access_root_id) を行に持たせる。
-- これらは、移動や公開範囲の変更のときに、部分木をまとめて書き換えて保つ。
CREATE TABLE IF NOT EXISTS folders (
    id TEXT NOT NULL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE CHECK (slug = lower(slug)),
    title TEXT NOT NULL,
    description TEXT,
    owner_user_id TEXT,
    owner_provider TEXT,

    -- 親のフォルダ。最上位のフォルダは NULL。
    parent_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,
    -- 祖先から自分までの ID を '/' で囲んでつないだ経路。例: '/rootid/childid/'。
    -- 子孫は、この列の範囲検索 (path >= '/a/b/' AND path < '/a/b0') で引く。
    path TEXT NOT NULL UNIQUE,
    -- 最上位を 0 とする深さ。上限は 10 段 (0 から 9)。
    depth INTEGER NOT NULL CHECK (depth >= 0 AND depth < 10),

    -- 自分に設定した公開範囲。
    visibility TEXT NOT NULL DEFAULT 'public'
        CHECK (visibility IN ('public', 'unlisted', 'protected')),
    -- 祖先と自分の公開範囲のうち、最も厳しいもの (public、unlisted、protected の順に厳しい)。
    -- 既定値は置かない。子の行で書き忘れると、黙って公開扱いになるため。
    effective_visibility TEXT NOT NULL
        CHECK (effective_visibility IN ('public', 'unlisted', 'protected')),
    -- パスコードを照合するフォルダ。自分を含め、最も近い保護されたフォルダを指す。保護されていなければ NULL。
    access_root_id TEXT REFERENCES folders(id),
    passcode_hash TEXT,

    -- 部分木の文書で使えるタグの種類の上限。NULL は既定の 200 件。管理者は、これより下げられるが上げられない。
    tag_limit INTEGER CHECK (tag_limit IS NULL OR (tag_limit >= 0 AND tag_limit <= 200)),

    accept_submissions INTEGER NOT NULL DEFAULT 0
        CHECK (accept_submissions IN (0, 1)),
    edit_token_hash TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- 匿名のフォルダは階層を持てない。親を持つフォルダは、所有者を持つ。
    CHECK (parent_id IS NULL OR owner_user_id IS NOT NULL),
    -- 最上位のフォルダは、経路、深さ、継承の結果が自分だけで決まる。
    CHECK (parent_id IS NOT NULL OR (path = '/' || id || '/' AND depth = 0)),
    CHECK (parent_id IS NOT NULL OR effective_visibility = visibility),
    CHECK (parent_id IS NOT NULL OR access_root_id IS (CASE WHEN visibility = 'protected' THEN id END)),
    CHECK (parent_id IS NULL OR depth > 0),
    -- 深さは、経路の区切りの数と一致する。
    CHECK (depth = length(path) - length(replace(path, '/', '')) - 2),
    -- 実効の公開範囲は、自分の公開範囲より緩くならない。
    CHECK (
        (CASE effective_visibility WHEN 'protected' THEN 2 WHEN 'unlisted' THEN 1 ELSE 0 END)
        >= (CASE visibility WHEN 'protected' THEN 2 WHEN 'unlisted' THEN 1 ELSE 0 END)
    ),
    -- 実効の公開範囲が保護のときだけ、パスコードを照合するフォルダがある。
    CHECK ((effective_visibility = 'protected') = (access_root_id IS NOT NULL)),
    -- 自分が保護されていれば、パスコードの照合は自分で行う。保護されていなければ、自分は境界にならない。
    CHECK (visibility <> 'protected' OR access_root_id = id),
    CHECK (visibility = 'protected' OR access_root_id IS NOT id),
    -- 自分を親にはできない。経路は、自分の ID を区切りで囲んだ形で終わる。
    CHECK (parent_id IS NOT id),
    CHECK (substr(path, length(path) - length(id) - 1) = '/' || id || '/')
);

-- 所有フォルダの一覧と、所有者ごとの集計のためのインデックス。
CREATE INDEX IF NOT EXISTS idx_folders_owner ON folders(owner_provider, owner_user_id);

-- 子フォルダを名前の順に引くためのインデックス。
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id, title);

-- パスコードの境界を参照する行を引くためのインデックス。
-- 外部キーの検査 (フォルダの削除) が、全件を読まずに済む。保護された行 (自分か祖先が保護) だけが対象である。
CREATE INDEX IF NOT EXISTS idx_folders_access_root
    ON folders(access_root_id) WHERE access_root_id IS NOT NULL;

-- 親と子の所有者は同じでなければならない。匿名のフォルダ (所有者の無いフォルダ) は、親にも子にもなれない。
-- CHECK は他の行を参照できないため、トリガーで検査する。
CREATE TRIGGER IF NOT EXISTS trg_folders_parent_owner_insert
BEFORE INSERT ON folders
WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM folders p
    WHERE p.id = NEW.parent_id
      AND p.owner_user_id = NEW.owner_user_id
      AND p.owner_provider = NEW.owner_provider
)
BEGIN
    SELECT RAISE(ABORT, 'parent folder must have the same owner');
END;

-- 子を持つフォルダの所有者は、変更できない。
CREATE TRIGGER IF NOT EXISTS trg_folders_owner_with_children_update
BEFORE UPDATE OF owner_user_id, owner_provider ON folders
WHEN (NEW.owner_user_id IS NOT OLD.owner_user_id OR NEW.owner_provider IS NOT OLD.owner_provider)
    AND EXISTS (SELECT 1 FROM folders c WHERE c.parent_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'folder with children cannot change owner');
END;

CREATE TRIGGER IF NOT EXISTS trg_folders_parent_owner_update
BEFORE UPDATE OF parent_id, owner_user_id, owner_provider ON folders
WHEN NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM folders p
    WHERE p.id = NEW.parent_id
      AND p.owner_user_id = NEW.owner_user_id
      AND p.owner_provider = NEW.owner_provider
)
BEGIN
    SELECT RAISE(ABORT, 'parent folder must have the same owner');
END;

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

-- 祖先をたどる表。folder_id のフォルダと、その祖先 (自分を含む) の組を返す。
-- 経路の列は接頭辞の検索に索引を使えないため、親をたどって主キーで引く。階層は 10 段までなので、結合の段数は固定である。
-- トリガーの中では再帰の問い合わせを使えないため、ビューにして共有する。
CREATE VIEW IF NOT EXISTS folder_ancestors (folder_id, ancestor_id) AS
SELECT f0.id, x.id
FROM folders f0
LEFT JOIN folders f1 ON f1.id = f0.parent_id
LEFT JOIN folders f2 ON f2.id = f1.parent_id
LEFT JOIN folders f3 ON f3.id = f2.parent_id
LEFT JOIN folders f4 ON f4.id = f3.parent_id
LEFT JOIN folders f5 ON f5.id = f4.parent_id
LEFT JOIN folders f6 ON f6.id = f5.parent_id
LEFT JOIN folders f7 ON f7.id = f6.parent_id
LEFT JOIN folders f8 ON f8.id = f7.parent_id
LEFT JOIN folders f9 ON f9.id = f8.parent_id
JOIN folders x ON x.id IN (f0.id, f1.id, f2.id, f3.id, f4.id, f5.id, f6.id, f7.id, f8.id, f9.id);

-- フォルダごとのタグの種類の上限。部分木 (子孫のフォルダを含む) の文書で使われるタグの種類を数える。
-- 削除済みの文書は数えない。期限切れで猶予期間内の文書は、削除されるまで数える。
-- 文書のフォルダの祖先 (自分を含む) のどれかで上限を超えるときだけ断る。すでに使われているタグは種類を増やさないため断らない。
-- 上限を今の種類の数より下げても、今のタグは残る。新しい種類のタグだけを断る。
-- 検査は DB 側で行うため、同時の要求でも上限を超えない。
-- 部分木の文書は、フォルダの経路の範囲検索から、フォルダ、文書、タグの順にたどる。全体のタグの行を走査しないよう、結合の順を固定している。

-- 文書へタグを付けるとき、祖先のどれかの部分木で、新しい種類になり、かつ上限に達している場合は断る。
CREATE TRIGGER IF NOT EXISTS trg_document_tags_folder_limit
BEFORE INSERT ON document_tags
WHEN EXISTS (
    SELECT 1
    FROM documents d
    JOIN folder_ancestors fa ON fa.folder_id = d.folder_id
    JOIN folders a ON a.id = fa.ancestor_id
    WHERE d.id = NEW.document_id AND d.status != 'deleted'
      AND NOT EXISTS (
                SELECT 1
                FROM folders sf1 CROSS JOIN documents d1 CROSS JOIN document_tags t1
                WHERE sf1.path >= a.path AND sf1.path < substr(a.path, 1, length(a.path) - 1) || '0'
                  AND d1.folder_id = sf1.id AND d1.status != 'deleted'
                  AND t1.document_id = d1.id AND t1.tag = NEW.tag
              )
      AND (
            SELECT COUNT(DISTINCT t2.tag)
            FROM folders sf2 CROSS JOIN documents d2 CROSS JOIN document_tags t2
            WHERE sf2.path >= a.path AND sf2.path < substr(a.path, 1, length(a.path) - 1) || '0'
              AND d2.folder_id = sf2.id AND d2.status != 'deleted'
              AND t2.document_id = d2.id
          ) >= COALESCE(a.tag_limit, 200)
)
BEGIN
    SELECT RAISE(ABORT, 'folder tag limit exceeded');
END;

-- 文書を別のフォルダへ移すとき、新しく部分木に入る祖先ごとに、文書のタグが増やす種類の数を含めて上限を検査する。
-- 移す前から同じ祖先の部分木にある場合は、種類が増えないため検査しない。
CREATE TRIGGER IF NOT EXISTS trg_documents_folder_tag_limit
BEFORE UPDATE OF folder_id ON documents
WHEN NEW.folder_id IS NOT NULL AND NEW.folder_id IS NOT OLD.folder_id AND NEW.status != 'deleted'
    AND EXISTS (
        SELECT 1
        FROM folder_ancestors fa
        JOIN folders a ON a.id = fa.ancestor_id
        WHERE fa.folder_id = NEW.folder_id
          AND (OLD.folder_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM folder_ancestors o
            WHERE o.folder_id = OLD.folder_id AND o.ancestor_id = a.id
          ))
          AND (
            SELECT COUNT(DISTINCT dt.tag) FROM document_tags dt
            WHERE dt.document_id = NEW.id AND NOT EXISTS (
                SELECT 1
                FROM folders sf5 CROSS JOIN documents d5 CROSS JOIN document_tags t5
                WHERE sf5.path >= a.path AND sf5.path < substr(a.path, 1, length(a.path) - 1) || '0'
                  AND d5.folder_id = sf5.id AND d5.status != 'deleted'
                  AND t5.document_id = d5.id AND t5.tag = dt.tag
              )
          ) > 0
          AND (
            SELECT COUNT(DISTINCT t2.tag)
            FROM folders sf2 CROSS JOIN documents d2 CROSS JOIN document_tags t2
            WHERE sf2.path >= a.path AND sf2.path < substr(a.path, 1, length(a.path) - 1) || '0'
              AND d2.folder_id = sf2.id AND d2.status != 'deleted'
              AND t2.document_id = d2.id
          ) + (
            SELECT COUNT(DISTINCT dt.tag) FROM document_tags dt
            WHERE dt.document_id = NEW.id AND NOT EXISTS (
                SELECT 1
                FROM folders sf5 CROSS JOIN documents d5 CROSS JOIN document_tags t5
                WHERE sf5.path >= a.path AND sf5.path < substr(a.path, 1, length(a.path) - 1) || '0'
                  AND d5.folder_id = sf5.id AND d5.status != 'deleted'
                  AND t5.document_id = d5.id AND t5.tag = dt.tag
              )
          ) > COALESCE(a.tag_limit, 200)
    )
BEGIN
    SELECT RAISE(ABORT, 'folder tag limit exceeded');
END;

-- フォルダを別の親の下へ移すとき、新しく祖先になるフォルダごとに、移す部分木の文書のタグが増やす種類の数を含めて
-- 上限を検査する。部分木の経路や文書は、この時点ではまだ移す前の状態である。
CREATE TRIGGER IF NOT EXISTS trg_folders_move_tag_limit
BEFORE UPDATE OF parent_id ON folders
WHEN NEW.parent_id IS NOT NULL AND NEW.parent_id IS NOT OLD.parent_id
    AND EXISTS (
        SELECT 1
        FROM folder_ancestors fa
        JOIN folders a ON a.id = fa.ancestor_id
        WHERE fa.folder_id = NEW.parent_id
          AND substr(OLD.path, 1, length(a.path)) != a.path
          AND (
            SELECT COUNT(DISTINCT mt.tag)
            FROM folders mf CROSS JOIN documents md CROSS JOIN document_tags mt
            WHERE mf.path >= OLD.path AND mf.path < substr(OLD.path, 1, length(OLD.path) - 1) || '0'
              AND md.folder_id = mf.id AND md.status != 'deleted'
              AND mt.document_id = md.id
              AND NOT EXISTS (
                SELECT 1
                FROM folders sf5 CROSS JOIN documents d5 CROSS JOIN document_tags t5
                WHERE sf5.path >= a.path AND sf5.path < substr(a.path, 1, length(a.path) - 1) || '0'
                  AND d5.folder_id = sf5.id AND d5.status != 'deleted'
                  AND t5.document_id = d5.id AND t5.tag = mt.tag
              )
          ) > 0
          AND (
            SELECT COUNT(DISTINCT t2.tag)
            FROM folders sf2 CROSS JOIN documents d2 CROSS JOIN document_tags t2
            WHERE sf2.path >= a.path AND sf2.path < substr(a.path, 1, length(a.path) - 1) || '0'
              AND d2.folder_id = sf2.id AND d2.status != 'deleted'
              AND t2.document_id = d2.id
          ) + (
            SELECT COUNT(DISTINCT mt.tag)
            FROM folders mf CROSS JOIN documents md CROSS JOIN document_tags mt
            WHERE mf.path >= OLD.path AND mf.path < substr(OLD.path, 1, length(OLD.path) - 1) || '0'
              AND md.folder_id = mf.id AND md.status != 'deleted'
              AND mt.document_id = md.id
              AND NOT EXISTS (
                SELECT 1
                FROM folders sf5 CROSS JOIN documents d5 CROSS JOIN document_tags t5
                WHERE sf5.path >= a.path AND sf5.path < substr(a.path, 1, length(a.path) - 1) || '0'
                  AND d5.folder_id = sf5.id AND d5.status != 'deleted'
                  AND t5.document_id = d5.id AND t5.tag = mt.tag
              )
          ) > COALESCE(a.tag_limit, 200)
    )
BEGIN
    SELECT RAISE(ABORT, 'folder tag limit exceeded');
END;

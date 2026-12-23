# lib/policy

誰に何を許すかのうち、運用者の環境変数の設定や、サイトの方針で決まる判定を置くディレクトリです。匿名の利用、無期限の公開、編集できるフォルダの制限を扱います。

## ファイル

| ファイル               | 内容                                                                 |
| :--------------------- | :------------------------------------------------------------------- |
| `anonymous-upload.ts`  | 文書の編集用・更新用のトークンで、更新のための署名を許すかの判定     |
| `document-token.ts`    | トークンによる署名の判定が共有する、文書の取得とトークンの照合       |
| `edit-scope.ts`        | 編集を、指定した保護フォルダとその子孫に限る判定                     |
| `expiration-policy.ts` | 無期限の公開をログインした利用者に限る判定と文言                     |
| `site-config.ts`       | 環境変数 `ALLOW_ANONYMOUS_UPLOAD` と `EDIT_PROTECTED_FOLDERS` の解釈 |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Routes["routes"]:::ext
  Middleware["middlewares/edit-scope.ts"]:::ext
  McpChecks["lib/mcp"]:::ext

  Anonymous["anonymous-upload.ts"]:::own
  Expiration["expiration-policy.ts"]:::own
  Token["document-token.ts"]:::own
  EditScope["edit-scope.ts"]:::own
  SiteConfig["site-config.ts"]:::own

  Routes --> Anonymous
  Routes --> Expiration
  Routes --> SiteConfig
  Middleware --> EditScope
  Middleware --> SiteConfig
  McpChecks --> EditScope
  McpChecks --> SiteConfig
  McpChecks --> Expiration
  Anonymous --> Token
  Expiration --> Token
  EditScope --> SiteConfig

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 運用者の設定値の解釈と、不正な値の拒否
- 匿名の利用者と、トークンだけの要求に許す操作の条件

## 担当しない範囲

- 要求の拒否と応答は [`middlewares/`](../../middlewares/README.md) と [`routes/`](../../routes/README.md) が担当します
- 所有者やフォルダの管理者の認可は [`lib/auth`](../auth/README.md) と [`lib/folders`](../folders/README.md) にあります
- 保存容量と文書数の上限は [`lib/storage`](../storage/README.md) にあります

## 注意

- 環境変数の値が不正な場合は、制限なしとして扱わず `InvalidSiteConfigError` を投げます
- `ALLOW_ANONYMOUS_UPLOAD` は、未設定なら匿名の作成を許します。`EDIT_PROTECTED_FOLDERS` は、未設定なら編集を制限しません
- `EDIT_PROTECTED_FOLDERS` に指定できるのは `MAX_EDIT_PROTECTED_FOLDERS` (20) 件までです
- テストは `apps/api/tests/` にあります

# components/my

設定 (`/my`) の画面です。ログイン中のアカウント、外部連携用のパーソナルアクセストークン (PAT) の管理、Gemini との連携に使う OAuth クライアントの管理、同時編集で使う表示名の編集、ログアウトをこの順に並べます。

## ファイル

| ファイル              | 内容                                                    |
| :-------------------- | :------------------------------------------------------ |
| `MyPageContainer.tsx` | 画面の構成、ログイン状態の確認、旧 `/my` のリンクの転送 |
| `AccountSection.tsx`  | ログイン中のアカウント名と、ログインに使ったサービス    |
| `ProfileSection.tsx`  | 表示名の編集と保存                                      |
| `LogoutSection.tsx`   | この端末のログアウト                                    |
| `index.ts`            | `MyPageContainer` の再エクスポート                      |

## 関係図

実線の矢印は import の向き、ラベル付きの点線は通信です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Page["pages/my/index.astro"]:::ext
  Index["index.ts"]:::own
  Container["MyPageContainer"]:::own
  Account["AccountSection"]:::own
  Profile["ProfileSection"]:::own
  Logout["LogoutSection"]:::own
  Tokens["tokens/"]:::ext
  McpClients["mcpClients/"]:::ext
  Api["API（apps/api）"]:::ext

  Page --> Index
  Index --> Container
  Container --> Account
  Container --> Profile
  Container --> Logout
  Container --> Tokens
  Container --> McpClients
  Container -. "HTTP（ログイン状態）" .-> Api
  Profile -. "HTTP" .-> Api
  Logout -. "HTTP" .-> Api

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- ログイン状態の確認と、失敗したときの再試行
- ログイン中のアカウントの表示
- 表示名の取得、検査、保存、消去と、保存でログインが切れていた場合の再ログインの案内
- ログアウトの操作

## 担当しない範囲

- トークンの発行と管理、ログインの案内は `components/tokens/`
- OAuth クライアントの発行と管理は `components/mcpClients/`
- 自分の文書の一覧は、文書一覧の画面 (`/documents?mine=1`、`components/documents/`)

## 注意

- ページは静的な HTML (`prerender = true`) で、この画面はブラウザだけで描画します (`client:only`)
- テストは `__tests__/` にあります

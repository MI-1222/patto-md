# components/mcpConsent

MCP の OAuth の同意の画面 (`/oauth/authorize`) です。接続元のアプリの名前、戻り先、許可する操作を示し、許可か拒否を受け付けます。

## ファイル

| ファイル                  | 内容                                                                        |
| :------------------------ | :-------------------------------------------------------------------------- |
| `McpConsentContainer.tsx` | ログインと認可の要求の確認、状態ごとの画面、許可と拒否の送信                |
| `ConsentForm.tsx`         | 許可する操作のチェックボックスと、許可と拒否のボタン (削除は初期状態で外す) |
| `ConsentAlert.tsx`        | 失敗の理由の枠                                                              |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。多くの場所から使う `ui/` は省いています。

```mermaid
flowchart LR
  Page["pages/oauth/authorize.astro"]:::ext
  Container["McpConsentContainer.tsx"]:::own
  Form["ConsentForm.tsx"]:::own
  Alert["ConsentAlert.tsx"]:::own
  Api["lib/api"]:::ext
  ListId["mcpClients/clientListId.ts"]:::ext

  Page --> Container
  Container --> Form
  Container --> Alert
  Form --> Alert
  Container --> Api
  Container --> ListId

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 画面の状態

| 状態             | 条件                                             | 次の行動                 |
| :--------------- | :----------------------------------------------- | :----------------------- |
| 読み込み中       | ログインと認可の要求の確認中                     | -                        |
| ログインの案内   | 未ログイン                                       | GitHub か Discord で入る |
| 別のアカウント   | クライアントを発行したアカウントと違う           | ログアウト               |
| 同意             | 認可の要求が正しい                               | 許可か拒否               |
| 接続元へ戻す誤り | クライアントは正しく、要求のほかの値に誤りがある | 接続元に戻る             |
| 確認できない要求 | クライアントか戻り先の誤り (400)                 | 設定の画面を開く         |
| 失敗             | 通信の失敗など                                   | 再試行                   |

## 担当する範囲

- 同意の画面の表示と、利用者の選択の送信

## 担当しない範囲

- 認可の要求の検証と、認可コードの発行: `apps/api` の `routes/oauth-authorization.ts`
- クライアントの発行と削除: [`mcpClients/`](../mcpClients/README.md)

## 注意

- 表示しただけでは何も送りません。接続元への移動は、利用者がボタンを押した場合だけです
- テストは `__tests__/` にあります

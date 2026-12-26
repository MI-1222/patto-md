# components/mcpClients

Gemini の Web アプリから MCP で接続するための、OAuth クライアントの発行と管理の欄です。Gemini の追加画面と行き来して設定するため、手順を順に並べ、途中に MCP サーバーの URL のコピーと発行のフォームを置きます。

## ファイル

| ファイル                   | 内容                                                         |
| :------------------------- | :----------------------------------------------------------- |
| `McpClientsContainer.tsx`  | 手順、一覧の取得、発行、削除、ログイン切れの案内             |
| `McpClientForm.tsx`        | 名前とリダイレクト URI の入力と検査                          |
| `McpClientList.tsx`        | 発行済みのクライアントの一覧と、行内の削除の確認             |
| `McpClientRevealModal.tsx` | 発行の直後に、クライアント ID とシークレットを見せるモーダル |
| `CopyField.tsx`            | 値を読み取り専用の欄に出してコピーする部品                   |
| `clientListId.ts`          | 一覧の見出しの `id`。接続の同意の画面からのリンクに使う      |

## 関係図

実線の矢印は import の向き、ラベル付きの点線は通信です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。多くの場所から使う `ui/` と `svg/` は省いています。

```mermaid
flowchart LR
  Container["McpClientsContainer"]:::own
  Form["McpClientForm"]:::own
  List["McpClientList"]:::own
  Modal["McpClientRevealModal"]:::own
  Copy["CopyField"]:::own
  Client["lib/api/mcpOAuthClients"]:::ext
  Api["API（apps/api）"]:::ext

  Container --> Form
  Container --> List
  Container --> Modal
  Container --> Copy
  Modal --> Copy
  Container --> Client
  Client -. "HTTP" .-> Api

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- MCP サーバーの URL の表示と、接続までの手順の案内
- クライアントの名前とリダイレクト URI の入力、発行、一覧、削除
- 発行の直後の、クライアント シークレットの 1 回だけの表示

## 担当しない範囲

- パーソナルアクセストークン (PAT) と、CLI やエディタの設定手順は `components/tokens/`
- ログイン状態の確認は、この欄を置く画面 (`components/my/`)

## 注意

- クライアント シークレットは、状態にだけ持ちます。モーダルを閉じると破棄し、再表示の手段はありません
- シークレットのモーダルは、Esc キーと背景のクリックでは閉じません
- 一覧へのリンク (`/my?tab=tokens#mcp-client-list`) で開くと、上の欄の読み込みを待ってから一覧へ移ります
- `CopyField` は `components/tokens/` からも使います
- テストは `__tests__/` にあります

# components/tokens

パーソナルアクセストークン (PAT) の発行、一覧、失効と、CLI や MCP の設定の案内です。設定の画面の中で使います。

## ファイル

| ファイル                  | 内容                                               |
| :------------------------ | :------------------------------------------------- |
| `UserTokensContainer.tsx` | トークン管理の全体。一覧の取得、発行、失効         |
| `TokenLoginPrompt.tsx`    | 未ログインのときの、設定の画面のログインの案内     |
| `TokenList.tsx`           | 発行済みトークンの一覧と、行内の失効の確認         |
| `TokenCreateModal.tsx`    | 名前、スコープ、有効期限を指定して発行するモーダル |
| `TokenRevealModal.tsx`    | 発行の直後に平文のトークンを見せるモーダル         |
| `ClientSetupGuide.tsx`    | CLI のインストールとログイン、MCP の設定の案内     |
| `index.ts`                | このディレクトリのコンポーネントの再エクスポート   |

## 関係図

実線の矢印は import の向き、ラベル付きの点線は通信です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  My["my/MyPageContainer"]:::ext
  Index["index.ts"]:::own
  Container["UserTokensContainer"]:::own
  List["TokenList"]:::own
  Login["TokenLoginPrompt"]:::own
  Create["TokenCreateModal"]:::own
  Reveal["TokenRevealModal"]:::own
  Guide["ClientSetupGuide"]:::own
  Modal["ui/ModalShell"]:::ext
  Copy["mcpClients/CopyField"]:::ext
  Api["API（apps/api）"]:::ext

  My --> Container
  My --> Login
  Index --> Container
  Container --> List
  Container --> Login
  Container --> Create
  Container --> Reveal
  Container --> Guide
  Reveal --> Guide
  Create --> Modal
  Reveal --> Modal
  Reveal --> Copy
  Container -. "HTTP" .-> Api

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- PAT の一覧、発行、失効の画面
- 未ログインとセッション切れの案内
- 接続先の API に合わせた、設定のコマンドとスニペットの提示

## 担当しない範囲

- トークンの生成、保存、認可は `apps/api`
- CLI の本体は `packages/cli`
- API の呼び出しの実装は `lib/api/`

## 注意

- 平文のトークンを表示できるのは発行の直後だけのため、`TokenRevealModal` は Esc キーや背景のクリックでは閉じません
- `ClientSetupGuide` は、シェルの履歴に残らないよう、CLI のコマンドにトークンを埋め込みません。MCP の設定のスニペットには埋め込みます
- 接続の手順は、取得に成功してトークンが 0 件と分かったときだけ閉じた状態で出します。件数が分からないときは開いて出し、最初の読み込みの間は出しません (`UserTokensContainer`)
- `ClientSetupGuide` の `CLI_INSTALL_COMMAND` は、GitHub の Release に添付するファイル名 (`patto-md-cli.tgz`) に依存します
- テストは `__tests__/` にあります

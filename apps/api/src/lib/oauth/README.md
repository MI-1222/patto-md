# lib/oauth

GitHub と Discord の OAuth2 を、共通のインターフェース (`OAuthProviderStrategy`) で扱うディレクトリです。認可画面の URL の組み立て、認可コードの交換、利用者の情報の取得を行います。

## ファイル

| ファイル     | 内容                                                                         |
| :----------- | :--------------------------------------------------------------------------- |
| `discord.ts` | Discord の実装 (スコープは `identify`)                                       |
| `github.ts`  | GitHub の実装 (スコープは `read:user`)                                       |
| `index.ts`   | 再エクスポートと、プロバイダ名から実装を引く `getOAuthStrategy`              |
| `types.ts`   | 共通のインターフェースと、環境変数からのクライアント ID とシークレットの解決 |

## 関係図

実線の矢印は import の向きで、点線の矢印は import でない関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Route["routes/auth.ts"]:::ext
  Index["index.ts"]:::own
  Types["types.ts"]:::own
  Github["github.ts"]:::own
  Discord["discord.ts"]:::own
  GithubApi["GitHub"]:::ext
  DiscordApi["Discord"]:::ext

  Route --> Index
  Index --> Github
  Index --> Discord
  Index --> Types
  Github --> Types
  Discord --> Types
  Github -.->|"HTTP"| GithubApi
  Discord -.->|"HTTP"| DiscordApi

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- 各プロバイダとの HTTP 通信 (タイムアウトは 5 秒、`FETCH_TIMEOUT_MS`)
- 取得した情報を `AuthUser` の形にそろえる処理

## 担当しない範囲

- ログインとコールバックのルート、`state` の照合、Cookie の発行は [`routes/`](../../routes/README.md) が担当します
- `state` の生成とセッション JWT は [`lib/auth`](../auth/README.md) にあります

## 注意

- プロバイダを増やす場合は、`getOAuthStrategy` のほか、`types.ts` の `resolveOAuthCredentials` と `lib/auth/pat.ts` の `parseUserId` も直します。どちらもプロバイダ名を直接比較しています
- テストは `apps/api/tests/` にあります

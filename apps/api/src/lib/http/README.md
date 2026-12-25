# lib/http

HTTP の要求と応答に関する共通処理を置くディレクトリです。CORS、キャッシュ、レートリミット、Turnstile の検証、JSON のエラー応答を扱います。

## ファイル

| ファイル             | 内容                                                         |
| :------------------- | :----------------------------------------------------------- |
| `cache.ts`           | 有効期限に合わせた、文書とアセットの `Cache-Control` の算出  |
| `client-ip.ts`       | クライアントの IP の取得と、レートリミットの集計単位への変換 |
| `cors.ts`            | 要求元のオリジンを許可するかの判定                           |
| `ip-hash.ts`         | クライアントの IP の、秘密値を加えた SHA-256 ハッシュ化      |
| `oauth-responses.ts` | OAuth の認可サーバーのエラー応答 (`{ error }`)               |
| `origin.ts`          | フロントエンドのオリジンの解決                               |
| `rate-limit.ts`      | 固定ウィンドウのレートリミットの判定と、カウンタの保持       |
| `responses.ts`       | JSON のエラー応答と、リクエストボディの読み取りと検証        |
| `turnstile.ts`       | Turnstile のトークンの検証                                   |

## 関係図

実線の矢印は import の向きで、点線の矢印は import でない関係です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Index["index.ts"]:::ext
  Middlewares["middlewares"]:::ext
  Routes["routes"]:::ext

  Cors["cors.ts"]:::own
  Origin["origin.ts"]:::own
  RateLimit["rate-limit.ts"]:::own
  ClientIp["client-ip.ts"]:::own
  IpHash["ip-hash.ts"]:::own
  Cache["cache.ts"]:::own
  Responses["responses.ts"]:::own
  OAuthResponses["oauth-responses.ts"]:::own
  Turnstile["turnstile.ts"]:::own

  Siteverify["Turnstile の<br>Siteverify API"]:::ext
  CacheApi["Cache API"]:::ext

  Index --> Cors
  Cors --> Origin
  Middlewares --> Cors
  Middlewares --> RateLimit
  Middlewares --> ClientIp
  Middlewares --> Turnstile
  Middlewares --> Responses
  Routes --> Responses
  Routes --> OAuthResponses
  Middlewares --> OAuthResponses
  Routes --> Cache
  Routes --> ClientIp
  Routes --> IpHash
  Routes --> Origin
  Turnstile -.->|"HTTP"| Siteverify
  RateLimit -.->|"カウンタの保存"| CacheApi

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- オリジン、IP、キャッシュ、レートリミット、ボット検証の判定
- `responses.ts` が返すエラー応答の形 (`{ error: { message, details? } }`) と、OAuth のエンドポイントの形 (`{ error }`)

## 担当しない範囲

- Hono のミドルウェアは [`middlewares/`](../../middlewares/README.md) にあります
- 認証と認可は [`lib/auth`](../auth/README.md) が担当します

## 注意

- `CacheRateLimitStore` は上限を保証しません。カウンタはデータセンターごとに分かれ、並行する要求は上限を超えて通ることがあります。`*.workers.dev` で Cache API に保存されない場合は、制限が働きません
- `cf-connecting-ip` を持たない要求を IP 単位で数えると、複数の利用者が 1 つの枠を共有することがあります。`hasCloudflareClientIp` で確かめてから数えます
- アセットのキャッシュ時間 (`ASSET_MAX_AGE_SECONDS` = 300 秒) を延ばすと、削除や凍結の後もキャッシュが残る間は配信が続きます
- テストは `apps/api/tests/` にあります

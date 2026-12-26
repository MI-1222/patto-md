# components/turnstile

Cloudflare Turnstile (ボット検証) のウィジェットと、トークンを保持する hook です。公開、編集、同時編集、通報の画面で使います。

## ファイル

| ファイル               | 内容                                                            |
| :--------------------- | :-------------------------------------------------------------- |
| `TurnstileWidget.tsx`  | ウィジェットの描画、失敗や読み込みの時間切れの表示、再試行      |
| `useTurnstileToken.ts` | トークンの保持。`take` で取り出すと、ウィジェットをリセットする |
| `index.ts`             | `TurnstileWidget` の再エクスポート (hook は含まない)            |

## 関係図

実線の矢印は import の向き、ラベル付きの点線はスクリプトの読み込みと利用です。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Users["collab/、dropzone/、editor/、viewer/"]:::ext
  Index["index.ts"]:::own
  Widget["TurnstileWidget"]:::own
  Hook["useTurnstileToken"]:::own
  Layout["layouts/BaseLayout.astro"]:::ext
  Script["Turnstile のスクリプト<br>（challenges.cloudflare.com）"]:::ext

  Users --> Index
  Users --> Widget
  Users --> Hook
  Index --> Widget
  Hook -- "型のみ" --> Widget
  Layout -. "script タグで読み込み" .-> Script
  Widget -. "window.turnstile" .-> Script

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
```

## 担当する範囲

- ウィジェットの表示とリセット、トークンの受け渡し

## 担当しない範囲

- トークンの検証は `apps/api`
- スクリプトの `script` タグは `layouts/`

## 注意

- スクリプトは `BaseLayout` の `includeTurnstile` で読み込むため、ウィジェットを置くページには指定が必要です
- トークンは 1 回しか使えません
- 欄は、利用者の操作が要る場合だけ出ます (`appearance: 'interaction-only'`)。操作を待っているかは `useTurnstileToken` の `needsInteraction` で分かります
- サイトキーは、`siteKey` の指定、ビルド時の `PUBLIC_TURNSTILE_SITE_KEY`、公式のテスト用キーの順で決まります。どちらの指定も無いと、テスト用キーになります
- テストは `__tests__/` にあります

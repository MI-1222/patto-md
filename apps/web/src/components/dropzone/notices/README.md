# components/dropzone/notices

公開の画面の案内と注意書きです。運用者の設定に応じて出すものは、表示するかどうかを呼び出し側が決めます。

## ファイル

| ファイル                     | 内容                                                           |
| :--------------------------- | :------------------------------------------------------------- |
| `LoginRequiredNotice.tsx`    | ログインしないと公開できないことの案内と、ログインへのリンク   |
| `EditRestrictionNotice.tsx`  | 公開と編集が指定のフォルダ内に限られることの案内               |
| `AnonymousUploadWarning.tsx` | 一般のアップロードを許可するサイトでの、削除の可能性の注意書き |
| `AuthErrorNotice.tsx`        | ログインに失敗して戻ったことの案内 (URL から失敗の種類を読む)  |

## 関係図

矢印は import の向きです。各要素は、このディレクトリを青の太い枠、ほかの場所を灰色の点線の枠で表します。

```mermaid
flowchart LR
  Container["DropZoneContainer"] --> Login["LoginRequiredNotice"]
  Container --> AuthError["AuthErrorNotice"]
  AuthError --> Api["lib の api"]
  Container --> Restriction["EditRestrictionNotice"]
  Container --> Warning["AnonymousUploadWarning"]
  Form["files の PublishForm"] --> Warning
  Login --> Api
  Restriction --> Dest["lib の publish"]

  classDef own fill:#dbe7f7,stroke:#3f6aa8,stroke-width:2px,color:#1b2430
  classDef ext fill:#f4f4f2,stroke:#9a9a96,stroke-width:1px,stroke-dasharray:4 3,color:#4a4a48
  class Login,AuthError,Restriction,Warning own
  class Container,Form,Api,Dest ext
```

## 担当する範囲

- 案内の文言と見た目

## 担当しない範囲

- サイト設定とログイン状態の取得、表示の判断: [`dropzone/`](../README.md)
- 公開の拒否: `apps/api`

## 注意

- `AuthErrorNotice` のテストは `__tests__/` にあります。それ以外の部品は、`dropzone/__tests__/` の画面のテストで確かめます

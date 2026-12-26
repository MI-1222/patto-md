/**
 * 許可する操作を選び、許可か拒否を押すフォーム。
 *
 * @module
 */

import React, { useState } from 'react';
import type { TokenScope } from '@patto-md/shared';
import { Button } from '../ui/Button';
import { ConsentAlert } from './ConsentAlert';

/**
 * 権限ごとの表示。MCP のツールが各権限で行える操作に合わせ、他の利用者の文書に及ぶ範囲も示す。
 */
const SCOPE_TEXTS: Record<TokenScope, { label: string; description: string }> =
  {
    'documents:read': {
      label: '文書の読み取り',
      description:
        '自分の文書、フォルダ、タグの一覧と、文書の本文の取得。他の利用者の文書も、自分のフォルダに入っていれば一覧に含まれ、IDを指定すれば本文を取得できます',
    },
    'documents:write': {
      label: '文書の公開と更新',
      description:
        '新しい文書の公開、自分の文書の本文、タイトル、タグ、置き場所、公開の設定の更新、フォルダの作成と変更、自分のフォルダの文書 (他の利用者の文書を含む) からのタグの削除。本文の置き換えは、元に戻せない場合があります',
    },
    'documents:delete': {
      label: '文書の削除',
      description:
        '自分の文書と、自分のフォルダに入っている他の利用者の文書の削除。元に戻せません',
    },
  };

/** `ConsentForm` の `props`。 */
export interface ConsentFormProps {
  /** 見出し。 */
  title: string;
  /** ログイン中のアカウントの表示。 */
  account: string;
  /** 許可した後に戻る先のホスト名。 */
  redirectHost: string;
  /** 接続元が要求した権限。 */
  requestedScopes: TokenScope[];
  /** 送信中か。押せないようにする。 */
  submitting: boolean;
  /** 送信の失敗の文言。無ければ `null`。 */
  errorMessage: string | null;
  /** 見出しの要素。操作の後に、フォーカスを移すために使う。 */
  titleRef: React.Ref<HTMLHeadingElement>;
  /** 送信の失敗の理由の要素。失敗の後に、フォーカスを移すために使う。 */
  errorRef: React.Ref<HTMLParagraphElement>;
  /** 許可か拒否を押した場合に呼ぶ。拒否の権限は空にする。 */
  onDecide: (decision: 'allow' | 'deny', scopes: TokenScope[]) => void;
}

/**
 * 要求された権限を、チェックボックスで選ばせる。削除は、初期状態では外す。
 *
 * `form` は使わない。`form` の中では、チェックボックスの上の Enter で送信され、
 * 切り替えるつもりの操作が許可になるため、許可はボタンを押した場合だけ受け付ける。
 *
 * @param props - 表示する内容と、選択の通知先。
 */
export const ConsentForm: React.FC<ConsentFormProps> = ({
  title,
  account,
  redirectHost,
  requestedScopes,
  submitting,
  errorMessage,
  titleRef,
  errorRef,
  onDecide,
}) => {
  const [selected, setSelected] = useState<ReadonlySet<TokenScope>>(
    () =>
      new Set(requestedScopes.filter((scope) => scope !== 'documents:delete')),
  );

  const toggle = (scope: TokenScope) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(scope)) {
        next.add(scope);
      }
      return next;
    });

  return (
    <div className="space-y-4">
      <h1
        ref={titleRef}
        tabIndex={-1}
        className="text-xl font-bold wrap-anywhere text-heading outline-none"
      >
        {title}
      </h1>

      <fieldset disabled={submitting}>
        <legend className="mb-2 text-sm font-semibold text-heading">
          許可する操作
        </legend>
        <div className="border-t border-line">
          {requestedScopes.map((scope) => (
            <label
              key={scope}
              className="flex min-h-11 items-start gap-3 border-b border-line py-3"
            >
              <input
                type="checkbox"
                value={scope}
                checked={selected.has(scope)}
                onChange={() => toggle(scope)}
                className="mt-1 size-4.5 shrink-0 accent-primary"
              />
              <span>
                <span
                  className={`block text-base font-semibold ${scope === 'documents:delete' ? 'text-danger' : 'text-heading'}`}
                >
                  {SCOPE_TEXTS[scope].label}
                </span>
                <span className="mt-0.5 block text-sm text-fg">
                  {SCOPE_TEXTS[scope].description}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {/* 狭い画面では縦に並べて、戻り先のホスト名が途中で折り返らない幅を確保する。 */}
      <dl className="text-sm sm:grid sm:grid-cols-[max-content_1fr] sm:items-baseline sm:gap-x-3 sm:gap-y-1">
        <dt className="text-fg-muted">ログイン中</dt>
        <dd className="font-semibold wrap-anywhere text-heading max-sm:mb-2">
          {account}
        </dd>
        <dt className="text-fg-muted">戻り先</dt>
        <dd className="font-mono text-[13px] font-semibold wrap-anywhere text-heading">
          {redirectHost}
        </dd>
      </dl>

      <p className="text-xs text-fg-muted">
        許可すると、戻り先の画面に移ります。許可は、設定の画面でクライアントを削除すると取り消せます。
      </p>

      {selected.size === 0 && (
        <p className="text-sm text-fg">許可する操作を1つ以上選んでください。</p>
      )}

      {errorMessage && <ConsentAlert ref={errorRef} message={errorMessage} />}

      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          className="flex-1"
          disabled={submitting}
          onClick={() => onDecide('deny', [])}
        >
          拒否する
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          disabled={submitting || selected.size === 0}
          onClick={() =>
            onDecide(
              'allow',
              requestedScopes.filter((scope) => selected.has(scope)),
            )
          }
        >
          許可する
        </Button>
      </div>

      <p role="status" className="text-sm text-fg">
        {submitting && '選択を送信しています。'}
      </p>
    </div>
  );
};

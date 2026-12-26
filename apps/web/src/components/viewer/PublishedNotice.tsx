/**
 * 公開した直後の閲覧ページに、1 回だけ出す案内。
 *
 * @module
 */
import { useEffect, useState } from 'react';
import { consumePublishedMarker } from '../../lib/publish/publishedMarker';
import {
  DOCUMENT_TITLE_ID,
  PUBLISHED_NOTICE_TITLE_ID,
} from '../../lib/ui/elementIds';
import { getDocumentTokens } from '../../lib/storage';
import { buildAdminUrl, buildShareUrl } from '../../lib/viewer/documentUrls';
import { WarningSvg } from '../svg';
import { Button } from '../ui/Button';
import { useActionFeedback } from './useActionFeedback';

/** {@link PublishedNotice} の引数。 */
export interface PublishedNoticeProps {
  /** 表示している文書の ID。 */
  documentId: string;
  /** 所有者のアカウントが無い文書か。真の場合は、管理用URLのコピーを付ける。 */
  isAnonymous: boolean;
}

/**
 * 公開の印が残っている場合に、共有用の URL と管理用の URL を分けて示す。
 *
 * 印は表示の時に消すため、再読み込みでは出ない。解錠の画面では描画せず、
 * パスコード保護の文書では解錠の後に出る。
 */
export function PublishedNotice({
  documentId,
  isAnonymous,
}: PublishedNoticeProps) {
  const [isVisible, setIsVisible] = useState(false);
  const feedback = useActionFeedback();

  useEffect(() => {
    if (consumePublishedMarker(documentId)) {
      setIsVisible(true);
    }
  }, [documentId]);

  /** 文字列をクリップボードへ書き、結果を通知する。 */
  const copy = async (
    target: 'url' | 'admin-url',
    text: string,
    message: string,
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      feedback.notify(target, message);
    } catch (error) {
      console.error('コピーに失敗。', error);
      feedback.notify(target, 'コピーに失敗しました。', true);
    }
  };

  /** 案内を閉じる。押したボタンが消えるため、フォーカスは題名へ移す。 */
  const close = () => {
    document.getElementById(DOCUMENT_TITLE_ID)?.focus();
    setIsVisible(false);
  };

  // 保存できないブラウザではトークンが無いため、権限の案内を出さない。
  const editToken = isVisible
    ? getDocumentTokens(documentId)?.editToken
    : undefined;

  return (
    <>
      {/* 読み上げの対象は、内容が入る前から置く。 */}
      <p role="status" className="sr-only">
        {isVisible ? '文書を公開しました。' : ''}
      </p>
      {isVisible && (
        <section
          aria-labelledby={PUBLISHED_NOTICE_TITLE_ID}
          className="mb-6 space-y-3 rounded-surface border border-line bg-surface p-4 text-sm text-fg print:hidden"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 id={PUBLISHED_NOTICE_TITLE_ID} className="font-semibold">
              公開しました
            </h2>
            <Button variant="text" onClick={close}>
              閉じる
            </Button>
          </div>
          <div className="space-y-2">
            <p className="text-fg-muted">共有用のURL</p>
            <p className="break-all">{buildShareUrl()}</p>
            <Button
              variant="secondary"
              onClick={() =>
                copy('url', buildShareUrl(), 'URLをコピーしました。')
              }
            >
              URLをコピー
            </Button>
          </div>
          {isAnonymous && editToken && (
            <div className="space-y-2 border-t border-line pt-3">
              <p className="text-fg-muted">
                管理用URLを知る人は、この文書を編集、削除できます。共有せず、手元に控えてください。
              </p>
              <Button
                variant="secondary"
                onClick={() =>
                  copy(
                    'admin-url',
                    buildAdminUrl(editToken),
                    '管理用URLをコピーしました。',
                  )
                }
              >
                管理用URLをコピー
              </Button>
            </div>
          )}
          {editToken && (
            <p className="text-xs text-fg-muted">
              編集の権限は、このブラウザに保存されています。
              {isAnonymous && 'ブラウザのデータを消すと失われます。'}
            </p>
          )}
          <p
            role="status"
            className={`flex items-center gap-1.5 text-xs ${feedback.isError ? 'text-danger' : 'text-fg-muted'}`}
          >
            {feedback.isError && feedback.message && (
              <WarningSvg className="size-3.5 shrink-0" />
            )}
            {feedback.message}
          </p>
        </section>
      )}
    </>
  );
}

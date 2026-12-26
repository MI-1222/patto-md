import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createInsertAnchor,
  insertAtAnchor,
  uploadCollabImages,
} from '../../lib/collab/imageUpload';
import type { CollabSession } from '../../lib/collab/session';
import { buildImageMarkdown } from '../../lib/editor/imageMarkdown';

/** `useCollabImageUpload` の設定。 */
export interface UseCollabImageUploadOptions {
  /** 参加の部品。接続の前は `null`。 */
  session: CollabSession | null;
  /** 文書の ID。 */
  documentId: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** 文書の `edit` または `modify` のトークンを返す。持たない所有者は `null`。 */
  getToken: () => string | null;
  /** 文書の有効期限 (ISO 8601)。無期限は `null`。 */
  expiresAt: string | null;
  /** 文書の作成日時 (ISO 8601)。 */
  createdAt: string;
  /** Turnstile を使うか。 */
  turnstileRequired: boolean;
  /** Turnstile の読み込みか検証に失敗しているか。 */
  turnstileFailed: boolean;
  /** Turnstile の欄が出ていて、利用者の操作を待っているか。 */
  turnstileNeedsInteraction: boolean;
  /** Turnstile のトークンを取り出す。トークンは 1 回しか使えないため、取り出した後は作り直させる。 */
  takeTurnstileToken: () => string;
}

/** `useCollabImageUpload` の戻り値。 */
export interface CollabImageUpload {
  /** アップロード中の画像の数。 */
  pending: number;
  /** 直前のアップロードの失敗の一覧。無ければ空。 */
  errors: string[];
  /** 失敗の表示を閉じる。 */
  dismissErrors: () => void;
  /**
   * 画像を、本文の指定の位置へ挿入する。
   * アップロードと添付の登録に成功した画像だけを、本文へ参照として挿入する。
   *
   * @param files - 画像。
   * @param position - 本文の中の挿入の位置。
   */
  insertImages: (files: File[], position: number) => void;
}

/**
 * 同時編集中の画像の貼り付けとドロップを、アップロードして本文へ挿入する。
 *
 * @param options - 参加の部品と、文書の情報。
 * @returns 進行の状態と、挿入の操作。
 */
export function useCollabImageUpload(
  options: UseCollabImageUploadOptions,
): CollabImageUpload {
  const [pending, setPending] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  /** 画面を離れた後に、状態を更新しないための印。 */
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const insertImages = useCallback((files: File[], position: number) => {
    const current = optionsRef.current;
    const { session } = current;
    if (!session || files.length === 0) {
      return;
    }
    const token = current.takeTurnstileToken();
    if (current.turnstileRequired && !token) {
      setErrors([
        current.turnstileFailed
          ? 'ボット検証に失敗しました。検証の欄を確認してから、もう一度貼り付けてください。'
          : current.turnstileNeedsInteraction
            ? 'ボット検証の操作が必要です。検証の欄の操作を終えてから、もう一度貼り付けてください。'
            : 'ボット検証が完了していません。数秒おいて、もう一度貼り付けてください。',
      ]);
      return;
    }
    const anchor = createInsertAnchor(session.ytext, position);
    setErrors([]);
    setPending((count) => count + files.length);
    void (async () => {
      try {
        const failures = await uploadCollabImages({
          files,
          documentId: current.documentId,
          apiBaseUrl: current.apiBaseUrl,
          token: current.getToken(),
          turnstileToken: token || undefined,
          expiresAt: current.expiresAt,
          createdAt: current.createdAt,
          onUploaded: (image) => {
            // 画面を離れた後や、接続を作り直した後は、古い本文へ挿入しない。
            if (!mountedRef.current || optionsRef.current.session !== session) {
              return;
            }
            insertAtAnchor(
              session.ytext,
              anchor,
              buildImageMarkdown(image.fileName, image.r2Key),
            );
          },
        });
        if (mountedRef.current && failures.length > 0) {
          setErrors(
            failures.map(
              (failure) => `${failure.fileName}: ${failure.message}`,
            ),
          );
        }
      } catch (error) {
        if (mountedRef.current) {
          setErrors([
            error instanceof Error
              ? error.message
              : '画像のアップロードに失敗しました。',
          ]);
        }
      } finally {
        if (mountedRef.current) {
          setPending((count) => count - files.length);
        }
      }
    })();
  }, []);

  const dismissErrors = useCallback(() => setErrors([]), []);

  return { pending, errors, dismissErrors, insertImages };
}

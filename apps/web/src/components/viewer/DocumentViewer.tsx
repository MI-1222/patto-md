/**
 * 文書の閲覧画面を、ブラウザで組み立てる island。
 *
 * Worker が返す静的な HTML の中で、API から文書を取得し、本文を Web Worker で描画する。
 * パスコード保護の文書とフォルダは、解錠の画面を出す。解錠の後は、再読み込みして取得し直す。
 *
 * @module
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  SLUG_PATTERN,
  type DocumentFolderSummary,
  type DocumentResponse,
} from '@patto-md/shared';
import {
  ApiError,
  fetchDocument,
  getApiBaseUrl,
  type FetchDocumentResult,
} from '../../lib/api/client';
import { buildFolderPath } from '../../lib/folders/folderView';
import {
  getFolderPasscodeViewToken,
  getPasscodeViewToken,
} from '../../lib/storage/tokens';
import {
  ASSET_BASE_URL_ATTRIBUTE,
  BROWSER_RENDER_ATTRIBUTE,
  DOCUMENT_TITLE_ATTRIBUTE,
  mountBrowserRender,
  ORIGINAL_TEXT_MESSAGE,
  SOURCE_ATTRIBUTE,
  STATUS_ATTRIBUTE,
} from '../../lib/viewer/browserRenderedArticle';
import { initRenderedArticle } from '../../lib/viewer/renderedArticle';
import { VIEWER_ARTICLE_CLASS } from '../../lib/viewer/articleClass';
import { DocumentViewTabs } from '../revisions/DocumentViewTabs';
import { FolderIcon } from '../svg/ActionIcons';
import { DocumentActionBar } from './DocumentActionBar';
import { FolderUnlockCard } from './FolderUnlockCard';
import { PasscodeUnlockCard } from './PasscodeUnlockCard';
import { ReportModal } from './ReportModal';

/** 本文の描画先の要素の ID。操作バーとタブが参照する。 */
const BODY_CONTAINER_ID = 'document-body';

/** 閲覧画面の状態。 */
type ViewerState =
  | { kind: 'loading' }
  | { kind: 'not-found' }
  | { kind: 'error' }
  | {
      kind: 'locked';
      document: DocumentResponse;
      protectedFolder?: DocumentFolderSummary;
    }
  | { kind: 'ready'; document: DocumentResponse };

/**
 * HTML の特殊文字をエスケープする。
 *
 * @param text - 元の文字列。
 * @returns エスケープ後の文字列。
 */
function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * 本文の描画前に出す、原文を含む HTML を作る。
 * React が子要素を管理しないよう、文字列で渡す。描画が終わると、Web Worker の結果で差し替わる。
 * `<pre>` は開始タグの直後の改行を 1 つ読み捨てるため、先頭に改行を足して、本文の先頭の改行を保つ。
 *
 * @param content - Markdown の原文。
 * @returns `<article>` の中身の HTML。
 */
export function buildSourceHtml(content: string): string {
  return (
    `<p ${STATUS_ATTRIBUTE}="" role="status" class="not-prose mb-4 text-sm text-neutral-400">${ORIGINAL_TEXT_MESSAGE}</p>` +
    `<pre ${SOURCE_ATTRIBUTE}="" class="whitespace-pre-wrap wrap-break-word">\n${escapeHtml(content)}</pre>`
  );
}

/**
 * パスから文書の ID を取り出す。
 *
 * @param pathname - `/p/<id>` 形式のパス。
 * @returns 文書の ID。取り出せない場合は空文字列。
 */
function readDocumentId(pathname: string): string {
  const [, prefix, id = ''] = pathname.split('/');
  return prefix === 'p' && SLUG_PATTERN.test(id) ? id : '';
}

/**
 * 文書を取得する。
 *
 * Web と API が別オリジンの構成では、パスコードの閲覧トークンを持つ Web 側の `Cookie` は API へ届かない。
 * 文書の閲覧トークンを `Authorization` で渡し、保護のフォルダが原因で断られた場合は、フォルダの閲覧トークンで取得し直す。
 *
 * @param id - 文書の ID。
 * @returns 取得の結果。
 */
async function loadDocument(id: string): Promise<FetchDocumentResult> {
  const baseUrl = getApiBaseUrl();
  const fetchWith = (token: string | null) =>
    fetchDocument(id, baseUrl, fetch, {
      allowMasked: true,
      includeCredentials: true,
      token,
    });

  const result = await fetchWith(getPasscodeViewToken(id));
  if (result.protectedFolder) {
    // 閲覧トークンは、パスコードを照合した境界のフォルダの ID で保存される。保護を継承する場合は、直接のフォルダと異なる。
    const folderToken = getFolderPasscodeViewToken(
      result.protectedFolder.accessRootId ?? result.protectedFolder.id,
    );
    if (folderToken) {
      return fetchWith(folderToken);
    }
  }
  return result;
}

/** 準備できた文書の本文と周辺の画面。 */
function ReadyDocument({ document: doc }: { document: DocumentResponse }) {
  const articleRef = useRef<HTMLElement>(null);
  const apiBaseUrl = useMemo(() => getApiBaseUrl(), []);
  const sourceHtml = useMemo(
    () => ({ __html: buildSourceHtml(doc.content ?? '') }),
    [doc.content],
  );

  useEffect(() => {
    const article = articleRef.current;
    if (article === null) {
      return;
    }
    let cleanup: (() => void) | undefined;
    let isDisposed = false;
    void mountBrowserRender(article).then((isMounted) => {
      if (isMounted && !isDisposed) {
        cleanup = initRenderedArticle(article);
      }
    });
    return () => {
      isDisposed = true;
      cleanup?.();
    };
  }, [sourceHtml]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12 print:p-0">
      <div className="overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/40 shadow-2xl backdrop-blur-sm print:overflow-visible print:rounded-none print:border-0 print:bg-transparent print:shadow-none print:backdrop-blur-none">
        <header className="border-b border-neutral-800 p-6 sm:p-8 print:border-0 print:px-0 print:pt-0 print:pb-4">
          {doc.folder && (
            <a
              href={buildFolderPath(doc.folder.slug)}
              title="このフォルダのページを開く"
              className="mb-3 inline-flex max-w-full items-center gap-1.5 rounded text-xs text-neutral-400 transition-colors hover:text-blue-400 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none print:hidden"
            >
              <FolderIcon className="size-3.5 shrink-0 text-neutral-500" />
              <span className="truncate">{doc.folder.title}</span>
            </a>
          )}
          <h1 className="text-2xl font-bold tracking-tight wrap-anywhere text-neutral-100 sm:text-3xl">
            {doc.title}
          </h1>
        </header>

        <DocumentActionBar
          documentId={doc.id}
          title={doc.title}
          rawMarkdown={doc.content}
          attachments={doc.attachments.map(({ fileName, r2Key, mimeType }) => ({
            fileName,
            r2Key,
            mimeType,
          }))}
          expiresAt={doc.expiresAt}
          createdAt={doc.createdAt}
          visibility={doc.visibility}
          ownerUserId={doc.ownerUserId}
          ownerProvider={doc.ownerProvider}
          folder={doc.folder}
          tags={doc.tags}
        />

        <DocumentViewTabs
          documentId={doc.id}
          initialRevisionsEnabled={doc.revisionsEnabled ?? false}
          bodyContainerId={BODY_CONTAINER_ID}
        />

        <div
          id={BODY_CONTAINER_ID}
          className="px-4 py-6 sm:px-8 sm:py-10 print:p-0"
        >
          <article
            ref={articleRef}
            className={VIEWER_ARTICLE_CLASS}
            {...{
              [BROWSER_RENDER_ATTRIBUTE]: 'browser',
              [ASSET_BASE_URL_ATTRIBUTE]: apiBaseUrl,
              [DOCUMENT_TITLE_ATTRIBUTE]: doc.title,
            }}
            dangerouslySetInnerHTML={sourceHtml}
          />
        </div>

        <footer className="border-t border-neutral-800/60 bg-neutral-950/20 px-6 py-4 sm:px-8 print:hidden">
          <ReportModal documentId={doc.id} />
        </footer>
      </div>
    </div>
  );
}

/** 閲覧できない場合の案内。 */
function Notice({ message }: { message: string }) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6">
      <p role="status" className="text-neutral-300">
        {message}
      </p>
      <a
        href="/"
        className="mt-4 inline-block text-sm text-blue-400 hover:underline"
      >
        トップページへ戻る
      </a>
    </div>
  );
}

/**
 * 文書の閲覧画面。
 * 現在のパスの文書を取得し、状態に応じて、本文、解錠の画面、案内のいずれかを出す。
 *
 * 取得には、保存してある文書の閲覧トークンを使う。保護のフォルダが原因で伏せられ、
 * フォルダの閲覧トークンがある場合は、そのトークンで取得し直す。
 *
 * 画面の状態の移り変わりは次のとおりである。
 *
 * ```mermaid
 * stateDiagram-v2
 *   state "読み込み中" as Loading
 *   state "見つからない" as NotFound
 *   state "取得の失敗" as Failed
 *   state "解錠の画面（フォルダか文書）" as Locked
 *   state "本文の表示" as Ready
 *   [*] --> Loading
 *   Loading --> NotFound: ID が不正、または 404
 *   Loading --> Failed: そのほかの失敗
 *   Loading --> Locked: 保護で伏せられた
 *   Loading --> Ready: 本文を取得
 *   Locked --> Loading: 解錠して再読み込み
 * ```
 */
export function DocumentViewer() {
  const [state, setState] = useState<ViewerState>({ kind: 'loading' });

  useEffect(() => {
    const id = readDocumentId(window.location.pathname);
    if (id === '') {
      setState({ kind: 'not-found' });
      return;
    }
    let isDisposed = false;
    loadDocument(id)
      .then((result) => {
        if (isDisposed) {
          return;
        }
        setState(
          result.document.isProtected
            ? {
                kind: 'locked',
                document: result.document,
                protectedFolder: result.protectedFolder,
              }
            : { kind: 'ready', document: result.document },
        );
      })
      .catch((error: unknown) => {
        if (isDisposed) {
          return;
        }
        console.error('文書の取得に失敗:', error);
        setState({
          kind:
            error instanceof ApiError && error.status === 404
              ? 'not-found'
              : 'error',
        });
      });
    return () => {
      isDisposed = true;
    };
  }, []);

  switch (state.kind) {
    case 'loading':
      return <Notice message="文書を読み込んでいます。" />;
    case 'not-found':
      return <Notice message="文書が見つかりません。" />;
    case 'error':
      return <Notice message="文書の取得に失敗しました。" />;
    case 'locked':
      return (
        <div>
          {state.protectedFolder ? (
            <FolderUnlockCard
              folderSlug={state.protectedFolder.slug}
              folderTitle={state.protectedFolder.title}
            />
          ) : (
            <PasscodeUnlockCard
              documentId={state.document.id}
              title={state.document.title}
            />
          )}
          <div className="mt-4">
            <ReportModal documentId={state.document.id} />
          </div>
        </div>
      );
    case 'ready':
      return <ReadyDocument document={state.document} />;
  }
}

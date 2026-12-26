/**
 * クライアントサイドでのMermaid動的描画エンジンおよびDOM操作ユーティリティ。
 *
 * WorkersのCPU時間を消費しないよう、ブラウザ側で `pele` を動的遅延インポートし、
 * 高速かつ同期的にSVGを生成してDOMへマウントする。
 * 同一構文の再描画を抑制するメモリキャッシュ、構文エラー時のフォールバックUI、
 * 拡大表示モーダル、および生コードコピートグル機能を提供する。
 * SVG の配色は CSS 変数 (`--pele-*`) を参照するため、スタイルシートで決まる。
 *
 * @module
 */

import {
  MERMAID_MODAL_CLOSE_BUTTON_ID,
  MERMAID_MODAL_TITLE_ID,
  MERMAID_ZOOM_MODAL_ID,
} from '../ui/elementIds';
import { lockBackgroundScroll } from '../ui/scrollLock';

/** 図の上の操作の行のクラス。押せる高さを広げる幅では、その分の余白を詰める。印刷には出さない。 */
export const MERMAID_TOOLBAR_CLASS =
  'flex items-center justify-between border-b border-line bg-surface px-4 py-2 text-xs text-fg-muted select-none max-sm:py-0 pointer-coarse:py-0 print:hidden';

/** 図の操作のボタンのクラス。640px 未満とタッチ端末では、押せる範囲を 44px 以上にする。 */
export const MERMAID_TOOL_BUTTON_CLASS =
  'rounded-control px-2 py-1 text-xs outline-focus transition-colors hover:bg-surface-strong hover:text-heading focus-visible:outline-2 focus-visible:-outline-offset-2 max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';

/** メモリ内に保持するSVGキャッシュの最大件数。タイピング時の無制限蓄積を防ぐ。 */
export const MAX_SVG_CACHE_SIZE = 100;

/** 同一Mermaidコードの再パースを抑止するメモリ内SVGキャッシュ。 */
const svgCache = new Map<string, string>();

/** キャッシュからSVGを取得し、LRU順序を更新する。 */
function getCachedSvg(key: string): string | undefined {
  const value = svgCache.get(key);
  if (value !== undefined) {
    svgCache.delete(key);
    svgCache.set(key, value);
  }
  return value;
}

/** キャッシュへSVGを保存する。上限超過時は最も古いエントリを破棄する。 */
function setCachedSvg(key: string, value: string): void {
  if (svgCache.has(key)) {
    svgCache.delete(key);
  } else if (svgCache.size >= MAX_SVG_CACHE_SIZE) {
    const oldestKey = svgCache.keys().next().value;
    if (oldestKey !== undefined) {
      svgCache.delete(oldestKey);
    }
  }
  svgCache.set(key, value);
}

/** テスト用または明示的なキャッシュ破棄関数。 */
export function clearSvgCache(): void {
  svgCache.clear();
}

/** 現在キャッシュされているエントリ件数を返却する。 */
export function getSvgCacheSize(): number {
  return svgCache.size;
}

/** `pele` モジュールのキャッシュインスタンス。 */
let peleModule: typeof import('pele') | null = null;

/** `pele` モジュールの遅延インポート結果を保持するキャッシュ `Promise`。 */
let peleModulePromise: Promise<typeof import('pele')> | null = null;

/**
 * `pele` モジュールを動的に遅延インポートする。
 * 一度ロードされた後はメモリ内のモジュールを即座に再利用する。
 */
export async function loadPele(): Promise<typeof import('pele')> {
  if (peleModule) {
    return peleModule;
  }
  if (!peleModulePromise) {
    peleModulePromise = import('pele').then((mod) => {
      peleModule = mod;
      return mod;
    });
  }
  return peleModulePromise;
}

/** `pele` が既にメモリ上に読み込み済みであるかを判定する。 */
export function isPeleLoaded(): boolean {
  return peleModule !== null;
}

/** Mermaidレンダリング結果の型定義。 */
export interface MermaidRenderResult {
  /** 正常に生成されたインラインSVG文字列。 */
  svg?: string;
  /** レンダリング失敗時のエラーメッセージ。 */
  error?: string;
}

/**
 * `pele` が既にインポートされている場合に、Mermaidコードから同期的にSVGを生成する。
 *
 * @param code - 描画対象のMermaidコード文字列。
 * @returns SVG文字列またはエラー情報を含む結果。
 */
export function renderMermaidToSvgSync(code: string): MermaidRenderResult {
  const trimmed = code.trim();
  if (!trimmed) {
    return { error: 'ダイアグラムのコードが空です。' };
  }

  const cached = getCachedSvg(trimmed);
  if (cached) {
    return { svg: cached };
  }

  if (!peleModule) {
    return { error: 'Mermaid描画エンジンが初期化されていません。' };
  }

  try {
    const result = peleModule.render(trimmed);
    if (!result || typeof result.svg !== 'string') {
      return { error: 'SVGの生成に失敗しました。' };
    }

    setCachedSvg(trimmed, result.svg);
    return { svg: result.svg };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : '構文解析または描画処理に失敗しました。';
    return { error: message };
  }
}

/**
 * Mermaidコード文字列からSVGを生成する。
 * `pele` がロード済みの場合は同期的に高速処理し、未ロードの場合は遅延インポート後に描画する。
 *
 * @param code - 描画対象のMermaidコード文字列。
 * @returns SVG文字列またはエラー情報を含む結果。
 */
export async function renderMermaidToSvg(
  code: string,
): Promise<MermaidRenderResult> {
  const trimmed = code.trim();
  if (!trimmed) {
    return { error: 'ダイアグラムのコードが空です。' };
  }

  const cached = getCachedSvg(trimmed);
  if (cached) {
    return { svg: cached };
  }

  if (peleModule) {
    return renderMermaidToSvgSync(trimmed);
  }

  try {
    await loadPele();
    return renderMermaidToSvgSync(trimmed);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : '構文解析または描画処理に失敗しました。';
    return { error: message };
  }
}

/** クリップボードにテキストをコピーし、一時的なフィードバック表示を切り替える。 */
async function copyToClipboard(
  text: string,
  button: HTMLButtonElement,
): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    const originalText = button.getAttribute('data-original-label') || 'コピー';
    button.textContent = 'コピー完了';
    button.classList.add('text-success');

    setTimeout(() => {
      button.textContent = originalText;
      button.classList.remove('text-success');
    }, 1500);
  } catch {
    button.textContent = 'コピー失敗';
    button.classList.add('text-danger');
    setTimeout(() => {
      button.classList.remove('text-danger');
      button.textContent =
        button.getAttribute('data-original-label') || 'コピー';
    }, 1500);
  }
}

/** 開いている拡大モーダルを閉じる関数。開いていなければ `null`。 */
let closeActiveMermaidModal: (() => void) | null = null;

/**
 * 全画面の拡大モーダルを `<dialog>` 要素で作り、`showModal()` で開く。
 *
 * モーダルとして開くため、フォーカスはモーダルの中に留まり、背後の要素は操作できない。
 * Esc キーではブラウザが閉じ、閉じるボタンと図の外の余白のクリックでも閉じる。
 * 開いたときは閉じるボタンへフォーカスを移し、閉じたときは `opener` へ戻す。
 * 開いている間は背景のスクロールを止め、閉じたら開く前の設定に戻す。
 * 開いている間に再び呼ぶと、前のモーダルを閉じてから開く。
 *
 * @param svgMarkup - モーダル内に表示するSVGマークアップ文字列。
 * @param title - モーダルの題。`aria-labelledby` でモーダルの名前になる。
 * @param opener - 閉じた後にフォーカスを戻す要素。省略時は、開く前にフォーカスのあった要素。
 *   Safari はクリックしたボタンへフォーカスを移さないため、開いたボタンを渡す。
 */
export function openMermaidModal(
  svgMarkup: string,
  title: string = 'Mermaidダイアグラム',
  opener?: HTMLElement,
): void {
  closeActiveMermaidModal?.();
  const existingModal = document.getElementById(MERMAID_ZOOM_MODAL_ID);
  if (existingModal) {
    existingModal.remove();
  }

  /** 閉じた後にフォーカスを戻す要素。 */
  const returnFocusTarget =
    opener ??
    (document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null);

  /** 背後のスクロールを元に戻す関数。 */
  const unlockBackgroundScroll = lockBackgroundScroll();

  /**
   * モーダルの外枠の要素。
   *
   * 閉じた `<dialog>` を隠すブラウザの既定の `display: none` を打ち消さないよう、`flex` は開いている間に限る。
   * 既定の幅と高さの上限、文字色 (`CanvasText`) も打ち消す。
   * 自身の背景で画面を覆うため、既定の `::backdrop` の半透明の黒は透明にし、重ねて暗くしない。
   */
  const modalDialog = document.createElement('dialog');
  modalDialog.id = MERMAID_ZOOM_MODAL_ID;
  modalDialog.setAttribute('aria-labelledby', MERMAID_MODAL_TITLE_ID);
  modalDialog.className =
    'fixed inset-0 z-50 size-full max-h-none max-w-none flex-col bg-neutral-950/85 text-inherit backdrop-blur-md backdrop:bg-transparent p-4 sm:p-6 animate-fade-in open:flex';

  /** モーダルヘッダー領域要素。 */
  const header = document.createElement('div');
  header.className =
    'flex items-center justify-between border-b border-neutral-800 pb-3 text-neutral-200';

  /** タイトル表示コンテナ要素。 */
  const titleWrapper = document.createElement('div');
  titleWrapper.className = 'flex items-center gap-2';
  /** モーダルの題の要素。モーダルの名前として `aria-labelledby` から参照する。 */
  const titleHeading = document.createElement('h2');
  titleHeading.id = MERMAID_MODAL_TITLE_ID;
  titleHeading.className =
    'text-xs font-semibold uppercase tracking-wider text-neutral-400';
  titleHeading.textContent = title;
  titleWrapper.appendChild(titleHeading);

  /** モーダル閉じるボタン要素。 */
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = MERMAID_MODAL_CLOSE_BUTTON_ID;
  closeBtn.className =
    'inline-flex size-8 items-center justify-center rounded-control text-fg-muted outline-focus transition-colors hover:bg-surface-strong hover:text-heading focus-visible:outline-2 max-sm:size-11 pointer-coarse:size-11';
  closeBtn.setAttribute('aria-label', '閉じる');
  closeBtn.innerHTML = `
    <svg class="size-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
    </svg>
  `;

  header.appendChild(titleWrapper);
  header.appendChild(closeBtn);
  modalDialog.appendChild(header);

  /** SVGコンテンツ領域要素。 */
  const contentArea = document.createElement('div');
  contentArea.className =
    'flex-1 overflow-auto p-4 flex items-center justify-center';
  const svgWrapper = document.createElement('div');
  svgWrapper.className =
    'max-w-none max-h-none overflow-auto p-2 sm:p-6 [&>svg]:max-w-none [&>svg]:h-auto';
  svgWrapper.innerHTML = svgMarkup;
  contentArea.appendChild(svgWrapper);
  modalDialog.appendChild(contentArea);

  /** 閉じる処理を済ませたか。閉じる経路が重なっても、後始末を 1 回に限る。 */
  let isClosed = false;

  /**
   * モーダルを閉じて DOM から除き、背景のスクロールとフォーカスを戻す。
   *
   * Esc キーで閉じた場合は、ブラウザが `close` イベントを送った後に呼ばれる。
   */
  const closeModal = () => {
    if (isClosed) {
      return;
    }
    isClosed = true;
    if (closeActiveMermaidModal === closeModal) {
      closeActiveMermaidModal = null;
    }
    modalDialog.removeEventListener('close', closeModal);
    if (modalDialog.open) {
      modalDialog.close();
    }
    modalDialog.remove();
    unlockBackgroundScroll();
    returnFocusTarget?.focus();
  };

  closeBtn.addEventListener('click', closeModal);

  /** ダイアグラム本体(SVG要素)およびヘッダー領域以外の余白クリック時にモーダルを閉じるハンドラー。 */
  const handleOverlayClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (!target || header.contains(target) || target.closest('svg')) {
      return;
    }
    closeModal();
  };

  modalDialog.addEventListener('click', handleOverlayClick);
  modalDialog.addEventListener('close', closeModal);

  document.body.appendChild(modalDialog);
  modalDialog.showModal();
  closeBtn.focus();
  closeActiveMermaidModal = closeModal;
}

/** 各要素の描画リクエスト競合を検知・制御するためのインクリメンタルシーケンス番号。 */
let renderRequestSeq = 0;

/**
 * 単一の `.mermaid-block` 要素を解析し、SVGおよびインタラクティブUIを展開する。
 *
 * @param container - 対象の `.mermaid-block` コンテナ要素。
 */
export async function renderMermaidElement(
  container: HTMLElement,
): Promise<void> {
  if (container.getAttribute('data-mermaid-rendered') === 'true') {
    return;
  }

  const rawCode =
    container.getAttribute('data-mermaid-code') ||
    container.querySelector('pre.mermaid')?.getAttribute('data-mermaid-code') ||
    container.querySelector('code')?.textContent ||
    '';

  const trimmed = rawCode.trim();
  if (!trimmed) {
    return;
  }

  const wasConnected =
    'isConnected' in container ? container.isConnected : true;
  const currentRequestId = String(++renderRequestSeq);
  container.setAttribute('data-render-id', currentRequestId);

  const { svg, error } = await renderMermaidToSvg(trimmed);

  if (
    (wasConnected && 'isConnected' in container && !container.isConnected) ||
    container.getAttribute('data-render-id') !== currentRequestId
  ) {
    return;
  }

  container.setAttribute('data-mermaid-rendered', 'true');

  container.innerHTML = '';

  /** 上部操作ツールバー要素。 */
  const toolbar = document.createElement('div');
  toolbar.className = MERMAID_TOOLBAR_CLASS;

  /** 状態またはダイアグラム種別を示すバッジ領域。 */
  const leftBadge = document.createElement('div');
  leftBadge.className = 'flex items-center gap-2';

  if (error) {
    leftBadge.innerHTML = `
      <span class="inline-flex items-center gap-1.5 rounded bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger border border-danger/40">
        <svg class="size-3.5" viewBox="0 0 20 20" fill="currentColor">
          <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clip-rule="evenodd" />
        </svg>
        Mermaid構文エラー
      </span>
    `;
  } else {
    leftBadge.innerHTML = `
      <span class="font-mono text-xs font-medium tracking-wide">
        Mermaid
      </span>
    `;
  }

  /** 操作ボタン群を保持するコンテナ要素。 */
  const rightActions = document.createElement('div');
  rightActions.className = 'flex items-center gap-2';

  /** 原本コードをクリップボードにコピーするボタン要素。 */
  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = MERMAID_TOOL_BUTTON_CLASS;
  copyBtn.textContent = 'コピー';
  copyBtn.setAttribute('data-original-label', 'コピー');
  copyBtn.addEventListener('click', () => copyToClipboard(trimmed, copyBtn));
  rightActions.appendChild(copyBtn);

  /** 図とコードの表示切り替えボタン要素。 */
  let toggleCodeBtn: HTMLButtonElement | null = null;
  /** 全画面拡大モーダルを起動するボタン要素。 */
  let zoomBtn: HTMLButtonElement | null = null;

  if (!error && svg) {
    toggleCodeBtn = document.createElement('button');
    toggleCodeBtn.type = 'button';
    toggleCodeBtn.className = MERMAID_TOOL_BUTTON_CLASS;
    toggleCodeBtn.textContent = 'コード';
    rightActions.appendChild(toggleCodeBtn);

    zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = MERMAID_TOOL_BUTTON_CLASS;
    zoomBtn.textContent = '拡大';
    zoomBtn.addEventListener('click', (event) =>
      openMermaidModal(
        svg,
        undefined,
        event.currentTarget as HTMLButtonElement,
      ),
    );
    rightActions.appendChild(zoomBtn);
  }

  toolbar.appendChild(leftBadge);
  toolbar.appendChild(rightActions);
  container.appendChild(toolbar);

  if (error || !svg) {
    /** エラー詳細メッセージ表示領域。 */
    const errorNotice = document.createElement('div');
    errorNotice.className =
      'border-b border-danger/40 bg-danger/10 px-4 py-2 font-mono text-xs text-red-300 print:bg-transparent print:text-red-800';
    errorNotice.textContent = error || 'ダイアグラムを描画できませんでした。';
    container.appendChild(errorNotice);

    /** フォールバック用の原本コードコンテナ。 */
    const rawContainer = document.createElement('div');
    rawContainer.className =
      'p-4 overflow-x-auto bg-neutral-950/80 print:bg-transparent';
    const pre = document.createElement('pre');
    pre.className = 'font-mono text-xs text-neutral-300';
    pre.textContent = trimmed;
    rawContainer.appendChild(pre);
    container.appendChild(rawContainer);
  } else {
    /** 描画されたSVGを展開するコンテナ要素。 */
    const renderedArea = document.createElement('div');
    renderedArea.className = 'mermaid-rendered';
    renderedArea.innerHTML = svg;
    container.appendChild(renderedArea);

    /** トグル表示用の原本コードコンテナ要素。 */
    const codeArea = document.createElement('div');
    codeArea.className =
      'hidden p-4 overflow-x-auto bg-neutral-950/80 print:bg-transparent';
    const pre = document.createElement('pre');
    pre.className = 'font-mono text-xs text-neutral-300';
    pre.textContent = trimmed;
    codeArea.appendChild(pre);
    container.appendChild(codeArea);

    let isShowingCode = false;
    toggleCodeBtn?.addEventListener('click', () => {
      isShowingCode = !isShowingCode;
      if (isShowingCode) {
        renderedArea.classList.add('hidden');
        codeArea.classList.remove('hidden');
        if (toggleCodeBtn) {
          toggleCodeBtn.textContent = '図を表示';
        }
      } else {
        renderedArea.classList.remove('hidden');
        codeArea.classList.add('hidden');
        if (toggleCodeBtn) {
          toggleCodeBtn.textContent = 'コード';
        }
      }
    });
  }
}

/**
 * 指定したルート要素配下のすべての `.mermaid-block` を走査して描画を実行する。
 *
 * @param root - 走査対象のルート要素。デフォルトは `document`。
 */
export async function renderAllMermaidBlocks(
  root: ParentNode = document,
): Promise<void> {
  const elements = root.querySelectorAll<HTMLElement>(
    '.mermaid-block:not([data-mermaid-rendered="true"])',
  );

  if (elements.length === 0) {
    return;
  }

  for (const el of Array.from(elements)) {
    await renderMermaidElement(el);
  }
}

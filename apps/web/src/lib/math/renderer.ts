/**
 * ブラウザ側で数式を描画するユーティリティ。
 *
 * サーバー側の Markdown の描画は、数式を LaTeX の原文のまま `.math-source` の要素として出力する。
 * このモジュールは、その要素があるときだけ Temml を動的に読み込み、MathML に置き換える。
 * 描画を Workers ではなくブラウザで行うため、Workers の CPU 時間とバンドルの大きさは増えない。
 *
 * 横に長い数式は、行内なら 2 項演算子や関係演算子の後ろで折り返し、別行立てなら本文の幅に収まるまで文字を縮める。
 * 選択した数式をコピーしたときに、MathML の文字ではなく TeX の原文がクリップボードに入るようにする処理も持つ。
 *
 * @module
 */

import { subscribePrintEvents } from '../ui/printEvents';
import {
  MATH_DISPLAY_CLASS,
  MATH_ERROR_CLASS,
  MATH_INLINE_CLASS,
  MATH_SOURCE_CLASS,
  MATH_TEX_ATTRIBUTE,
} from './constants';

/** Temml の本体の型。 */
type TemmlModule = typeof import('./engine').default;

/** Temml の描画のオプション。 */
type TemmlOptions = NonNullable<Parameters<TemmlModule['render']>[2]>;

/** 読み込み済みの Temml。 */
let temmlModule: TemmlModule | null = null;

/** 読み込み中の Temml の `Promise`。同時に呼ばれても読み込みを 1 回にする。 */
let temmlModulePromise: Promise<TemmlModule> | null = null;

/** コピーの処理を登録済みの文書。 */
const documentsWithCopyHandler = new WeakSet<Document>();

/** 印刷の前後の数式の収め直しを登録済みの文書。 */
const documentsWithPrintFit = new WeakSet<Document>();

/**
 * 数式の描画に共通のオプション。
 *
 * - `throwOnError`: 構文の誤りを例外で受け取り、原文を残して失敗を示す
 * - `trust`: `\href` などのリンクや HTML の属性を出力するコマンドを無効にする (Temml の既定と同じ)
 * - `annotate`: 付けない。Temml は TeX の注釈を付けると行内の数式の折り返しを無効にするため、コピーに使う原文は外側の要素の属性 (`MATH_TEX_ATTRIBUTE`) に持たせる
 * - `wrap`: 行内の数式を、TeX と同じく 2 項演算子と関係演算子の後ろで折り返せるようにする。Temml は別行立ての数式では折り返さない
 */
const BASE_RENDER_OPTIONS: TemmlOptions = {
  throwOnError: true,
  trust: false,
  annotate: false,
  wrap: 'tex',
};

/**
 * 別行立ての数式を縮める下限 (元の大きさに対する比)。
 * これより小さくすると読めなくなるため、下限で収まらない数式は横のスクロールで読ませる。
 */
export const MIN_DISPLAY_MATH_SCALE = 0.5;

/** 縮めた後に測り直して、さらに縮める回数の上限 (最初の指定を含む)。 */
const MAX_DISPLAY_MATH_FIT_ATTEMPTS = 4;

/** 別行立ての数式の、最後に調整したときの外側の要素の幅 (px)。 */
const fittedDisplayWidths = new WeakMap<Element, number>();

/** 別行立ての数式の幅の変化を監視する `ResizeObserver`。最初の監視の対象を登録するときに作る。 */
let displayMathObserver: ResizeObserver | null = null;

/** TeX の原文を持つ、描画した数式の外側の要素を探すセレクタ。 */
const RENDERED_MATH_SELECTOR = `[${MATH_TEX_ATTRIBUTE}]`;

/** コピーする範囲から除く、選択できない装飾の要素 (行のアンカーと、コード行の行番号)。 */
const NON_SELECTABLE_SELECTOR = '.line-anchor, .line-number';

/**
 * コピーの文字を作る間だけ、数式の位置に置く目印の前後の文字 (Unicode の私用領域)。
 * 描画上の改行を読む `innerText` は連続する空白や改行をまとめるため、TeX の原文は読んだ後で目印と差し替える。
 */
const TEX_PLACEHOLDER_START = '\uE000';
const TEX_PLACEHOLDER_END = '\uE001';
const TEX_PLACEHOLDER_PATTERN = /\uE000(\d+)\uE001/g;

/**
 * Temml と数式の CSS を動的に読み込む。
 * 読み込み済みの場合は、同じモジュールを返す。読み込みに失敗した場合は、次の呼び出しで読み込み直す。
 */
export async function loadTemml(): Promise<TemmlModule> {
  if (temmlModule) {
    return temmlModule;
  }
  if (!temmlModulePromise) {
    temmlModulePromise = import('./engine')
      .then((mod) => {
        temmlModule = mod.default;
        return mod.default;
      })
      .catch((error: unknown) => {
        temmlModulePromise = null;
        throw error;
      });
  }
  return temmlModulePromise;
}

/** Temml を読み込み済みかを返す。 */
export function isTemmlLoaded(): boolean {
  return temmlModule !== null;
}

/**
 * 数式の原文の要素を 1 つ描画し、MathML を持つ要素に置き換える。
 *
 * 行内の数式は `span.math-inline`、別行立ての数式は `div.math-display` に置き換え、TeX の原文を `MATH_TEX_ATTRIBUTE` の属性に持たせる。
 * 描画に失敗した場合は、原文の要素を残して `math-error` のクラスと、失敗の理由の `title` を付ける。
 *
 * @param sourceEl - `.math-source` の要素。
 * @param temml - 読み込み済みの Temml。
 * @returns 置き換えた後の要素。描画に失敗した場合は `null`。
 */
export function renderMathElement(
  sourceEl: Element,
  temml: TemmlModule,
): HTMLElement | null {
  const isDisplay = sourceEl.classList.contains(MATH_DISPLAY_CLASS);
  const tex = sourceEl.textContent ?? '';
  const mathContainer = sourceEl.ownerDocument.createElement(
    isDisplay ? 'div' : 'span',
  );
  mathContainer.className = isDisplay ? MATH_DISPLAY_CLASS : MATH_INLINE_CLASS;

  try {
    temml.render(tex, mathContainer, {
      ...BASE_RENDER_OPTIONS,
      displayMode: isDisplay,
    });
  } catch (error) {
    const reason = (
      error instanceof Error ? error.message : String(error)
    ).trim();
    sourceEl.classList.remove(MATH_SOURCE_CLASS);
    sourceEl.classList.add(MATH_ERROR_CLASS);
    sourceEl.setAttribute('title', `数式の描画に失敗しました。${reason}`);
    return null;
  }

  mathContainer.setAttribute(MATH_TEX_ATTRIBUTE, tex);
  sourceEl.replaceWith(mathContainer);
  return mathContainer;
}

/**
 * 指定範囲の中にある、描画前の数式をすべて描画する。
 *
 * 数式が無い場合は Temml を読み込まない。描画済みの数式と、描画に失敗した数式は `.math-source` を持たないため対象にならない。
 * 読み込みを待つ間に文書から外れた要素 (編集画面のプレビューの更新など) は描画しない。
 * 描画した別行立ての数式は、幅の変化を監視し、本文の幅に収まるように文字を縮める (`fitDisplayMath`)。
 * 描画の前に、選択した数式を TeX の原文でコピーする処理を文書へ登録する。
 * Temml の読み込みに失敗した場合は、原文を表示したままエラーを記録する。
 *
 * @param root - 数式を探す範囲。既定は文書全体。
 */
export async function renderAllMathBlocks(
  root: ParentNode = document,
): Promise<void> {
  const sources = Array.from(root.querySelectorAll(`.${MATH_SOURCE_CLASS}`));
  if (sources.length === 0) {
    return;
  }

  let temml: TemmlModule;
  try {
    temml = await loadTemml();
  } catch (error) {
    console.error('数式の描画エンジンの読み込みに失敗しました。', error);
    return;
  }

  const ownerDocument = (root as Node).ownerDocument ?? (root as Document);
  installMathCopyHandler(ownerDocument);
  installMathPrintFit(ownerDocument);

  for (const sourceEl of sources) {
    if (!sourceEl.isConnected) {
      continue;
    }
    const rendered = renderMathElement(sourceEl, temml);
    if (rendered?.classList.contains(MATH_DISPLAY_CLASS)) {
      observeDisplayMath(rendered);
    }
  }
}

/**
 * 印刷のときに、別行立ての数式を収める幅 (px)。
 * 印刷の紙面の幅は、紙の大きさと余白で決まり、印刷が始まる前には測れない。
 * A4 の縦 (余白 14mm) の本文の幅は約 688px で、Letter の縦はそれより広いため、狭い方の値から少し引いた値にする。
 */
export const PRINT_DISPLAY_MATH_MAX_WIDTH_PX = 680;

/** 字下げを引いた後の、印刷のときに数式を収める幅の下限 (px)。 */
const MIN_PRINT_DISPLAY_MATH_WIDTH_PX = 200;

/** 別行立ての数式を縮める大きさの計算に使う測定値。 */
export interface DisplayMathMeasure {
  /** 縮める前の文字の大きさ (px)。 */
  baseFontSize: number;
  /** 数式を置ける幅 (px)。外側の要素の `clientWidth`。 */
  availableWidth: number;
  /** 縮める前の大きさでの、数式の本来の幅 (px)。 */
  naturalWidth: number;
}

/**
 * 別行立ての数式を、使える幅に収めるための文字の大きさを求める。
 *
 * 数式の幅は文字の大きさにほぼ比例するため、幅の比で縮める。はみ出さないよう 0.01px 単位で切り捨てる。
 * 縮める下限は `MIN_DISPLAY_MATH_SCALE` で、下限で収まらない分は横のスクロールに任せる。
 *
 * @param measure - 測定値。
 * @returns 指定する文字の大きさ (px)。収まる場合と、幅を測れない (非表示の) 場合は `null` (元の大きさのまま)。
 */
export function computeDisplayMathFontSize(
  measure: DisplayMathMeasure,
): number | null {
  const { baseFontSize, availableWidth, naturalWidth } = measure;
  if (
    !(baseFontSize > 0) ||
    !(availableWidth > 0) ||
    !(naturalWidth > availableWidth)
  ) {
    return null;
  }
  const scale = Math.max(MIN_DISPLAY_MATH_SCALE, availableWidth / naturalWidth);
  return Math.floor(baseFontSize * scale * 100) / 100;
}

/**
 * 別行立ての数式が本文の幅からはみ出す場合に、収まる大きさまで文字を縮める。
 * 幅が広がって収まるようになった場合は、指定を外して元の大きさに戻す。
 *
 * 毎回、指定を外した元の大きさで本来の幅を測る。縮めた後の幅から換算すると、文字の大きさに比例しない部分 (余白など) の分だけ値がずれ、調整のたびに大きさが揺れる。
 * 数式の幅は文字の大きさに正確には比例しないため、縮めた後に測り直し、まだはみ出す場合はさらに縮める (`MAX_DISPLAY_MATH_FIT_ATTEMPTS` 回まで)。
 * 下限 (`MIN_DISPLAY_MATH_SCALE`) で収まらない分は、横のスクロールに任せる。
 *
 * @param displayEl - `div.math-display` の要素。
 * @param targetWidth - 収める幅 (px)。既定は要素の幅 (`clientWidth`)。印刷の紙面の幅など、要素の幅と別の幅に収めるときに指定する。
 */
export function fitDisplayMath(
  displayEl: HTMLElement,
  targetWidth: number = displayEl.clientWidth,
): void {
  const math = displayEl.querySelector('math');
  const content = math?.firstElementChild;
  const view = displayEl.ownerDocument.defaultView;
  if (!math || !content || !view) {
    return;
  }
  math.style.fontSize = '';
  const baseFontSize = parseFloat(view.getComputedStyle(math).fontSize);
  const availableWidth = targetWidth;
  let fontSize = computeDisplayMathFontSize({
    baseFontSize,
    availableWidth,
    naturalWidth: content.getBoundingClientRect().width,
  });
  const minFontSize = baseFontSize * MIN_DISPLAY_MATH_SCALE;
  let attempts = 0;
  while (fontSize !== null) {
    math.style.fontSize = `${fontSize}px`;
    attempts += 1;
    const fittedWidth = content.getBoundingClientRect().width;
    if (
      fittedWidth <= availableWidth ||
      fontSize <= minFontSize ||
      attempts >= MAX_DISPLAY_MATH_FIT_ATTEMPTS
    ) {
      return;
    }
    const scaledFontSize =
      Math.floor(((fontSize * availableWidth) / fittedWidth) * 100) / 100;
    fontSize = Math.max(minFontSize, Math.min(scaledFontSize, fontSize - 0.01));
  }
}

/**
 * 別行立ての数式の幅の変化を監視し、外側の要素の幅が変わるたびに `fitDisplayMath` で調整する。
 *
 * `ResizeObserver` は監視を始めた直後にも通知するため、最初の調整もこの通知で行う。
 * 文字の大きさを変えると外側の要素の高さ (はみ出したときのスクロールバーを含む) が変わり、再び通知される。
 * 幅が前回の調整と同じ通知では調整し直さず、縮めては戻す繰り返しを防ぐ。
 * 文書から外れた要素は監視をやめる。`ResizeObserver` の無い環境では、その場で 1 回だけ調整する。
 *
 * @param displayEl - `div.math-display` の要素。
 */
function observeDisplayMath(displayEl: HTMLElement): void {
  if (typeof ResizeObserver === 'undefined') {
    fitDisplayMath(displayEl);
    return;
  }
  if (!displayMathObserver) {
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        if (!target.isConnected) {
          observer.unobserve(target);
          fittedDisplayWidths.delete(target);
          continue;
        }
        const observedEl = target as HTMLElement;
        const availableWidth = observedEl.clientWidth;
        if (fittedDisplayWidths.get(observedEl) === availableWidth) {
          continue;
        }
        fittedDisplayWidths.set(observedEl, availableWidth);
        fitDisplayMath(observedEl);
      }
    });
    displayMathObserver = observer;
  }
  displayMathObserver.observe(displayEl);
}

/** ノードを含む、描画した数式の外側の要素を返す。無い場合は `null`。 */
function closestRenderedMath(node: Node): Element | null {
  const element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  return element?.closest(RENDERED_MATH_SELECTOR) ?? null;
}

/**
 * 要素を画面の外で一時的に描画し、描画上の改行を含む文字 (`innerText`) を読む。
 *
 * 段落や項目の区切りの改行は、`textContent` には無く、描画した要素の `innerText` にだけ現れる。
 * 読んだ後は文書から取り除くため、画面には表示されない。`body` の無い文書では `textContent` を返す。
 *
 * @param doc - 一時的に描画する文書。
 * @param fragment - 読む内容。文書へ移すため、呼び出した後は空になる。
 * @returns 描画上の改行を含む文字。
 */
function readRenderedText(doc: Document, fragment: DocumentFragment): string {
  if (!doc.body) {
    return fragment.textContent ?? '';
  }
  const offscreen = doc.createElement('div');
  offscreen.setAttribute('aria-hidden', 'true');
  offscreen.style.position = 'fixed';
  offscreen.style.top = '0';
  offscreen.style.left = '-100000px';
  offscreen.style.pointerEvents = 'none';
  offscreen.appendChild(fragment);
  doc.body.appendChild(offscreen);
  try {
    return offscreen.innerText;
  } finally {
    offscreen.remove();
  }
}

/**
 * 選択範囲の複製の中の数式を TeX の原文に置き換え、プレーンテキストにして返す。
 *
 * 行内の数式は `$...$`、別行立ての数式は前後に `$$` の行を置いた形にする。貼り付けた先で Markdown の数式として読める。
 * 段落や項目の区切りは、ブラウザの既定のコピーと同じく描画上の改行で残す。
 * 選択できない装飾の要素 (行のアンカーと行番号) は除く。描画に失敗した数式は、原文の文字がそのまま残る。
 * 引数の `fragment` を書き換え、呼び出した後は空になる。
 *
 * @param fragment - `Range#cloneContents` で得た選択範囲の複製。
 * @returns クリップボードに入れるプレーンテキスト。
 */
export function replaceMathWithTex(fragment: DocumentFragment): string {
  const doc = fragment.ownerDocument;
  fragment.querySelectorAll(NON_SELECTABLE_SELECTOR).forEach((el) => {
    el.remove();
  });
  const texTexts: string[] = [];
  fragment.querySelectorAll(RENDERED_MATH_SELECTOR).forEach((mathContainer) => {
    const tex = mathContainer.getAttribute(MATH_TEX_ATTRIBUTE) ?? '';
    const isDisplay = mathContainer.classList.contains(MATH_DISPLAY_CLASS);
    const placeholder = `${TEX_PLACEHOLDER_START}${texTexts.length}${TEX_PLACEHOLDER_END}`;
    texTexts.push(isDisplay ? `$$\n${tex}\n$$` : `$${tex}$`);
    if (isDisplay) {
      const block = doc.createElement('div');
      block.textContent = placeholder;
      mathContainer.replaceWith(block);
    } else {
      mathContainer.replaceWith(placeholder);
    }
  });
  return readRenderedText(doc, fragment).replace(
    TEX_PLACEHOLDER_PATTERN,
    (_placeholder, index: string) => texTexts[Number(index)] ?? '',
  );
}

/**
 * 選択した数式を TeX の原文でコピーする `copy` イベントの処理を作る。
 *
 * 選択の始まりや終わりが数式の途中にある場合は、数式全体を含むように広げる (画面の選択範囲は変えない)。
 * 選択に描画した数式が無い場合は、ブラウザの既定のコピーに任せる。
 * プレーンテキストは `replaceMathWithTex` で作り、HTML は MathML を含めたまま入れる。
 *
 * @param doc - 選択範囲を読む文書。
 * @returns `copy` イベントの処理。
 */
export function createMathCopyHandler(
  doc: Document,
): (event: ClipboardEvent) => void {
  return (event) => {
    const selection = doc.getSelection();
    if (
      !selection ||
      selection.isCollapsed ||
      selection.rangeCount === 0 ||
      !event.clipboardData
    ) {
      return;
    }

    const range = selection.getRangeAt(0).cloneRange();
    const startMath = closestRenderedMath(range.startContainer);
    if (startMath) {
      range.setStartBefore(startMath);
    }
    const endMath = closestRenderedMath(range.endContainer);
    if (endMath) {
      range.setEndAfter(endMath);
    }

    const fragment = range.cloneContents();
    if (!fragment.querySelector(RENDERED_MATH_SELECTOR)) {
      return;
    }
    fragment.querySelectorAll(NON_SELECTABLE_SELECTOR).forEach((el) => {
      el.remove();
    });

    const htmlWrapper = doc.createElement('div');
    htmlWrapper.appendChild(fragment.cloneNode(true));

    event.clipboardData.setData('text/html', htmlWrapper.innerHTML);
    event.clipboardData.setData('text/plain', replaceMathWithTex(fragment));
    event.preventDefault();
  };
}

/**
 * 印刷の前後で、別行立ての数式を紙面の幅に収め直す処理を、文書に 1 回だけ登録する。
 *
 * 画面の幅に合わせて縮めた数式は、画面より狭い紙面ではみ出す。
 * 印刷の前に紙面の幅 (`PRINT_DISPLAY_MATH_MAX_WIDTH_PX`) に収め直し、印刷の後に画面の幅へ戻す。
 * 印刷の紙面の幅では `ResizeObserver` が通知されないため、印刷の前後の通知 (`subscribePrintEvents`) を使う。
 *
 * @param doc - 登録先の文書。
 */
export function installMathPrintFit(doc: Document): void {
  const view = doc.defaultView;
  if (!view || documentsWithPrintFit.has(doc)) {
    return;
  }
  documentsWithPrintFit.add(doc);
  subscribePrintEvents(view, {
    onBeforePrint: () => refitDisplayMathForPrint(doc),
    onAfterPrint: () => refitDisplayMathAfterPrint(doc),
  });
}

/**
 * 文書の別行立ての数式を、印刷の紙面の幅 (`PRINT_DISPLAY_MATH_MAX_WIDTH_PX`) に収め直す。
 *
 * 画面が紙面より狭い端末でも、紙面の幅に合わせて大きさを決める。数式が非表示 (本文のタブを隠している間など) だと
 * 幅を測れないため、本文を表示してから呼ぶ。
 *
 * @param doc - 対象の文書。
 */
export function refitDisplayMathForPrint(doc: Document): void {
  for (const displayEl of doc.querySelectorAll<HTMLElement>(
    `.${MATH_DISPLAY_CLASS}`,
  )) {
    // 箇条書きや引用の中の数式は、本文より狭い。本文の幅との差 (字下げ) を、紙面の幅から引く。
    const article = displayEl.closest('article');
    const indent = article
      ? Math.max(0, article.clientWidth - displayEl.clientWidth)
      : 0;
    fitDisplayMath(
      displayEl,
      Math.max(
        MIN_PRINT_DISPLAY_MATH_WIDTH_PX,
        PRINT_DISPLAY_MATH_MAX_WIDTH_PX - indent,
      ),
    );
  }
}

/**
 * 印刷の後に、文書の別行立ての数式を、本文の幅に収め直す。
 *
 * @param doc - 対象の文書。
 */
export function refitDisplayMathAfterPrint(doc: Document): void {
  for (const displayEl of doc.querySelectorAll<HTMLElement>(
    `.${MATH_DISPLAY_CLASS}`,
  )) {
    fitDisplayMath(displayEl);
  }
}

/**
 * 選択した数式を TeX の原文でコピーする処理を、文書に 1 回だけ登録する。
 *
 * @param doc - 登録先の文書。
 */
export function installMathCopyHandler(doc: Document): void {
  if (documentsWithCopyHandler.has(doc)) {
    return;
  }
  documentsWithCopyHandler.add(doc);
  doc.addEventListener('copy', createMathCopyHandler(doc));
}

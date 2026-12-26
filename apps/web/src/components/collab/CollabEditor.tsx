/**
 * 同時編集の本文のエディタ (CodeMirror 6 と `y-codemirror.next`)。
 *
 * CodeMirror は大きいため、この部品は `React.lazy` で読み込み、同時編集の画面だけに載せる。
 * 本文の変更と他の参加者のカーソルは、`y-codemirror.next` が文書 (`Y.Text`) と awareness へ結び付ける。
 * 取り消しとやり直しも、自分の変更だけを対象に、`y-codemirror.next` が受け持つ。
 *
 * @module
 */

import { defaultKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useEffect, useRef } from 'react';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import type { CollabSession } from '../../lib/collab/session';

/** `CollabEditor` の props。 */
export interface CollabEditorProps {
  /** 参加の部品。 */
  session: CollabSession;
  /** 編集できるか。同期が済んでいない間や、閲覧のみの端末では `false`。 */
  editable: boolean;
  /** 読み上げに使う、本文の欄の名前。 */
  label: string;
  /**
   * 画像の貼り付けやドロップを受け取る。指定した場合、画像を含む操作は、エディタが取り込まず、この関数へ渡す。
   * 編集できない間は、呼ばない。
   */
  onImageFiles?: (files: File[], position: number) => void;
  /** 編集できるようになったときに呼ぶ。`true` を返すと、本文へフォーカスを移す。 */
  shouldTakeFocus?: () => boolean;
}

/** 変換の確定から、他の参加者のカーソルの通知の保留を解除するまでの待ち時間 (ミリ秒)。 */
const COMPOSITION_RELEASE_DELAY_MS = 100;

/**
 * 見出しや強調などの色。暗い背景で読めるよう、既存の編集画面の配色に合わせた。
 * 役割のある色は、`global.css` の `@theme` の変数を参照する。
 */
const highlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--color-heading)', fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, color: '#60a5fa' },
  { tag: tags.url, color: '#60a5fa' },
  { tag: tags.monospace, color: '#d4d4d4' },
  { tag: tags.quote, color: 'var(--color-fg-muted)' },
  { tag: tags.processingInstruction, color: 'var(--color-fg-subtle)' },
  { tag: tags.contentSeparator, color: 'var(--color-fg-subtle)' },
]);

/** エディタの見た目。 */
const editorTheme = EditorView.theme(
  {
    '&': {
      color: 'var(--color-fg)',
      backgroundColor: 'var(--color-canvas)',
      fontSize: '14px',
      height: '100%',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
      lineHeight: '1.7',
      overflow: 'auto',
    },
    '.cm-content': { padding: '16px', caretColor: 'var(--color-fg)' },
    '.cm-cursor': { borderLeftColor: 'var(--color-fg)' },
    '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
      { backgroundColor: '#1d4ed855' },
  },
  { dark: true },
);

/**
 * 同時編集の本文のエディタ。
 *
 * @param props - 参加の部品と、編集の可否。
 */
export default function CollabEditor({
  session,
  editable,
  label,
  onImageFiles,
  shouldTakeFocus,
}: CollabEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const editableCompartment = useRef(new Compartment());
  const labelCompartment = useRef(new Compartment());
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const labelRef = useRef(label);
  labelRef.current = label;
  const onImageFilesRef = useRef(onImageFiles);
  onImageFilesRef.current = onImageFiles;
  const shouldTakeFocusRef = useRef(shouldTakeFocus);
  shouldTakeFocusRef.current = shouldTakeFocus;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const { gate, ytext } = session;
    /** 変換の確定の直後に、保留の解除を予約するタイマー。 */
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          keymap.of([...yUndoManagerKeymap, ...defaultKeymap]),
          markdown(),
          syntaxHighlighting(highlightStyle),
          editorTheme,
          EditorView.lineWrapping,
          labelCompartment.current.of(labelExtension(labelRef.current)),
          yCollab(ytext, gate.awareness),
          editableCompartment.current.of(
            editableExtensions(editableRef.current),
          ),
          // 文字の変換中に、他の参加者のカーソルの装飾を更新すると、変換の表示を乱すことがある。
          // 変換が終わるまで、更新の通知を保留する。
          EditorView.domEventHandlers({
            compositionstart: () => {
              // 確定の直後に次の変換が始まった場合は、予約した解除を取り消す。
              if (releaseTimer !== null) {
                clearTimeout(releaseTimer);
                releaseTimer = null;
              }
              gate.setBlocked(true);
              return false;
            },
            compositionend: () => {
              // 確定に伴う入力イベントや DOM の更新が、ブラウザによって前後する。
              // その後に届くよう、少し待ってから保留を解除する。
              releaseTimer = setTimeout(() => {
                releaseTimer = null;
                gate.setBlocked(false);
              }, COMPOSITION_RELEASE_DELAY_MS);
              return false;
            },
            // 画像は、本文に取り込まず、アップロードの後に参照として挿入する。
            paste: (event, view) => {
              const files = pickImageFiles(event.clipboardData?.files);
              // 表計算や Web ページからのコピーは、画像と文字の両方を載せる。文字があれば、文字として貼り付ける。
              const hasText = Boolean(
                event.clipboardData?.getData('text/plain'),
              );
              if (
                files.length === 0 ||
                hasText ||
                !editableRef.current ||
                !onImageFilesRef.current
              ) {
                return false;
              }
              event.preventDefault();
              onImageFilesRef.current(files, view.state.selection.main.head);
              return true;
            },
            drop: (event, view) => {
              const files = pickImageFiles(event.dataTransfer?.files);
              if (
                files.length === 0 ||
                !editableRef.current ||
                !onImageFilesRef.current
              ) {
                return false;
              }
              event.preventDefault();
              const position =
                view.posAtCoords({ x: event.clientX, y: event.clientY }) ??
                view.state.selection.main.head;
              onImageFilesRef.current(files, position);
              return true;
            },
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      if (releaseTimer !== null) {
        clearTimeout(releaseTimer);
      }
      gate.setBlocked(false);
      view.destroy();
      viewRef.current = null;
    };
  }, [session]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: labelCompartment.current.reconfigure(labelExtension(label)),
    });
  }, [label]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: editableCompartment.current.reconfigure(
        editableExtensions(editable),
      ),
    });
    if (editable && shouldTakeFocusRef.current?.()) {
      viewRef.current?.focus();
    }
  }, [editable]);

  return <div ref={hostRef} className="h-full min-h-0" data-collab-editor />;
}

/** ファイルの一覧から、画像だけを取り出す。 */
function pickImageFiles(files: FileList | null | undefined): File[] {
  return Array.from(files ?? []).filter((file) =>
    file.type.startsWith('image/'),
  );
}

/** 本文の欄の、読み上げ用の名前などの属性を返す。 */
function labelExtension(label: string) {
  return EditorView.contentAttributes.of({
    'aria-label': label,
    'aria-multiline': 'true',
    spellcheck: 'false',
  });
}

/**
 * 編集の可否に応じた拡張を返す。
 *
 * 編集できない間も、Tab キーで止まれるようにする。書いている途中で接続が切れても、フォーカスと
 * 選択が残り、手元の本文をキーボードで読んでコピーできる。
 */
function editableExtensions(editable: boolean) {
  return [
    EditorState.readOnly.of(!editable),
    EditorView.editable.of(editable),
    editable ? [] : EditorView.contentAttributes.of({ tabindex: '0' }),
  ];
}

/** 印刷に使うウィンドウの、必要な部分だけの形。 */
export interface PrintHost {
  /** ページの題名を持つ文書。 */
  document: { title: string };
  /** 印刷のダイアログを開く。 */
  print(): void;
  /** 印刷の終了を受けるリスナーを登録する。 */
  addEventListener(type: 'afterprint', listener: () => void): void;
  /** 登録したリスナーを外す。 */
  removeEventListener(type: 'afterprint', listener: () => void): void;
}

/**
 * 閲覧ページの印刷のダイアログを開く。「PDF として保存」を選べば、閲覧ページの見た目の PDF が得られる。
 *
 * ブラウザは、ページの題名を保存の既定のファイル名にする。そのため印刷の間だけ、題名を文書の題名にする。
 * 題名は、印刷の終了 (`afterprint`) か、印刷が例外で失敗した時点で元に戻す。
 *
 * @param host - 印刷に使うウィンドウ。通常は `window`。
 * @param title - 文書の題名。空白だけなら、ページの題名を変えずに印刷する。
 * @throws `host.print` が投げた例外。題名を戻した後にそのまま投げる。
 */
export function printDocumentAsPdf(host: PrintHost, title: string): void {
  const originalTitle = host.document.title;
  const nextTitle = title.trim();
  if (nextTitle === '') {
    host.print();
    return;
  }

  host.document.title = nextTitle;
  let isRestored = false;
  const restore = (): void => {
    if (isRestored) return;
    isRestored = true;
    host.removeEventListener('afterprint', restore);
    // ブラウザは `document.title` を読むときに連続する空白を 1 つにまとめるため、設定した値との一致は確かめない。
    host.document.title = originalTitle;
  };
  host.addEventListener('afterprint', restore);
  try {
    host.print();
  } catch (error) {
    restore();
    throw error;
  }
}

/**
 * ファイルをブラウザのダウンロードとして保存する。
 *
 * 一時的な URL を作ってリンクをクリックし、保存の開始から少し置いて URL を解放する。
 * 大きなファイルでも、保存の開始前に解放しないための猶予である。
 *
 * @param blob - 保存するファイルの実体。
 * @param fileName - 保存するファイル名。
 */
export function saveBlob(blob: Blob, fileName: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
}

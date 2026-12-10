import {
  isExternalUrl,
  serializeMarkdownDestination,
} from '../../lib/markdown';

/**
 * 編集画面の「末尾に挿入」で本文に足す、画像の記法 (`![代替テキスト](参照先)`) を作る。
 *
 * 代替テキストはファイル名とし、Markdown の記法として解釈される文字 (`\` `[` `]` `*` `_` `` ` `` `<` `>` `&` `~` `$`) をエスケープする。
 * 参照先は次のとおりである。
 *
 * - 既存の添付 (`r2Key` を渡す): 配信パス `/api/assets/<r2Key>`。
 * - 新しい画像: ファイル名。保存時の照合 (`reconcileAssets`) がファイル名で突き合わせられるように、
 *   照合でデコードされる `%` と、クエリやフラグメントとして落とされる `#` `?` をパーセントエンコードする。
 *   照合が外部 URL とみなす名前 (`a:b.png` のようにスキームに見える名前) には `./` を前に付ける。
 *
 * 参照先は `serializeMarkdownDestination` で書き出すため、空白や括弧を含む名前もそのまま参照できる。
 *
 * @param fileName - 画像のファイル名。
 * @param r2Key - 既存の添付の R2 のキー。新しい画像では省略する。
 * @returns 画像の記法。
 */
export function buildImageMarkdown(fileName: string, r2Key?: string): string {
  const altText = fileName.replace(/[\\[\]*_`<>&~$]/g, '\\$&');
  if (r2Key) {
    return `![${altText}](${serializeMarkdownDestination(`/api/assets/${r2Key}`)})`;
  }

  const encodedName = fileName.replace(/[%#?]/g, (character) =>
    encodeURIComponent(character),
  );
  const relativeName = isExternalUrl(encodedName)
    ? `./${encodedName}`
    : encodedName;
  return `![${altText}](${serializeMarkdownDestination(relativeName)})`;
}

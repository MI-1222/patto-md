import { getBasename } from '@patto-md/shared/markdown';

/**
 * 名前の重複を判定するためのキーを作る。
 * 照合 (`reconcileAssets`) のファイル名の一致と同じ規則で比べる。バックスラッシュも区切りとみなした後のファイル名を、
 * NFC に正規化し、前後の空白を除き、大文字と小文字を区別しない。
 *
 * @param name - ファイル名。
 * @returns 比較用のキー。
 */
function toNameKey(name: string): string {
  return getBasename(name).normalize('NFC').trim().toLowerCase();
}

/**
 * ファイル名を、拡張子の前に連番を付けた名前にする (`image.png` は `image-2.png`)。
 * 拡張子が無い名前と、ドットで始まる名前 (`.png`) は、末尾に連番を付ける。
 *
 * @param name - 元のファイル名。
 * @param sequence - 付ける連番 (2 以上)。
 * @returns 連番を付けた名前。
 */
function withSequence(name: string, sequence: number): string {
  const dotIndex = name.lastIndexOf('.');
  if (dotIndex <= 0) {
    return `${name}-${sequence}`;
  }
  return `${name.slice(0, dotIndex)}-${sequence}${name.slice(dotIndex)}`;
}

/**
 * 編集画面で足す画像の名前を、既にある新しい画像の名前と重ならないようにする。
 *
 * 新しい画像は本文からファイル名で参照し、保存時にファイル名で照合する。同じ名前の画像が 2 つあると、
 * 一方の画像が両方の参照に使われるため、後から足す画像を `image-2.png` のように改名する。
 * 一度に足す画像どうしの重複も解消する。重複しない画像は、渡された `File` をそのまま返す。
 * 改名した画像は、中身、MIME タイプ、更新日時を引き継いだ新しい `File` である。
 *
 * @param existingFiles - 既に足してある新しい画像。
 * @param addedFiles - これから足す画像。
 * @returns 足す画像 (`addedFiles` と同じ順)。
 */
export function assignUniqueFileNames(
  existingFiles: readonly File[],
  addedFiles: readonly File[],
): File[] {
  const usedKeys = new Set(existingFiles.map((file) => toNameKey(file.name)));

  return addedFiles.map((file) => {
    if (!usedKeys.has(toNameKey(file.name))) {
      usedKeys.add(toNameKey(file.name));
      return file;
    }

    let sequence = 2;
    let candidate = withSequence(file.name, sequence);
    while (usedKeys.has(toNameKey(candidate))) {
      sequence += 1;
      candidate = withSequence(file.name, sequence);
    }
    usedKeys.add(toNameKey(candidate));
    return new File([file], candidate, {
      type: file.type,
      lastModified: file.lastModified,
    });
  });
}

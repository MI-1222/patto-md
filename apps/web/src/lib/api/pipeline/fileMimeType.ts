import {
  resolveFileMimeType as sharedResolveFileMimeType,
  type UploadSignFileItem,
} from '@patto-md/shared';

/**
 * ファイルのMIMEタイプを安全に取得する。
 * ブラウザやOS環境により `file.type` が空文字列となる場合、ファイル拡張子から判定および補完する。
 *
 * @param file - 判定対象ファイル。
 * @param defaultFallback - 判定不能時の既定MIMEタイプ。
 * @returns 解決されたMIMEタイプ文字列。
 */
export function resolveFileMimeType(
  file: File,
  defaultFallback: UploadSignFileItem['type'] = 'image/png',
): UploadSignFileItem['type'] {
  return sharedResolveFileMimeType(
    file,
    defaultFallback,
  ) as UploadSignFileItem['type'];
}

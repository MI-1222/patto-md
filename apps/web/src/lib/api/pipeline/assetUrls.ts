import {
  generatePlaceholderR2Key,
  type ExpirationPreset,
} from '@patto-md/shared';
import {
  replaceMarkdownImageUrls,
  type ImageDestinationRef,
} from '@patto-md/shared/markdown';
import type { ResolvedAsset } from '../../markdown/reconcile';

/**
 * 本文の画像の参照を、アップロードする添付の配信 URL (`/api/assets/<key>`) へ置換する。
 *
 * @param content - 原本の Markdown。
 * @param imageRefs - `content` から抽出した画像の参照。
 * @param resolved - 照合の結果 (キー: `cleanPath`)。
 * @param keyByRelativePath - 添付の相対パスからキーを引く表。表に無い添付の参照は置換しない。
 * @returns 画像の URL を置換した Markdown。
 */
export function replaceAssetUrls(
  content: string,
  imageRefs: readonly ImageDestinationRef[],
  resolved: ReadonlyMap<string, ResolvedAsset>,
  keyByRelativePath: ReadonlyMap<string, string>,
): string {
  /** 置換先の URL の表 (キー: `cleanPath`)。 */
  const urlMap = new Map<string, string>();
  for (const [cleanPath, asset] of resolved) {
    const key = keyByRelativePath.get(asset.relativePath);
    if (key) {
      urlMap.set(cleanPath, `/api/assets/${key}`);
    }
  }
  return replaceMarkdownImageUrls(content, imageRefs, urlMap);
}

/**
 * 画像の URL を置換した後の本文の大きさ (UTF-8 のバイト数) を、署名の前に求める。
 *
 * キーは署名の発行で決まるため、同じ長さの仮のキー (`generatePlaceholderR2Key`) で置換して数える。
 * 本文の署名には、この大きさを申告する。
 *
 * @param content - 原本の Markdown。
 * @param imageRefs - `content` から抽出した画像の参照。
 * @param resolved - 照合の結果 (キー: `cleanPath`)。
 * @param signNameByRelativePath - 添付の相対パスから、署名の要求で申告するファイル名を引く表。
 * @param expiration - 署名の要求で申告する有効期限プリセット。
 * @returns 置換後の本文のバイト数。
 */
export function measureReplacedMarkdownSize(
  content: string,
  imageRefs: readonly ImageDestinationRef[],
  resolved: ReadonlyMap<string, ResolvedAsset>,
  signNameByRelativePath: ReadonlyMap<string, string>,
  expiration: ExpirationPreset | undefined,
): number {
  const placeholderKeys = new Map(
    Array.from(signNameByRelativePath, ([relativePath, name]) => [
      relativePath,
      generatePlaceholderR2Key(name, expiration),
    ]),
  );
  return new Blob([
    replaceAssetUrls(content, imageRefs, resolved, placeholderKeys),
  ]).size;
}

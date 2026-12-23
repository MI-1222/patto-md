/** 一般のアップロードを許可しているサイトで、悪質な文書を削除することがあると知らせる文言。 */
export const ANONYMOUS_UPLOAD_WARNING_TEXT =
  '一般のアップロードを許可しています。悪質な文書は、予告なく削除することがあります。';

/**
 * 運用者が一般 (ログインしていない利用者を含む) のアップロードを許可している場合に、
 * 悪質な文書は削除することがあると知らせる、小さな赤い注意書き。
 * 表示するかどうかは呼び出し側が決める。
 *
 * @param props - 配置の指定。
 * @param props.className - 配置のための追加のクラス。
 * @returns 注意書きの要素。
 */
export function AnonymousUploadWarning({
  className = '',
}: {
  className?: string;
}) {
  return (
    <p className={`text-xs leading-relaxed text-red-400 ${className}`.trim()}>
      {ANONYMOUS_UPLOAD_WARNING_TEXT}
    </p>
  );
}

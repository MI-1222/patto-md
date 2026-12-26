import type { FC } from 'react';
import { buttonClass } from '../ui/classes';

/**
 * ブラウザで取得して、フォルダが無いと分かったときの表示。
 *
 * 存在しないか公開されていないかは区別できないため、理由を 1 つに決めて書かない。
 */
export const FolderNotFound: FC = () => (
  <div className="space-y-4 text-sm">
    <p role="alert" className="text-fg">
      フォルダが見つかりません。存在しないか、公開されていません。URLをご確認ください。
    </p>
    <a href="/" className={buttonClass('primary')}>
      トップページへ戻る
    </a>
  </div>
);

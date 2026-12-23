import { useState, type FC } from 'react';
import { folderSlugSchema, MAX_FOLDER_ALIASES } from '@patto-md/shared';
import {
  addFolderAlias,
  removeFolderAlias,
} from '../../../lib/api/folderAdmin';
import { FolderFieldError } from './FolderFieldError';

/** `AliasManager` のプロパティ。 */
interface AliasManagerProps {
  /** フォルダの slug。 */
  slug: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** 今の別名の一覧。 */
  aliases: string[];
  /** 追加か削除に成功したときに呼ぶ。引数は更新後の別名の一覧。 */
  onChange: (aliases: string[]) => void;
}

/**
 * フォルダの別名の一覧と、追加と削除。保存バーを通さず、その場で反映する。
 *
 * 一覧は、フォルダの保存でも増えるため、呼び出し側が持つ。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns 別名の欄。
 */
export const AliasManager: FC<AliasManagerProps> = ({
  slug,
  apiBaseUrl,
  aliases,
  onChange,
}) => {
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  /**
   * 別名を追加する。入力は共有のスキーマで検査し、成功したら一覧を更新する。
   */
  const handleAdd = async () => {
    if (isBusy || input.trim() === '' || aliases.length >= MAX_FOLDER_ALIASES) {
      return;
    }
    const checked = folderSlugSchema.safeParse(input);
    if (!checked.success) {
      setError(checked.error.issues[0]?.message ?? null);
      return;
    }
    setError(null);
    setIsBusy(true);
    try {
      const updated = await addFolderAlias(slug, checked.data, apiBaseUrl);
      onChange(updated.aliases);
      setInput('');
    } catch (error) {
      setError(
        error instanceof Error && error.message
          ? error.message
          : '別名の追加に失敗しました。',
      );
    }
    setIsBusy(false);
  };

  /**
   * 別名を削除する。成功したら一覧を更新する。
   *
   * @param alias - 削除する別名。
   */
  const handleRemove = async (alias: string) => {
    if (isBusy) return;
    setError(null);
    setIsBusy(true);
    try {
      const updated = await removeFolderAlias(slug, alias, apiBaseUrl);
      onChange(updated.aliases);
    } catch (error) {
      setError(
        error instanceof Error && error.message
          ? error.message
          : '別名の削除に失敗しました。',
      );
    }
    setIsBusy(false);
  };

  return (
    <div>
      <p className="text-xs font-semibold text-neutral-300">
        別名 ({aliases.length} / {MAX_FOLDER_ALIASES})
      </p>
      {aliases.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {aliases.map((alias) => (
            <li
              key={alias}
              className="flex items-center justify-between gap-2 rounded border border-neutral-800 px-2 py-1 text-sm text-neutral-200"
            >
              <span className="min-w-0 truncate">/f/{alias}</span>
              <button
                type="button"
                onClick={() => void handleRemove(alias)}
                disabled={isBusy}
                aria-label={`別名 ${alias} を削除`}
                className="shrink-0 text-xs text-red-300 hover:text-red-200 disabled:opacity-50"
              >
                削除
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex items-center gap-2">
        <label htmlFor="folder-settings-alias" className="sr-only">
          追加する別名
        </label>
        <input
          id="folder-settings-alias"
          type="text"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void handleAdd();
            }
          }}
          placeholder="追加する別名"
          disabled={isBusy}
          aria-invalid={error ? true : undefined}
          className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-600 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => void handleAdd()}
          disabled={
            isBusy ||
            input.trim() === '' ||
            aliases.length >= MAX_FOLDER_ALIASES
          }
          className="shrink-0 rounded border border-neutral-700 px-2.5 py-2 text-xs text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
        >
          追加
        </button>
      </div>
      {aliases.length >= MAX_FOLDER_ALIASES && (
        <p className="mt-1 text-xs text-neutral-500">
          別名は {MAX_FOLDER_ALIASES}{' '}
          件までです。追加するには、別名を削除してください。
        </p>
      )}
      <FolderFieldError message={error ?? undefined} />
    </div>
  );
};

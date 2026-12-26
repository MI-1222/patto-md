import { useRef, useState, type FC } from 'react';
import { folderSlugSchema, MAX_FOLDER_ALIASES } from '@patto-md/shared';
import {
  addFolderAlias,
  removeFolderAlias,
} from '../../../lib/api/folderAdmin';
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';
import { TextInput } from '../../ui/TextInput';
import { FolderFieldError } from './FolderFieldError';

/** `AliasManager` のプロパティ。 */
export interface AliasManagerProps {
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
  const inputRef = useRef<HTMLInputElement>(null);
  const requestFocus = useFocusRequest();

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
      inputRef.current?.focus();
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
    requestFocus(() => inputRef.current);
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
    requestFocus(() => inputRef.current);
  };

  return (
    <div className="border-t border-line pt-4">
      <p className="text-xs font-semibold text-fg">
        別名 ({aliases.length} / {MAX_FOLDER_ALIASES})
      </p>
      <p className="mt-1 text-xs text-fg-subtle">
        別名の追加と削除は、「変更を保存」を押さなくても、すぐに反映されます。
      </p>
      {aliases.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {aliases.map((alias) => (
            <li
              key={alias}
              className="flex items-center justify-between gap-2 rounded-control border border-line px-2 py-1 text-sm text-fg"
            >
              <span className="min-w-0 truncate">/f/{alias}</span>
              <button
                type="button"
                onClick={() => void handleRemove(alias)}
                disabled={isBusy}
                aria-label={`別名 ${alias} を削除`}
                className={`shrink-0 px-2 text-xs text-danger hover:underline disabled:opacity-50 max-sm:min-w-11 pointer-coarse:min-w-11 ${TOUCH_TARGET_CLASS}`}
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
        <TextInput
          ref={inputRef}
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
          className="min-w-0 flex-1"
        />
        <button
          type="button"
          onClick={() => void handleAdd()}
          disabled={
            isBusy ||
            input.trim() === '' ||
            aliases.length >= MAX_FOLDER_ALIASES
          }
          className={`shrink-0 rounded-control border border-line-strong px-2.5 py-2 text-xs text-fg hover:bg-surface-strong disabled:opacity-50 max-sm:min-w-11 ${TOUCH_TARGET_CLASS}`}
        >
          追加
        </button>
      </div>
      {aliases.length >= MAX_FOLDER_ALIASES && (
        <p className="mt-1 text-xs text-fg-subtle">
          別名は {MAX_FOLDER_ALIASES}{' '}
          件までです。追加するには、別名を削除してください。
        </p>
      )}
      <FolderFieldError message={error ?? undefined} />
    </div>
  );
};

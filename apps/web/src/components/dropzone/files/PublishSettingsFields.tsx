import { useState } from 'react';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  type DocumentVisibility,
  type ExpirationPreset,
} from '@patto-md/shared';
import { EyeIcon, EyeSlashIcon, LockIcon } from '../../svg/ActionIcons';

/** 有効期限プリセットの選択肢定義。 */
const EXPIRATION_OPTIONS: {
  value: ExpirationPreset;
  label: string;
  /** 要約に使う短い名前。省くと `label` を使う。 */
  shortLabel?: string;
}[] = [
  { value: '1day', label: '24時間' },
  { value: '7days', label: '7日間 (推奨)', shortLabel: '7日間' },
  { value: '30days', label: '30日間' },
  { value: 'never', label: '無期限' },
];

/** 公開範囲の選択肢定義。 */
const VISIBILITY_OPTIONS: {
  value: DocumentVisibility;
  label: string;
  /** 要約に使う短い名前。省くと `label` を使う。 */
  shortLabel?: string;
}[] = [
  { value: 'public', label: '全体公開' },
  {
    value: 'unlisted',
    label: '限定公開 (URLを知る人のみ)',
    shortLabel: '限定公開',
  },
  { value: 'protected', label: 'パスコード保護' },
];

/** 選択と入力の欄の共通のクラス。狭い画面とタッチ端末では、押せる高さを 44px にする。 */
const FIELD_CLASS =
  'min-h-11 w-full min-w-0 rounded-control border border-line-strong bg-surface px-2.5 py-1.5 text-xs text-fg focus:border-focus focus:ring-1 focus:ring-focus focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 pointer-coarse:min-h-11';

/** 選択肢の一覧から、選んだ値の短い名前を引く。 */
function findShortLabel<T extends string>(
  options: readonly { value: T; label: string; shortLabel?: string }[],
  value: T,
): string {
  const option = options.find((candidate) => candidate.value === value);
  return option?.shortLabel ?? option?.label ?? value;
}

/**
 * 今の公開範囲と有効期限を示す 1 行の文。
 * 設定の欄が画面の外にある 1 列の配置で、公開ボタンの近くに添え、意図しない公開範囲に気付かせる。
 *
 * @param props - コンポーネントのプロパティ。
 * @param props.id - 要素の `id`。公開ボタンの説明として参照する。
 * @param props.visibility - 公開範囲。
 * @param props.expiration - 有効期限。
 * @returns 要約の文。
 */
export function PublishSettingsSummary({
  id,
  visibility,
  expiration,
}: {
  id: string;
  visibility: DocumentVisibility;
  expiration: ExpirationPreset;
}) {
  return (
    <p id={id} className="text-xs text-fg-muted">
      公開範囲:{' '}
      <span className="font-semibold text-fg">
        {findShortLabel(VISIBILITY_OPTIONS, visibility)}
      </span>
      、有効期限:{' '}
      <span className="font-semibold text-fg">
        {findShortLabel(EXPIRATION_OPTIONS, expiration)}
      </span>
    </p>
  );
}

/** `PublishSettingsFields` のプロパティ。 */
export interface PublishSettingsFieldsProps {
  /** 公開範囲。 */
  visibility: DocumentVisibility;
  /** 公開範囲を変える。 */
  onVisibilityChange: (visibility: DocumentVisibility) => void;
  /** パスコードの入力値。 */
  passcode: string;
  /** パスコードを変える。 */
  onPasscodeChange: (passcode: string) => void;
  /** 有効期限。 */
  expiration: ExpirationPreset;
  /** 有効期限を変える。 */
  onExpirationChange: (expiration: ExpirationPreset) => void;
  /**
   * 有効期限に無期限を選べるか。`false` は未ログインで、ログインで選べることを示す。
   * `undefined` はログインを確かめる前で、無期限も案内も出さない。
   */
  canSelectNeverExpiration?: boolean;
  /** 入力を止めるか。 */
  disabled: boolean;
}

/**
 * 公開の設定 (公開範囲、パスコード、有効期限) の入力欄。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns 入力欄の並び。
 */
export function PublishSettingsFields({
  visibility,
  onVisibilityChange,
  passcode,
  onPasscodeChange,
  expiration,
  onExpirationChange,
  canSelectNeverExpiration,
  disabled,
}: PublishSettingsFieldsProps) {
  const [showPasscode, setShowPasscode] = useState(false);

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-xs text-fg-muted">
      <label htmlFor="visibility-select">公開範囲:</label>
      <select
        id="visibility-select"
        disabled={disabled}
        value={visibility}
        onChange={(e) =>
          onVisibilityChange(e.target.value as DocumentVisibility)
        }
        className={FIELD_CLASS}
      >
        {VISIBILITY_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      {visibility === 'protected' && (
        <>
          <label htmlFor="passcode-input">パスコード:</label>
          <div className="relative flex items-center">
            <span className="pointer-events-none absolute left-2.5">
              <LockIcon className="size-3.5" />
            </span>
            <input
              id="passcode-input"
              aria-label="パスコード"
              type={showPasscode ? 'text' : 'password'}
              value={passcode}
              onChange={(e) => onPasscodeChange(e.target.value)}
              placeholder={`${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字`}
              disabled={disabled}
              maxLength={MAX_PASSCODE_LENGTH}
              className={`${FIELD_CLASS} px-8 placeholder:text-fg-subtle max-sm:pr-11 pointer-coarse:pr-11`}
            />
            <button
              type="button"
              onClick={() => setShowPasscode(!showPasscode)}
              aria-label={
                showPasscode ? 'パスコードを隠す' : 'パスコードを表示'
              }
              className="absolute right-1 inline-flex items-center justify-center rounded-sm p-1 hover:text-fg max-sm:right-0 max-sm:size-11 pointer-coarse:right-0 pointer-coarse:size-11"
            >
              {showPasscode ? (
                <EyeSlashIcon className="size-3.5" />
              ) : (
                <EyeIcon className="size-3.5" />
              )}
            </button>
          </div>
        </>
      )}

      <label htmlFor="expiration-select">有効期限:</label>
      <select
        id="expiration-select"
        aria-describedby={
          canSelectNeverExpiration === false
            ? 'expiration-login-hint'
            : undefined
        }
        disabled={disabled}
        value={expiration}
        onChange={(e) => onExpirationChange(e.target.value as ExpirationPreset)}
        className={FIELD_CLASS}
      >
        {EXPIRATION_OPTIONS.filter(
          (option) => canSelectNeverExpiration || option.value !== 'never',
        ).map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {canSelectNeverExpiration === false && (
        <p id="expiration-login-hint" className="col-span-2 text-fg-subtle">
          無期限はログインすると選べます
        </p>
      )}
    </div>
  );
}

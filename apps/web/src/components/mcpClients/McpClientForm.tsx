import React, { useEffect, useId, useRef, useState } from 'react';
import {
  createMcpOAuthClientRequestSchema,
  MAX_MCP_OAUTH_CLIENT_NAME_LENGTH,
  type CreateMcpOAuthClientRequest,
} from '@patto-md/shared';
import { isUnauthorizedError } from '../../lib/api/errors';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { useSubmitAction } from '../../lib/ui/useSubmitAction';
import { Button } from '../ui/Button';
import { TextInput } from '../ui/TextInput';

/** `McpClientForm` の `props` 定義。 */
export interface McpClientFormProps {
  /** 検査済みの入力で発行する。失敗は例外で返す。 */
  onSubmit: (payload: CreateMcpOAuthClientRequest) => Promise<void>;
  /** 発行できない状態 (セッション切れなど) か。 */
  disabled?: boolean;
}

/** 欄ごとの入力の誤り。 */
interface FieldErrors {
  name?: string;
  redirectUri?: string;
}

/** 名前とリダイレクト URI を入力して、クライアントを発行するフォーム。 */
export const McpClientForm: React.FC<McpClientFormProps> = ({
  onSubmit,
  disabled = false,
}) => {
  const nameId = useId();
  const nameErrorId = useId();
  const uriId = useId();
  const uriErrorId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const uriRef = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const requestFocus = useFocusRequest();

  const [name, setName] = useState('');
  const [redirectUri, setRedirectUri] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const { isSubmitting, error, setError, run, finish } =
    useSubmitAction('クライアントの発行に失敗しました。');

  // 誤りの属性と文が描画された後に移すことで、欄と一緒に読み上げられるようにする。
  useEffect(() => {
    if (fieldErrors.name) nameRef.current?.focus();
    else if (fieldErrors.redirectUri) uriRef.current?.focus();
  }, [fieldErrors]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    const parsed = createMcpOAuthClientRequestSchema.safeParse({
      name,
      redirectUri,
    });
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof FieldErrors;
        errors[field] ??= issue.message;
      }
      setError(null);
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});

    // セッション切れの案内は呼び出し側が出すため、ここには文言を持たない。
    const outcome = await run(() => onSubmit(parsed.data), isUnauthorizedError);
    if (!outcome) {
      requestFocus(() => errorRef.current);
      return;
    }
    setName('');
    setRedirectUri('');
    finish();
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-3">
      <div className="space-y-1">
        <label htmlFor={nameId} className="block text-xs font-semibold text-fg">
          名前
        </label>
        <TextInput
          ref={nameRef}
          id={nameId}
          type="text"
          placeholder="例: Gemini"
          autoComplete="off"
          maxLength={MAX_MCP_OAUTH_CLIENT_NAME_LENGTH}
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={isSubmitting || disabled}
          aria-invalid={fieldErrors.name ? true : undefined}
          aria-describedby={fieldErrors.name ? nameErrorId : undefined}
        />
        {fieldErrors.name && (
          <p id={nameErrorId} className="text-xs text-danger">
            {fieldErrors.name}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor={uriId} className="block text-xs font-semibold text-fg">
          リダイレクトURI
        </label>
        <TextInput
          ref={uriRef}
          id={uriId}
          type="text"
          inputMode="url"
          placeholder="https://oauth-redirect.googleusercontent.com/r/..."
          autoComplete="off"
          spellCheck={false}
          value={redirectUri}
          onChange={(event) => setRedirectUri(event.target.value)}
          disabled={isSubmitting || disabled}
          aria-invalid={fieldErrors.redirectUri ? true : undefined}
          aria-describedby={fieldErrors.redirectUri ? uriErrorId : undefined}
          className="font-mono"
        />
        {fieldErrors.redirectUri && (
          <p id={uriErrorId} className="text-xs text-danger">
            {fieldErrors.redirectUri}
          </p>
        )}
      </div>

      {error && (
        <p
          ref={errorRef}
          role="alert"
          tabIndex={-1}
          className="rounded-control border border-danger/40 bg-danger/10 p-3 text-xs text-danger outline-none"
        >
          {error}
        </p>
      )}

      <Button
        variant="secondary"
        type="submit"
        disabled={isSubmitting || disabled}
      >
        {isSubmitting ? '発行中...' : 'クライアントIDを発行'}
      </Button>
    </form>
  );
};

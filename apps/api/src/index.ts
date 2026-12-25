import { SHARED_MODULE_NAME, TURNSTILE_TOKEN_HEADER } from '@patto-md/shared';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { collabRouter } from './routes/collab.ts';
import { documentsRouter } from './routes/documents/index.ts';
import { uploadRouter } from './routes/upload.ts';
import { foldersRouter } from './routes/folders.ts';
import { tagsRouter } from './routes/tags.ts';
import { assetsRouter } from './routes/assets.ts';
import { authRouter } from './routes/auth.ts';
import { userProfileRouter } from './routes/user-profile.ts';
import { userTokensRouter } from './routes/user-tokens.ts';
import { userOAuthClientsRouter } from './routes/user-oauth-clients.ts';
import { mcpRouter } from './routes/mcp.ts';
import { oauthAuthorizationRouter } from './routes/oauth-authorization.ts';
import { oauthMetadataRouter } from './routes/oauth-metadata.ts';
import { oauthRevocationRouter } from './routes/oauth-revocation.ts';
import { oauthTokenRouter } from './routes/oauth-token.ts';
import { configRouter } from './routes/config.ts';
import { resolveAllowedOrigin } from './lib/http/cors.ts';
import { createRequestLogger } from './middlewares/request-logger.ts';
import type { AppEnv } from './types.ts';

export { CollabRoom } from './collab/durable-object.ts';

/** Hono アプリケーションインスタンスの初期化。 */
const app = new Hono<AppEnv>();

// アクセスログ出力ミドルウェアの登録。クエリ文字列は記録しない。
app.use('*', createRequestLogger());

// CORS(Cross-Origin Resource Sharing)ミドルウェアの設定。
app.use(
  '*',
  cors({
    origin: (origin, c) =>
      resolveAllowedOrigin(origin, c.req.url, c.env.FRONTEND_ORIGIN),
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
    allowHeaders: [
      'Content-Type',
      'Authorization',
      TURNSTILE_TOKEN_HEADER,
      'X-Turnstile-Token',
      'cf-turnstile-response',
      'mcp-session-id',
      'last-event-id',
    ],
    exposeHeaders: [
      'Retry-After',
      'RateLimit-Limit',
      'RateLimit-Remaining',
      'RateLimit-Reset',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
      'mcp-session-id',
    ],
    maxAge: 86400,
  }),
);

// 未検出ルートのハンドリング。
app.notFound((c) => {
  return c.json(
    {
      error: {
        message: 'リソースが見つかりません。',
      },
    },
    404,
  );
});

// グローバルエラーハンドリング。
app.onError((error, c) => {
  console.error('Unhandled API Error:', error);
  return c.json(
    {
      error: {
        message: 'サーバーでエラーが発生しました。',
      },
    },
    500,
  );
});

/** サービスヘルスチェックエンドポイント。 */
app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    module: SHARED_MODULE_NAME,
  });
});

/** APIルート経由のヘルスチェックエンドポイント。 */
app.get('/api/health', (c) => {
  return c.json({
    status: 'ok',
    module: SHARED_MODULE_NAME,
  });
});

/** サイト設定APIサブルーターのマウント。 */
app.route('/api/config', configRouter);

/** ファイルアップロード関連APIサブルーターのマウント。 */
app.route('/api/upload', uploadRouter);

/** ドキュメント関連APIサブルーターのマウント。 */
app.route('/api/documents', documentsRouter);

/** 同時編集の入口 (チケットの発行と WebSocket の昇格) のマウント。 */
app.route('/api/documents', collabRouter);

/** フォルダ関連APIサブルーターのマウント。 */
app.route('/api/folders', foldersRouter);

/** タグの件数のAPIサブルーターのマウント。 */
app.route('/api/tags', tagsRouter);

/** アセット配信関連APIサブルーターのマウント。 */
app.route('/api/assets', assetsRouter);

/** OAuth認証関連APIサブルーターのマウント。 */
app.route('/api/auth', authRouter);

/** PAT管理関連APIサブルーターのマウント。 */
app.route('/api/user/tokens', userTokensRouter);

/** MCP の OAuth クライアントの管理APIサブルーターのマウント。 */
app.route('/api/user/oauth-clients', userOAuthClientsRouter);

/** ユーザーのプロフィール (表示名) 関連APIサブルーターのマウント。 */
app.route('/api/user/profile', userProfileRouter);

/** MCP の OAuth の同意の API のマウント。 */
app.route('/api/oauth/authorize', oauthAuthorizationRouter);

/** MCP の OAuth のトークンのエンドポイントのマウント。 */
app.route('/api/oauth/token', oauthTokenRouter);

/** MCP の OAuth の失効のエンドポイントのマウント。 */
app.route('/api/oauth/revoke', oauthRevocationRouter);

/** MCP の OAuth 認可のメタデータのマウント。 */
app.route('/.well-known', oauthMetadataRouter);

/** Model Context Protocol (MCP) エンドポイントのマウント。 */
app.route('/api/mcp', mcpRouter);
app.route('/mcp', mcpRouter);

export default app;

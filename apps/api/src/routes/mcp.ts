/**
 * Model Context Protocol (MCP) Streamable HTTP エンドポイント。
 *
 * 公式 `@modelcontextprotocol/sdk` の `McpServer` および、
 * `WebStandardStreamableHTTPServerTransport` を利用し、Cloudflare Workers 上で、
 * 完全ステートレスに動作する Remote MCP サーバーを提供する。
 *
 * 全リクエストに対して、パーソナルアクセストークン(PAT)か OAuth のアクセストークンによる認証を必須とし、
 * ドキュメントの新規公開(`publish_document`)、更新(`update_document`)、
 * 取得(`get_document`)、文書の一覧(`list_documents`)、タグの一覧(`list_tags`)、フォルダの一覧(`list_folders`)、フォルダの作成と変更(`manage_folder`)、フォルダのタグの削除(`remove_folder_tag`)、削除(`delete_document`)、および認証情報確認(`whoami`)のツールを公開する。
 *
 * 要求の回数は利用者単位で制限し、`get_document` のパスコード照合はさらに文書ごとに制限する。
 * 1 回の要求で複数回の呼び出しができる JSON-RPC のバッチは受け付けない。
 * カウンタは `CacheRateLimitStore` の制約を持ち、上限は保証しない。
 *
 * @module
 */

import {
  RATE_LIMIT_MCP_REQUEST_LIMIT,
  RATE_LIMIT_MCP_REQUEST_WINDOW_SECONDS,
} from '@patto-md/shared';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  readRequestBody,
  requestBodyTooLargeMessage,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
} from '@modelcontextprotocol/sdk/server/requestBody.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono, type Context } from 'hono';
import type { McpToolContext } from '../lib/mcp/tools/context.ts';
import { registerUpdateDocumentTool } from '../lib/mcp/tools/update-document.ts';
import { registerPublishDocumentTool } from '../lib/mcp/tools/publish-document.ts';
import { registerManageFolderTool } from '../lib/mcp/tools/manage-folder.ts';
import { registerDeleteDocumentTool } from '../lib/mcp/tools/delete-document.ts';
import { registerRemoveFolderTagTool } from '../lib/mcp/tools/remove-folder-tag.ts';
import { registerGetDocumentTool } from '../lib/mcp/tools/get-document.ts';
import { registerListDocumentsTool } from '../lib/mcp/tools/list-documents.ts';
import { registerListFoldersTool } from '../lib/mcp/tools/list-folders.ts';
import { registerListTagsTool } from '../lib/mcp/tools/list-tags.ts';
import { registerWhoamiTool } from '../lib/mcp/tools/whoami.ts';
import { MCP_SERVER_INSTRUCTIONS } from '../lib/mcp/mcp-guidance.ts';
import { createMcpAuthMiddleware } from '../middlewares/mcp-auth.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import type { AppEnv } from '../types.ts';

/**
 * MCP 関連エンドポイントのサブルーター (`/api/mcp` と `/mcp`)。
 *
 * 全リクエストに PAT かアクセストークンの認証を必須とし、要求の回数は利用者単位で制限する。
 * 認証できない要求の 401 には、保護されたリソースのメタデータの URL を `WWW-Authenticate` で示す。
 *
 * ### `GET`
 *
 * 本サーバーは Cloudflare Workers の完全ステートレス運用を維持するため、
 * 常時持続ストリーム(SSE)を排し、Streamable HTTP POST のみを受け付ける。
 *
 * ### `POST`
 *
 * リクエスト毎に使い捨ての `McpServer` および `WebStandardStreamableHTTPServerTransport` を構築し、
 * 単一の JSON-RPC 2.0 リクエストを処理してレスポンスを返却する。
 * バッチは 400、大きすぎる本文は 413 になる。
 */
export const mcpRouter = new Hono<AppEnv>();

mcpRouter.use('*', createMcpAuthMiddleware());

// トークンを発行し直して回避できないように、トークンではなく利用者の単位で数える。
mcpRouter.use(
  '*',
  createRateLimitMiddleware<AppEnv>({
    action: 'mcp',
    limit: RATE_LIMIT_MCP_REQUEST_LIMIT,
    windowSeconds: RATE_LIMIT_MCP_REQUEST_WINDOW_SECONDS,
    keyGenerator: (c) => (c as Context<AppEnv>).get('patUser')!.userId,
  }),
);

mcpRouter.get('/', (c) => {
  return c.text(
    'Method Not Allowed: patto-md MCP はステートレス HTTP POST のみ対応しています。',
    405,
  );
});

/**
 * リクエストの `Accept` ヘッダーを検証し、SDK 要件を満たすよう補完した `Request` を構築する。
 *
 * `@modelcontextprotocol/sdk` の `WebStandardStreamableHTTPServerTransport` は、
 * POST リクエスト時に `Accept` ヘッダーへ `application/json` と `text/event-stream` の、
 * 双方が含まれていることを要求する。各種クライアントの実装差異を吸収するため、
 * 不足している場合はヘッダーを安全に補完する。
 *
 * @param req - クライアントからの生のリクエスト。
 * @returns 補正済み `Request` インスタンス。
 */
function normalizeMcpRequest(req: Request): Request {
  const accept = req.headers.get('accept') || '';
  const needsJson = !accept.includes('application/json');
  const needsSse = !accept.includes('text/event-stream');

  if (!needsJson && !needsSse) {
    return req;
  }

  const newHeaders = new Headers(req.headers);
  newHeaders.set('accept', 'application/json, text/event-stream');

  return new Request(req, { headers: newHeaders });
}

/** 本文の読み取り結果。失敗時は、そのまま返せる応答を持つ。 */
type McpMessageResult = { message: unknown } | { errorResponse: Response };

/** JSON-RPC 2.0 のエラー応答を作る。 */
function jsonRpcError(status: number, code: number, message: string): Response {
  return Response.json(
    { jsonrpc: '2.0', error: { code, message }, id: null },
    { status },
  );
}

/**
 * 本文を読み取り、単一の JSON-RPC メッセージとして解析する。
 *
 * バッチ(配列)は、内包する呼び出しが並行に実行され、回数の制限をすり抜けるため拒否する。
 * 大きさの上限は SDK の既定値で、解析済みの値を渡すと SDK は検査しないため、ここで適用する。
 *
 * @param req - クライアントからのリクエスト。本文は消費される。
 * @returns 解析した値。大きさの超過、不正な JSON、バッチの場合はエラー応答。
 */
async function readMcpMessage(req: Request): Promise<McpMessageResult> {
  const body = await readRequestBody(req);
  if (body.tooLarge) {
    return {
      errorResponse: jsonRpcError(
        413,
        -32000,
        requestBodyTooLargeMessage(DEFAULT_MAX_REQUEST_BODY_SIZE),
      ),
    };
  }

  let message: unknown;
  try {
    message = JSON.parse(body.text);
  } catch {
    return {
      errorResponse: jsonRpcError(400, -32700, 'Parse error: Invalid JSON'),
    };
  }

  if (Array.isArray(message)) {
    return {
      errorResponse: jsonRpcError(
        400,
        -32600,
        'JSON-RPC のバッチには対応していません。',
      ),
    };
  }

  return { message };
}

mcpRouter.post('/', async (c) => {
  const patUser = c.get('patUser');
  if (!patUser) {
    return c.json(
      {
        error: {
          message: '認可情報が解決されていません。',
        },
      },
      401,
    );
  }

  // 本文を読んだ後は `Request` を作り直せないため、ヘッダーの補完を先に済ませる。
  const reqToHandle = normalizeMcpRequest(c.req.raw);
  const parsed = await readMcpMessage(reqToHandle);
  if ('errorResponse' in parsed) {
    return parsed.errorResponse;
  }

  const server = new McpServer(
    {
      name: 'patto-md',
      version: '1.0.0',
    },
    { instructions: MCP_SERVER_INSTRUCTIONS },
  );
  const toolContext: McpToolContext = { c, patUser };

  registerPublishDocumentTool(server, toolContext);

  registerUpdateDocumentTool(server, toolContext);

  registerGetDocumentTool(server, toolContext);

  registerListDocumentsTool(server, toolContext);

  registerListFoldersTool(server, toolContext);

  registerListTagsTool(server, toolContext);

  registerManageFolderTool(server, toolContext);

  registerDeleteDocumentTool(server, toolContext);

  registerRemoveFolderTagTool(server, toolContext);

  registerWhoamiTool(server, toolContext);

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });

  await server.connect(transport);

  return transport.handleRequest(reqToHandle, {
    parsedBody: parsed.message,
  });
});

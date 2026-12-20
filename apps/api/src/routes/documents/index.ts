/**
 * 文書の API (`/api/documents`) のサブルーター。
 *
 * ハンドラーごとのルーターを、1 つのルーターへ合成する。
 * Hono は登録順に一致するルートを評価する。元のファイルの登録順をそのまま保っている。
 * `/:id` と競合しうる固定のパスを足す場合は、`/:id` を持つルーターより前に登録する。
 */

import { Hono } from 'hono';
import type { AppEnv } from '../../types.ts';
import { claimRouter } from './claim.ts';
import { createRouter } from './create.ts';
import { deleteRouter } from './delete.ts';
import { detailRouter } from './detail.ts';
import { listRouter } from './list.ts';
import { organizeRouter } from './organize.ts';
import { ownershipRouter } from './ownership.ts';
import { renewRouter } from './renew.ts';
import { reportRouter } from './report.ts';
import { revisionSettingsRouter } from './revision-settings.ts';
import { revisionsRouter } from './revisions.ts';
import { updateRouter } from './update.ts';
import { verifyPasscodeRouter } from './verify-passcode.ts';

/** ドキュメント管理関連のサブルーター。 */
export const documentsRouter = new Hono<AppEnv>();

documentsRouter.route('/', createRouter);
documentsRouter.route('/', listRouter);
documentsRouter.route('/', ownershipRouter);
documentsRouter.route('/', detailRouter);
documentsRouter.route('/', revisionsRouter);
documentsRouter.route('/', revisionSettingsRouter);
documentsRouter.route('/', updateRouter);
documentsRouter.route('/', organizeRouter);
documentsRouter.route('/', deleteRouter);
documentsRouter.route('/', renewRouter);
documentsRouter.route('/', verifyPasscodeRouter);
documentsRouter.route('/', claimRouter);
documentsRouter.route('/', reportRouter);

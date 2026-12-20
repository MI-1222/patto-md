import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import { MAX_SINGLE_FILE_SIZE } from '@patto-md/shared';
import { getR2Text, R2ContentTooLargeError } from '../src/lib/storage/r2.ts';

/** テストで読む本文のキー。 */
const key = 'exp-7d/uploads/uuid/content.md';

/** ダミーの S3 互換 API の資格情報。 */
const creds = {
  accountId: 'dummyaccount',
  accessKeyId: 'dummy',
  secretAccessKey: 'dummy',
  bucketName: 'patto-md-r2',
};

/**
 * 指定の大きさのオブジェクトを返す R2 を作る。
 * 本体を読んだかを `readCount` で数える。
 */
function bucketWithObject(size: number) {
  const state = { readCount: 0 };
  const bucket = {
    get: async () => ({
      size,
      text: async () => {
        state.readCount++;
        return '本文';
      },
    }),
  } as unknown as R2Bucket;
  return { bucket, state };
}

describe('本文の読み込みの大きさの検査', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test('上限の大きさの本文は読み込みに成功。', async () => {
    const { bucket, state } = bucketWithObject(MAX_SINGLE_FILE_SIZE);

    assert.strictEqual(await getR2Text(bucket, key), '本文');
    assert.strictEqual(state.readCount, 1);
  });

  // 上限を超える本文を読み込むと、Worker のメモリを使い切る。
  test('上限を超える本文は、本体を読まずに R2ContentTooLargeError で失敗。', async () => {
    const { bucket, state } = bucketWithObject(MAX_SINGLE_FILE_SIZE + 1);

    await assert.rejects(getR2Text(bucket, key, creds), R2ContentTooLargeError);
    assert.strictEqual(state.readCount, 0);
  });

  test('S3 互換 API の応答も、大きさが上限を超えれば本体を読まずに失敗。', async () => {
    let bodyRead = false;
    mock.method(globalThis, 'fetch', async () => {
      // 既定の `highWaterMark` (1) では作った時点で `pull` が呼ばれるため、0 にして読んだときだけ呼ばせる。
      const body = new ReadableStream(
        {
          pull(controller) {
            bodyRead = true;
            controller.enqueue(new TextEncoder().encode('本文'));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(body, {
        status: 200,
        headers: { 'Content-Length': String(MAX_SINGLE_FILE_SIZE + 1) },
      });
    });
    const emptyBucket = { get: async () => null } as unknown as R2Bucket;

    await assert.rejects(
      getR2Text(emptyBucket, key, creds),
      R2ContentTooLargeError,
    );
    assert.strictEqual(bodyRead, false);
  });
});

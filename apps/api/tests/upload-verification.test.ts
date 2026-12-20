/**
 * アップロード済みの実体の検証 (`lib/documents/upload-verification.ts`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  findAttachmentObjectError,
  findUploadKeyError,
  UPLOAD_KEY_MESSAGES,
  UPLOAD_OBJECT_MESSAGES,
  verifyContentObject,
  type UploadedAttachment,
} from '../src/lib/documents/upload-verification.ts';
import { createMemoryR2 } from './helpers/memory-r2.ts';

const prefix = 'exp-7d/';

describe('キーの検査 (`findUploadKeyError`)', () => {
  const find = (
    contentR2Key: string,
    attachments: { r2Key: string; fileName: string }[] = [],
  ) =>
    findUploadKeyError({
      contentR2Key,
      attachments,
      expectedPrefix: prefix,
    });

  test('本文と添付が、期待するプレフィックスか一時領域にある場合は、問題なしとすること。', () => {
    assert.strictEqual(
      find('exp-7d/uploads/doc/index.md', [
        { r2Key: 'exp-7d/uploads/doc/a.png', fileName: 'a.png' },
        { r2Key: 'temp/uploads/b.png', fileName: 'b.png' },
      ]),
      null,
    );
    assert.strictEqual(find('temp/uploads/index.md'), null);
  });

  test('本文のキーの形式が不正な場合は、プレフィックスより先に形式の文言を返すこと。', () => {
    assert.strictEqual(
      find('../etc/passwd'),
      UPLOAD_KEY_MESSAGES.invalidContentKey,
    );
  });

  test('本文のキーがプレフィックスと一致しない場合は、その文言を返すこと。', () => {
    assert.strictEqual(
      find('exp-30d/uploads/doc/index.md'),
      UPLOAD_KEY_MESSAGES.contentPrefixMismatch,
    );
  });

  test('添付は先頭から順に確かめ、形式、プレフィックスの順で文言を返すこと。', () => {
    assert.strictEqual(
      find('exp-7d/uploads/doc/index.md', [
        { r2Key: 'exp-30d/uploads/doc/a.png', fileName: 'a.png' },
        { r2Key: '../b.png', fileName: 'b.png' },
      ]),
      UPLOAD_KEY_MESSAGES.attachmentPrefixMismatch('a.png'),
    );
    assert.strictEqual(
      find('exp-7d/uploads/doc/index.md', [
        { r2Key: '../b.png', fileName: 'b.png' },
      ]),
      UPLOAD_KEY_MESSAGES.invalidAttachmentKey('b.png'),
    );
  });
});

describe('実体の検査', () => {
  const attachment = (
    key: string,
    fileName: string,
    fileSize: number,
  ): UploadedAttachment => ({
    r2Key: key,
    fileName,
    fileSize,
    mimeType: 'image/png',
  });

  /** 本文 (Markdown) と、添付 (PNG) を置いた R2 を作る。 */
  function createStorage() {
    const r2 = createMemoryR2();
    r2.store.set('exp-7d/uploads/doc/index.md', '# 見出し');
    r2.store.set('exp-7d/uploads/doc/a.png', 'aaaa');
    r2.store.set('exp-7d/uploads/doc/b.png', 'bb');
    return { bucket: r2 as unknown as R2Bucket, credentials: undefined };
  }

  test('本文が存在し、本文として登録できる場合は、大きさを返すこと。', async () => {
    const result = await verifyContentObject(
      createStorage(),
      'exp-7d/uploads/doc/index.md',
    );
    assert.deepStrictEqual(result, {
      ok: true,
      size: Buffer.byteLength('# 見出し'),
    });
  });

  test('本文が存在しない場合は、存在しない旨の文言を返すこと。', async () => {
    const result = await verifyContentObject(
      createStorage(),
      'exp-7d/uploads/doc/none.md',
    );
    assert.deepStrictEqual(result, {
      ok: false,
      message: UPLOAD_OBJECT_MESSAGES.contentMissing,
    });
  });

  test('本文の型が許可しない型の場合は、不正の文言を返すこと。', async () => {
    const result = await verifyContentObject(
      createStorage(),
      'exp-7d/uploads/doc/a.png',
    );
    assert.deepStrictEqual(result, {
      ok: false,
      message: UPLOAD_OBJECT_MESSAGES.contentInvalid,
    });
  });

  test('添付が空の場合は、問い合わせずに問題なしとすること。', async () => {
    const storage = {
      bucket: null as unknown as R2Bucket,
      credentials: undefined,
    };
    assert.strictEqual(await findAttachmentObjectError(storage, []), null);
  });

  test('添付が申告と一致する場合は、問題なしとすること。', async () => {
    assert.strictEqual(
      await findAttachmentObjectError(createStorage(), [
        attachment('exp-7d/uploads/doc/a.png', 'a.png', 4),
        attachment('exp-7d/uploads/doc/b.png', 'b.png', 2),
      ]),
      null,
    );
  });

  test('存在しない添付と申告が違う添付が混在する場合は、存在しない添付の文言を先に返すこと。', async () => {
    assert.strictEqual(
      await findAttachmentObjectError(createStorage(), [
        attachment('exp-7d/uploads/doc/a.png', 'a.png', 999),
        attachment('exp-7d/uploads/doc/none.png', 'none.png', 1),
      ]),
      UPLOAD_OBJECT_MESSAGES.attachmentMissing('none.png'),
    );
  });

  test('大きさが申告と違う添付がある場合は、先頭に近い添付の文言を返すこと。', async () => {
    assert.strictEqual(
      await findAttachmentObjectError(createStorage(), [
        attachment('exp-7d/uploads/doc/a.png', 'a.png', 999),
        attachment('exp-7d/uploads/doc/b.png', 'b.png', 999),
      ]),
      UPLOAD_OBJECT_MESSAGES.attachmentMismatch('a.png'),
    );
  });
});

describe('拒否の文言', () => {
  test('分岐ごとに、空でなく、互いに異なる文言であること。', () => {
    const messages = [
      UPLOAD_KEY_MESSAGES.invalidContentKey,
      UPLOAD_KEY_MESSAGES.contentPrefixMismatch,
      UPLOAD_KEY_MESSAGES.invalidAttachmentKey('x.png'),
      UPLOAD_KEY_MESSAGES.attachmentPrefixMismatch('x.png'),
      UPLOAD_OBJECT_MESSAGES.contentMissing,
      UPLOAD_OBJECT_MESSAGES.contentInvalid,
      UPLOAD_OBJECT_MESSAGES.attachmentMissing('x.png'),
      UPLOAD_OBJECT_MESSAGES.attachmentMismatch('x.png'),
    ];

    assert.ok(messages.every((message) => message.length > 0));
    assert.equal(new Set(messages).size, messages.length);
  });
});

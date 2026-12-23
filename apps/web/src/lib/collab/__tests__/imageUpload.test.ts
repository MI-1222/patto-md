import * as Y from 'yjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    requestUploadSign: vi.fn(),
    uploadToR2: vi.fn(),
  };
});
vi.mock('../../storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../storage')>();
  return { ...actual, compressImagesConcurrently: vi.fn() };
});

import { requestUploadSign, uploadToR2 } from '../../api/client';
import { compressImagesConcurrently } from '../../storage';
import {
  createInsertAnchor,
  insertAtAnchor,
  registerCollabAttachment,
  uploadCollabImages,
} from '../imageUpload';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

const BASE = 'https://api.example.test';
const FILE_ID = '8d1b2f0e-3b8e-4a5f-9c61-0d9b7c3a4e11';

describe('同時編集中の画像のアップロード(`imageUpload`)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = installFetchMock();
    vi.mocked(requestUploadSign).mockReset();
    vi.mocked(uploadToR2).mockReset();
    vi.mocked(compressImagesConcurrently).mockReset();
  });

  describe('registerCollabAttachment', () => {
    const attachment = {
      id: FILE_ID,
      fileName: 'a.png',
      fileSize: 10,
      mimeType: 'image/png',
      r2Key: 'exp-7d/uploads/x/a.png',
    };

    it('トークンを Bearer で送り、添付を登録する。', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ attachment }, 201));

      const result = await registerCollabAttachment(
        'doc-1',
        attachment,
        'pt_mod_x',
        BASE,
      );

      expect(result).toEqual({ attachment });
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/api/documents/doc-1/collab/attachments`);
      expect(init.method).toBe('POST');
      expect((init.headers as Record<string, string>).Authorization).toBe(
        'Bearer pt_mod_x',
      );
      expect(JSON.parse(init.body as string)).toEqual({ attachment });
      expect((init.headers as Record<string, string>)['Content-Type']).toBe(
        'application/json',
      );
      expect(init.cache).toBe('no-store');
    });

    it('トークンが無い所有者は、Authorization を付けず、Cookie で認可させる。', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ attachment }, 201));

      await registerCollabAttachment('doc-1', attachment, null, BASE);

      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect(
        (init.headers as Record<string, string>).Authorization,
      ).toBeUndefined();
      expect(init.credentials).toBe('include');
    });

    it('拒否されたときは、応答の文言とステータスを持つ ApiError を投げる。', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(
          { error: { message: '添付ファイルは20件までです。' } },
          400,
        ),
      );

      const error = await registerCollabAttachment(
        'doc-1',
        attachment,
        'pt_mod_x',
        BASE,
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).message).toBe('添付ファイルは20件までです。');
      expect((error as ApiError).status).toBe(400);
    });

    it('接続に失敗したときは、ステータス 0 の ApiError を投げる。', async () => {
      fetchMock.mockRejectedValue(new Error('network'));

      const error = await registerCollabAttachment(
        'doc-1',
        attachment,
        'pt_mod_x',
        BASE,
      ).catch((caught: unknown) => caught);

      expect((error as ApiError).status).toBe(0);
      expect((error as ApiError).message).toBe(
        '画像の登録に失敗しました。APIへ接続できません: network',
      );
    });

    it('拒否の理由が読み取れないときは、既定の文言の ApiError を投げる。', async () => {
      fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));

      const error = await registerCollabAttachment(
        'doc-1',
        attachment,
        'pt_mod_x',
        BASE,
      ).catch((caught: unknown) => caught);

      expect((error as ApiError).message).toBe('画像の登録に失敗しました。');
      expect((error as ApiError).status).toBe(500);
    });

    it('成功の応答の本文を解釈できないときは、ApiError を投げる。', async () => {
      fetchMock.mockResolvedValue(new Response('not json', { status: 201 }));

      const error = await registerCollabAttachment(
        'doc-1',
        attachment,
        'pt_mod_x',
        BASE,
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).message).toBe(
        '画像の登録の応答を解釈できませんでした。',
      );
    });
  });

  describe('uploadCollabImages', () => {
    /** 圧縮の結果を作る。原本をそのまま採用した形にする。 */
    const compressedOf = (file: File, size = file.size) => ({
      blob: file,
      fileName: file.name,
      mimeType: file.type,
      size,
      originalSize: file.size,
      wasCompressed: false,
    });
    const baseOptions = {
      documentId: 'doc-1',
      apiBaseUrl: BASE,
      token: 'pt_mod_x',
      turnstileToken: 'turnstile-token',
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      createdAt: new Date().toISOString(),
    };

    it('署名を 1 回で求め、転送と登録に成功した画像だけを通知する。', async () => {
      const file = new File(['abc'], 'shot.png', { type: 'image/png' });
      vi.mocked(compressImagesConcurrently).mockResolvedValue([
        compressedOf(file),
      ]);
      vi.mocked(requestUploadSign).mockResolvedValue({
        files: [
          {
            fileId: FILE_ID,
            fileName: 'shot.png',
            r2Key: 'exp-7d/uploads/x/shot.png',
            uploadUrl: 'https://r2.example.test/put',
          },
        ],
      });
      vi.mocked(uploadToR2).mockResolvedValue(undefined);
      fetchMock.mockResolvedValue(jsonResponse({ attachment: {} }, 201));
      const onUploaded = vi.fn();

      const failures = await uploadCollabImages({
        ...baseOptions,
        files: [file],
        onUploaded,
      });

      expect(failures).toEqual([]);
      expect(requestUploadSign).toHaveBeenCalledTimes(1);
      expect(vi.mocked(requestUploadSign).mock.calls[0][0]).toEqual([
        { name: 'shot.png', size: 3, type: 'image/png' },
      ]);
      expect(vi.mocked(requestUploadSign).mock.calls[0][2]).toBe(
        'turnstile-token',
      );
      expect(vi.mocked(requestUploadSign).mock.calls[0][3]).toBe('7days');
      expect(vi.mocked(requestUploadSign).mock.calls[0][4]).toEqual({
        documentId: 'doc-1',
        token: 'pt_mod_x',
      });
      expect(uploadToR2).toHaveBeenCalledWith(
        'https://r2.example.test/put',
        file,
        'image/png',
      );
      expect(onUploaded).toHaveBeenCalledWith({
        fileName: 'shot.png',
        r2Key: 'exp-7d/uploads/x/shot.png',
      });
    });

    it('登録に失敗した画像は通知せず、失敗として返す。他の画像は続ける。', async () => {
      const first = new File(['abc'], 'a.png', { type: 'image/png' });
      const second = new File(['def'], 'b.png', { type: 'image/png' });
      vi.mocked(compressImagesConcurrently).mockResolvedValue([
        compressedOf(first),
        compressedOf(second),
      ]);
      vi.mocked(requestUploadSign).mockResolvedValue({
        files: [
          {
            fileId: FILE_ID,
            fileName: 'a.png',
            r2Key: 'exp-7d/uploads/1/a.png',
            uploadUrl: 'https://r2.example.test/1',
          },
          {
            fileId: '9e2c3a1f-4c9f-4b60-8d72-1e0c8d4b5f22',
            fileName: 'b.png',
            r2Key: 'exp-7d/uploads/2/b.png',
            uploadUrl: 'https://r2.example.test/2',
          },
        ],
      });
      vi.mocked(uploadToR2).mockResolvedValue(undefined);
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({ error: { message: '登録を拒否しました。' } }, 400),
        )
        .mockResolvedValueOnce(jsonResponse({ attachment: {} }, 201));
      const onUploaded = vi.fn();

      const failures = await uploadCollabImages({
        ...baseOptions,
        files: [first, second],
        onUploaded,
      });

      expect(failures).toEqual([
        { fileName: 'a.png', message: '登録を拒否しました。' },
      ]);
      expect(onUploaded).toHaveBeenCalledTimes(1);
      expect(onUploaded).toHaveBeenCalledWith({
        fileName: 'b.png',
        r2Key: 'exp-7d/uploads/2/b.png',
      });
    });

    it('画像以外と、最適化後も上限を超える画像は、署名を求めず失敗として返す。', async () => {
      const text = new File(['x'], 'memo.txt', { type: 'text/plain' });
      const large = new File(['x'], 'large.png', { type: 'image/png' });
      vi.mocked(compressImagesConcurrently).mockResolvedValue([
        compressedOf(large, 11 * 1024 * 1024),
      ]);

      const failures = await uploadCollabImages({
        ...baseOptions,
        files: [text, large],
        onUploaded: vi.fn(),
      });

      expect(failures.map((failure) => failure.fileName)).toEqual([
        'memo.txt',
        'large.png',
      ]);
      expect(failures[0].message).toBe('対応していない画像の形式です。');
      expect(failures[1].message).toContain('上限');
      expect(requestUploadSign).not.toHaveBeenCalled();
    });

    it('署名の発行に失敗したときは、処理できなかった画像と、先に弾いた画像を、失敗として返す。転送も登録もしない。', async () => {
      const text = new File(['x'], 'memo.txt', { type: 'text/plain' });
      const file = new File(['abc'], 'shot.png', { type: 'image/png' });
      vi.mocked(compressImagesConcurrently).mockResolvedValue([
        compressedOf(file),
      ]);
      vi.mocked(requestUploadSign).mockRejectedValue(
        new ApiError('ボット検証に失敗しました。', 403),
      );

      const failures = await uploadCollabImages({
        ...baseOptions,
        files: [text, file],
        onUploaded: vi.fn(),
      });

      expect(failures).toEqual([
        { fileName: 'memo.txt', message: '対応していない画像の形式です。' },
        { fileName: 'shot.png', message: 'ボット検証に失敗しました。' },
      ]);
      expect(uploadToR2).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('署名の件数が要求と合わない応答は使わず、失敗として返す。', async () => {
      const file = new File(['abc'], 'shot.png', { type: 'image/png' });
      vi.mocked(compressImagesConcurrently).mockResolvedValue([
        compressedOf(file),
      ]);
      vi.mocked(requestUploadSign).mockResolvedValue({ files: [] });

      const failures = await uploadCollabImages({
        ...baseOptions,
        files: [file],
        onUploaded: vi.fn(),
      });

      expect(failures).toEqual([
        {
          fileName: 'shot.png',
          message: '署名の応答が、要求した画像の数と一致しません。',
        },
      ]);
      expect(uploadToR2).not.toHaveBeenCalled();
    });

    it('無期限の文書では、文書の ID とトークンを付けて署名を求める。', async () => {
      const file = new File(['abc'], 'shot.png', { type: 'image/png' });
      vi.mocked(compressImagesConcurrently).mockResolvedValue([
        compressedOf(file),
      ]);
      vi.mocked(requestUploadSign).mockResolvedValue({ files: [] });

      await uploadCollabImages({
        ...baseOptions,
        expiresAt: null,
        files: [file],
        onUploaded: vi.fn(),
      });

      const call = vi.mocked(requestUploadSign).mock.calls[0];
      expect(call[3]).toBe('never');
      expect(call[4]).toEqual({ documentId: 'doc-1', token: 'pt_mod_x' });
    });
  });

  describe('挿入の位置', () => {
    /** 本文を持つ文書を作る。 */
    function createText(initial: string) {
      const doc = new Y.Doc();
      const ytext = doc.getText('content');
      ytext.insert(0, initial);
      return ytext;
    }

    it('行の途中なら改行を足し、行頭ならそのまま、記法を 1 行として挿入する。', () => {
      const midLine = createText('前置き後ろ');
      insertAtAnchor(midLine, createInsertAnchor(midLine, 3), '![a](x)');
      expect(midLine.toString()).toBe('前置き\n![a](x)\n後ろ');

      const lineStart = createText('一行目\n二行目');
      insertAtAnchor(lineStart, createInsertAnchor(lineStart, 4), '![a](x)');
      expect(lineStart.toString()).toBe('一行目\n![a](x)\n二行目');
    });

    it('アップロード中に他の参加者が前へ書き足しても、記録した箇所へ挿入する。', () => {
      const ytext = createText('前置き\n後ろ');
      const anchor = createInsertAnchor(ytext, 4);

      ytext.insert(0, '追記追記');
      insertAtAnchor(ytext, anchor, '![a](x)');

      expect(ytext.toString()).toBe('追記追記前置き\n![a](x)\n後ろ');
    });

    it('同じ位置へ続けて挿入した記法は、先の記法の後ろに並ぶ。', () => {
      const ytext = createText('前\n後');
      const anchor = createInsertAnchor(ytext, 2);

      insertAtAnchor(ytext, anchor, '![1](a)');
      insertAtAnchor(ytext, anchor, '![2](b)');

      expect(ytext.toString()).toBe('前\n![1](a)\n![2](b)\n後');
    });

    it('本文の末尾と、空の本文にも挿入できる。', () => {
      const atEnd = createText('末尾');
      insertAtAnchor(atEnd, createInsertAnchor(atEnd, 99), '![a](x)');
      expect(atEnd.toString()).toBe('末尾\n![a](x)\n');

      const empty = createText('');
      insertAtAnchor(empty, createInsertAnchor(empty, 0), '![a](x)');
      expect(empty.toString()).toBe('![a](x)\n');
    });
  });
});

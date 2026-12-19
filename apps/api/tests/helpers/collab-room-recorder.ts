/**
 * 同時編集の部屋 (`COLLAB_ROOM`) への通知を記録する、テスト用の代わり。
 */

/** 部屋への通知を記録する、`COLLAB_ROOM` の代わり。 */
export function createRoomRecorder(options: { fail?: boolean } = {}) {
  const calls: Array<{ documentId: string; path: string; method: string }> = [];
  const namespace = {
    idFromName: (name: string) => name,
    get: (documentId: string) => ({
      fetch: async (request: Request) => {
        if (options.fail) {
          throw new Error('部屋への接続の失敗');
        }
        calls.push({
          documentId,
          path: new URL(request.url).pathname,
          method: request.method,
        });
        return new Response(null, { status: 204 });
      },
    }),
  };
  return { calls, namespace: namespace as unknown as DurableObjectNamespace };
}

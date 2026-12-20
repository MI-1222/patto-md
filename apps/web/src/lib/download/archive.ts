import {
  planArchive,
  rewriteToRemoteUrls,
  toDownloadBaseName,
  type DownloadAttachment,
} from './archivePlan';

/** ダウンロードするファイル。 */
export interface DocumentDownload {
  /** ファイルの実体。 */
  blob: Blob;
  /** 保存するファイル名。同梱する画像がある場合は `.zip`、無い場合は `.md`。 */
  fileName: string;
  /** zip に同梱した画像の数。 */
  includedAssetCount: number;
  /** 取得に失敗して、同梱できなかった画像の数。 */
  failedAssetCount: number;
}

/** 画像を取得する関数。R2 キーから、画像のバイト列を返す。取得に失敗した場合は例外を投げる。 */
export type AssetFetcher = (r2Key: string) => Promise<Uint8Array>;

/** 画像を同時に取得する数の既定値。 */
const DEFAULT_ASSET_FETCH_CONCURRENCY = 4;

/** 画像 1 件の取得を待つ時間の上限 (ミリ秒)。応答が返らない要求で、ダウンロードが終わらなくなるのを防ぐ。 */
const ASSET_FETCH_TIMEOUT_MS = 30_000;

/**
 * 画像を、API のオリジンの配信パス (`/api/assets/<キー>`) から取得する。
 *
 * パスコード保護のフォルダの文書の画像は、閲覧トークンの Cookie か、所有者・管理者のセッションの Cookie を要る。
 * これらの Cookie は API のホストにだけ付くため、Web の中継を通すと認証を渡せず 401 になる。
 * そのため API へ直接、`credentials: 'include'` で要求する。API は Web のオリジンへの CORS を認証情報つきで許可している。
 *
 * @param r2Key - 画像の R2 キー。
 * @param apiBaseUrl - API のオリジン。
 * @returns 画像のバイト列。
 * @throws 通信に失敗した場合、30 秒以内に応答が無かった場合、または成功でない応答が返った場合。
 */
export async function fetchAssetBytes(
  r2Key: string,
  apiBaseUrl: string,
): Promise<Uint8Array> {
  const path = r2Key.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${apiBaseUrl}/api/assets/${path}`, {
    credentials: 'include',
    signal: AbortSignal.timeout(ASSET_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      `画像の取得に失敗しました (HTTP ${response.status}): ${r2Key}`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * 本文が参照する添付があり、画像を同梱した zip にできるかを判定する。
 *
 * @param content - 原本の Markdown。
 * @param attachments - 文書の添付。
 * @returns 同梱する画像が 1 つ以上ある場合は `true`。
 */
export async function hasArchivableAssets(
  content: string,
  attachments: readonly DownloadAttachment[],
): Promise<boolean> {
  return (await planArchive(content, attachments)).assets.length > 0;
}

/**
 * Markdown だけをダウンロードするファイルを作る。画像の参照は、API のオリジンを付けた絶対 URL にする。
 *
 * @param title - 文書のタイトル。
 * @param content - 原本の Markdown。
 * @param apiBaseUrl - API のオリジン。
 * @returns `.md` のファイル。
 */
export async function createMarkdownDownload(
  title: string,
  content: string,
  apiBaseUrl: string,
): Promise<DocumentDownload> {
  return {
    blob: new Blob([await rewriteToRemoteUrls(content, apiBaseUrl)], {
      type: 'text/markdown;charset=utf-8',
    }),
    fileName: `${toDownloadBaseName(title)}.md`,
    includedAssetCount: 0,
    failedAssetCount: 0,
  };
}

/**
 * 画像の取得に失敗したことを、利用者へ知らせる文言にする。
 *
 * 取得できた画像がある場合は、失敗した画像の参照を本文に元のまま残している。
 * 取得できた画像が 1 つも無い場合は、zip にせず、画像の参照を API の URL にした Markdown だけを保存している。
 *
 * @param download - `createDocumentArchive` が返したファイル。
 * @returns 失敗が無い場合は `null`。
 */
export function describeAssetFailure(
  download: DocumentDownload,
): string | null {
  if (download.failedAssetCount === 0) {
    return null;
  }
  if (download.includedAssetCount === 0) {
    return `画像 ${download.failedAssetCount} 件を取得できなかったため、Markdownだけを保存しました。画像の参照は、APIのURLにしています。`;
  }
  return `画像 ${download.failedAssetCount} 件を取得できませんでした。取得できなかった画像の参照は、本文に元のまま残しています。`;
}

/** zip の 1 件のエントリー。内容と、圧縮の設定。 */
export type ZipEntry = [Uint8Array, { level: 0 | 6 }];

/** `collectDocumentEntries` と `createDocumentArchive` の引数。 */
export interface CreateDocumentArchiveParams {
  /** 文書のタイトル。 */
  title: string;
  /** 原本の Markdown。 */
  content: string;
  /** 文書の添付。 */
  attachments: readonly DownloadAttachment[];
  /** API のオリジン。同梱できる画像が 1 つも無い場合に、本文の画像の参照を絶対 URL にするために使う。 */
  apiBaseUrl: string;
  /** 画像を取得する関数。省略時は、`apiBaseUrl` へ直接要求する `fetchAssetBytes`。 */
  fetchAsset?: AssetFetcher;
  /** 画像を同時に取得する数。省略時は 4。 */
  concurrency?: number;
}

/** `collectDocumentEntries` の結果。 */
export interface DocumentEntries {
  /** 本文のファイル名から拡張子を除いた名前。本文のエントリーは `<名前>.md`。 */
  baseName: string;
  /** zip に入れるエントリー (キー: zip 内のパス)。本文は圧縮し、画像は圧縮済みの形式が多いため圧縮しない。 */
  entries: Record<string, ZipEntry>;
  /** `entries` に同梱した画像の数。 */
  includedAssetCount: number;
  /** 取得に失敗して、同梱できなかった画像の数。 */
  failedAssetCount: number;
}

/**
 * 文書 1 件の zip に入れるエントリーを集める。
 *
 * 本文の画像の参照は zip 内の相対パス (`images/...`) に書き換える。
 * 一部の画像を取得できなかった場合は、取得できた画像だけを集め、取得できなかった画像の参照は元のまま残す。
 * 同梱できる画像が 1 つも無い場合 (参照が無い、またはすべて取得に失敗した場合) は、
 * 画像の参照を絶対 URL にした本文だけを返す。
 * 圧縮は行わないため、圧縮のライブラリは読み込まない。
 *
 * @param params - 文書の内容と、取得の設定。
 * @returns zip のエントリーと、画像の数。
 */
export async function collectDocumentEntries(
  params: CreateDocumentArchiveParams,
): Promise<DocumentEntries> {
  const {
    title,
    content,
    attachments,
    apiBaseUrl,
    fetchAsset = (r2Key: string) => fetchAssetBytes(r2Key, apiBaseUrl),
    concurrency = DEFAULT_ASSET_FETCH_CONCURRENCY,
  } = params;

  const baseName = toDownloadBaseName(title);
  const encoder = new TextEncoder();
  /** 画像の参照を絶対 URL にした本文だけのエントリーを作る。 */
  const markdownOnly = async (
    failedAssetCount: number,
  ): Promise<DocumentEntries> => ({
    baseName,
    entries: {
      [`${baseName}.md`]: [
        encoder.encode(await rewriteToRemoteUrls(content, apiBaseUrl)),
        { level: 6 },
      ],
    },
    includedAssetCount: 0,
    failedAssetCount,
  });

  const firstPlan = await planArchive(content, attachments);
  if (firstPlan.assets.length === 0) {
    return markdownOnly(0);
  }

  /** 取得できた画像 (キー: R2 キー)。 */
  const fetched = new Map<string, Uint8Array>();
  /** 取得に失敗した画像の R2 キー。 */
  const failed = new Set<string>();
  await runWithConcurrency(
    firstPlan.assets.map((asset) => asset.r2Key),
    concurrency,
    async (r2Key) => {
      try {
        fetched.set(r2Key, await fetchAsset(r2Key));
      } catch (error) {
        console.error('画像の取得に失敗。', r2Key, error);
        failed.add(r2Key);
      }
    },
  );

  // 取得に失敗した画像を除いて、本文と同梱する画像を決め直す。
  const plan =
    failed.size === 0
      ? firstPlan
      : await planArchive(content, attachments, { excludedR2Keys: failed });
  if (plan.assets.length === 0) {
    return markdownOnly(failed.size);
  }

  const entries: Record<string, ZipEntry> = {
    [`${baseName}.md`]: [encoder.encode(plan.markdown), { level: 6 }],
  };
  for (const asset of plan.assets) {
    entries[asset.path] = [fetched.get(asset.r2Key)!, { level: 0 }];
  }

  return {
    baseName,
    entries,
    includedAssetCount: plan.assets.length,
    failedAssetCount: failed.size,
  };
}

/**
 * 画像を同梱した zip をダウンロードするファイルとして作る。
 *
 * エントリーの集め方は `collectDocumentEntries` に従う。
 * 同梱できる画像が 1 つも無い場合は、zip にせず、画像の参照を絶対 URL にした `.md` を返す。
 * 圧縮のライブラリは、この関数を呼んだときに読み込む。
 *
 * @param params - 文書の内容と、取得の設定。
 * @returns ダウンロードするファイル。
 */
export async function createDocumentArchive(
  params: CreateDocumentArchiveParams,
): Promise<DocumentDownload> {
  const { baseName, entries, includedAssetCount, failedAssetCount } =
    await collectDocumentEntries(params);

  if (includedAssetCount === 0) {
    return {
      blob: new Blob([entries[`${baseName}.md`][0] as BlobPart], {
        type: 'text/markdown;charset=utf-8',
      }),
      fileName: `${baseName}.md`,
      includedAssetCount: 0,
      failedAssetCount,
    };
  }

  const { zipSync } = await import('fflate');
  return {
    blob: new Blob([zipSync(entries) as BlobPart], { type: 'application/zip' }),
    fileName: `${baseName}.zip`,
    includedAssetCount,
    failedAssetCount,
  };
}

/**
 * 要素ごとの非同期の処理を、同時に実行する数を制限して実行する。
 *
 * @param items - 処理する要素。
 * @param concurrency - 同時に実行する数の上限 (1 未満は 1 にする)。
 * @param task - 要素ごとの処理。例外を投げない前提とする。
 */
async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const item = items[nextIndex];
        nextIndex += 1;
        await task(item);
      }
    }),
  );
}

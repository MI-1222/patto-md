import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_PASSCODE_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TOTAL_FILE_SIZE,
  MIN_PASSCODE_LENGTH,
  generatePlaceholderR2Key,
  type DocumentAttachmentCommit,
  type DocumentCommitRequest,
  type DocumentVisibility,
  type ExpirationPreset,
  type UploadSignFileItem,
} from '@patto-md/shared';
import type { NonImageNotationKind } from '@patto-md/shared/markdown';
import {
  commitDocument,
  requestUploadSign,
  requireApiUrl,
  resolveFolder,
  resolveFrontendUrl,
  uploadDirectToR2,
} from '../lib/api-client.ts';
import { requirePat } from '../lib/auth.ts';
import { copyToClipboard } from '../lib/clipboard.ts';
import { parseFolderOption, parseTagOption } from '../lib/destination.ts';
import {
  extractAndResolveAssets,
  extractTitle,
  OUTSIDE_ROOT_REASON,
  replaceMarkdownImageUrls,
  resolveMarkdownSourcePath,
  type ResolvedAssetsResult,
} from '../lib/markdown.ts';
import type { PublishCommandOptions } from '../types.ts';

/**
 * 本文の画像の参照を、添付ごとのキーの配信 URL (`/api/assets/<key>`) へ置換する。
 *
 * @param content - 原本の Markdown。
 * @param resolved - `content` から抽出して解決した画像。
 * @param keys - 添付のキー (`resolved.assets` と同じ順)。
 * @returns 画像の URL を置換した Markdown。
 */
function replaceAssetUrls(
  content: string,
  resolved: ResolvedAssetsResult,
  keys: readonly string[],
): string {
  /** 参照元のパスから置換先の URL を引く表。 */
  const pathMapping = new Map<string, string>();
  resolved.assets.forEach((asset, index) => {
    const assetUrl = `/api/assets/${keys[index]}`;
    const targetPaths =
      asset.originalPaths && asset.originalPaths.length > 0
        ? asset.originalPaths
        : [asset.originalPath];
    for (const refPath of targetPaths) {
      pathMapping.set(refPath, assetUrl);
    }
  });
  return replaceMarkdownImageUrls(content, resolved.imageRefs, pathMapping);
}

/** 画像の記法として扱われない書き方の種類ごとの説明 (Web の公開画面と同じ文言)。 */
const NON_IMAGE_NOTATION_LABELS: Record<NonImageNotationKind, string> = {
  'html-img': 'HTML の画像は表示されません',
  'wiki-embed': 'Obsidian の埋め込みは画像になりません',
  'broken-image': '画像の記法になっていません',
};

/**
 * publish コマンドを実行する。
 *
 * ローカルのMarkdownファイルと相対参照された画像を解析し、Presigned PUT URL を経由して
 * 直接R2ストレージへアップロードした上で、本文内の画像パスを永続URLに置換してコミットし、
 * 発行された閲覧用パーマリンクを表示する。
 *
 * @param filePath - 対象Markdownファイルのパス。
 * @param options - 実行オプション。
 */
export async function runPublish(
  filePath: string,
  options: PublishCommandOptions = {},
): Promise<void> {
  let pat: string;
  try {
    pat = await requirePat(options.token);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }

  const absoluteMarkdownPath = path.resolve(filePath);
  let rawMarkdownContent: string;
  try {
    const stats = await fs.stat(absoluteMarkdownPath);
    if (!stats.isFile()) {
      console.error(`指定されたパスはファイルではありません: ${filePath}`);
      process.exitCode = 1;
      return;
    }
    const sourcePath = await resolveMarkdownSourcePath(absoluteMarkdownPath);
    if (sourcePath === null) {
      console.error(
        `シンボリックリンクの参照先が Markdown ファイル(.md, .markdown)ではありません: ${filePath}`,
      );
      process.exitCode = 1;
      return;
    }
    rawMarkdownContent = await fs.readFile(sourcePath, 'utf-8');
  } catch (error) {
    console.error(
      `Markdownファイルの読み込みに失敗しました: ${(error as Error).message}`,
    );
    process.exitCode = 1;
    return;
  }

  let title =
    options.title && options.title.trim().length > 0
      ? options.title.trim()
      : extractTitle(rawMarkdownContent, absoluteMarkdownPath);

  if (title.length > MAX_TITLE_LENGTH) {
    if (options.title) {
      console.error(
        `タイトルは${MAX_TITLE_LENGTH}文字以内で指定してください。(指定文字数: ${title.length})`,
      );
      process.exitCode = 1;
      return;
    }
    console.warn(
      `警告: 本文見出しから抽出したタイトルが${MAX_TITLE_LENGTH}文字を超えているため切り詰めます。`,
    );
    title = title.slice(0, MAX_TITLE_LENGTH);
  }

  const expiration: ExpirationPreset = options.expiration || '7days';

  const passcode = options.passcode?.trim();
  let visibility: DocumentVisibility;

  if (options.passcode !== undefined) {
    if (
      !passcode ||
      passcode.length < MIN_PASSCODE_LENGTH ||
      passcode.length > MAX_PASSCODE_LENGTH
    ) {
      console.error(
        `パスコードは${MIN_PASSCODE_LENGTH}文字以上${MAX_PASSCODE_LENGTH}文字以下で指定してください。(指定文字数: ${passcode ? passcode.length : 0})`,
      );
      process.exitCode = 1;
      return;
    }
    if (options.visibility && options.visibility !== 'protected') {
      console.error(
        `--passcode 指定時は公開範囲(--visibility)を 'protected' に設定する必要があります。(指定値: ${options.visibility})`,
      );
      process.exitCode = 1;
      return;
    }
    visibility = 'protected';
  } else {
    visibility = options.visibility || 'unlisted';
    if (visibility === 'protected') {
      console.error(
        `公開範囲(--visibility)に 'protected' を指定する場合は、--passcode で暗証番号(${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字)を指定する必要があります。`,
      );
      process.exitCode = 1;
      return;
    }
  }

  let folderSlug: string | undefined;
  if (options.folder !== undefined) {
    const parsedFolder = parseFolderOption(options.folder);
    if (!parsedFolder.ok) {
      console.error(parsedFolder.message);
      process.exitCode = 1;
      return;
    }
    folderSlug = parsedFolder.value;
  }

  let tags: string[] | undefined;
  if (options.tag !== undefined) {
    const parsedTags = parseTagOption(options.tag);
    if (!parsedTags.ok) {
      console.error(parsedTags.message);
      process.exitCode = 1;
      return;
    }
    tags = parsedTags.value;
  }

  if (options.root !== undefined) {
    // 空文字列や数字だけの指定は引数解析で数値になるため、文字列以外は受け付けない。
    const isDirectory =
      typeof options.root === 'string' &&
      (await fs.stat(options.root).then(
        (stats) => stats.isDirectory(),
        () => false,
      ));
    if (!isDirectory) {
      console.error(
        '--root には存在するディレクトリを 1 つ指定してください。(数字だけの名前は ./2026 の形式で指定)',
      );
      process.exitCode = 1;
      return;
    }
  }

  console.log(`Markdown本文を解析中: ${path.basename(absoluteMarkdownPath)}`);
  const resolved = await extractAndResolveAssets(
    rawMarkdownContent,
    absoluteMarkdownPath,
    { root: options.root },
  );

  if (resolved.invalidPaths.length > 0) {
    console.error('参照画像に不正なファイルが含まれています:');
    for (const item of resolved.invalidPaths) {
      console.error(`  - ${item.path}: ${item.reason}`);
    }
    if (
      resolved.invalidPaths.some((item) => item.reason === OUTSIDE_ROOT_REASON)
    ) {
      console.error(
        '読み込みを許可するディレクトリは --root <dir> で指定できます。(未指定時は Markdown ファイルのあるディレクトリ)',
      );
    }
    process.exitCode = 1;
    return;
  }

  if (resolved.nonImageNotations.length > 0) {
    console.warn(
      '警告: 次の書き方は画像として表示されません。画像は ![説明](パス) の形で書き、パスに空白を含む場合は < と > で囲んでください:',
    );
    for (const notation of resolved.nonImageNotations) {
      console.warn(
        `  - ${notation.line} 行目: ${notation.text} (${NON_IMAGE_NOTATION_LABELS[notation.kind]})`,
      );
    }
  }

  if (resolved.hostedAssetUrls.length > 0) {
    console.warn(
      '警告: 公開済みの画像は、アップロードせずにそのまま参照します。元の文書の削除、有効期限の切れ、有効期限の延長などで、表示されなくなることがあります:',
    );
    for (const url of resolved.hostedAssetUrls) {
      console.warn(`  - ${url}`);
    }
  }

  if (resolved.missingPaths.length > 0) {
    const allowMissing = options.allowMissing || options.allowIncomplete;
    if (allowMissing) {
      console.warn('警告: 以下の参照画像が存在しないためスキップします:');
      for (const missing of resolved.missingPaths) {
        console.warn(`  - ${missing}`);
      }
    } else {
      console.error(
        '以下の参照画像がローカルに見つかりません(--allow-missing オプションでリンク切れ公開を許可可能):',
      );
      for (const missing of resolved.missingPaths) {
        console.error(`  - ${missing}`);
      }
      process.exitCode = 1;
      return;
    }
  }

  // 署名にはアップロードする本体の大きさを申告する。キーは署名の発行で決まるため、
  // 同じ長さの仮のキーで画像の URL を置換して数える。
  const markdownByteLength = Buffer.byteLength(
    replaceAssetUrls(
      rawMarkdownContent,
      resolved,
      resolved.assets.map((asset) =>
        generatePlaceholderR2Key(asset.fileName, expiration),
      ),
    ),
    'utf-8',
  );
  const totalAssetsSize = resolved.assets.reduce(
    (sum, item) => sum + item.size,
    0,
  );
  const totalUploadSize = markdownByteLength + totalAssetsSize;

  if (totalUploadSize > MAX_TOTAL_FILE_SIZE) {
    console.error(
      `全体の合計ファイルサイズ制限(30MB)を超過しています: ${(totalUploadSize / 1024 / 1024).toFixed(2)}MB`,
    );
    process.exitCode = 1;
    return;
  }

  let apiUrl: string;
  try {
    apiUrl = await requireApiUrl(options.apiUrl);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }
  const frontendUrl = await resolveFrontendUrl(options.frontendUrl, apiUrl);

  // 投稿先は、ファイルの送信より前に確かめる。存在しないフォルダへ、本文を送らないためである。
  let folderId: string | undefined;
  let canonicalFolderSlug: string | undefined;
  if (folderSlug !== undefined) {
    try {
      const folder = await resolveFolder(folderSlug, apiUrl);
      folderId = folder.id;
      canonicalFolderSlug = folder.slug;
    } catch (error) {
      console.error((error as Error).message);
      process.exitCode = 1;
      return;
    }
  }

  console.log(
    `アップロード準備中(画像 ${resolved.assets.length} 件, 合計 ${(totalUploadSize / 1024).toFixed(1)} KB)...`,
  );

  const markdownFileName = path.basename(absoluteMarkdownPath);
  const signFilesPayload: UploadSignFileItem[] = [
    {
      name: markdownFileName,
      size: markdownByteLength,
      type: 'text/markdown',
    },
    ...resolved.assets.map((asset) => ({
      name: asset.fileName,
      size: asset.size,
      type: asset.mimeType,
    })),
  ];

  let signResponse;
  try {
    signResponse = await requestUploadSign(
      signFilesPayload,
      expiration,
      pat,
      apiUrl,
    );
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }

  const markdownSignItem = signResponse.files[0];
  const imageSignItems = signResponse.files.slice(1);

  if (!markdownSignItem || imageSignItems.length !== resolved.assets.length) {
    console.error('署名レスポンスのファイル件数が一致しません。');
    process.exitCode = 1;
    return;
  }

  console.log('アセットをストレージへ直接アップロード中...');
  const attachments: DocumentAttachmentCommit[] = [];

  const uploadPromises = resolved.assets.map(async (asset, index) => {
    const signedItem = imageSignItems[index];
    if (!signedItem) {
      throw new Error(`署名情報の取得に失敗しました: ${asset.fileName}`);
    }

    await uploadDirectToR2(signedItem.uploadUrl, asset.buffer, asset.mimeType);

    attachments.push({
      id: signedItem.fileId,
      fileName: asset.fileName,
      r2Key: signedItem.r2Key,
      fileSize: asset.size,
      mimeType: asset.mimeType,
    });
  });

  try {
    await Promise.all(uploadPromises);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }

  const replacedMarkdownContent = replaceAssetUrls(
    rawMarkdownContent,
    resolved,
    imageSignItems.map((item) => item.r2Key),
  );
  const replacedBuffer = Buffer.from(replacedMarkdownContent, 'utf-8');

  try {
    await uploadDirectToR2(
      markdownSignItem.uploadUrl,
      replacedBuffer,
      'text/markdown',
    );
  } catch (error) {
    console.error(
      `Markdown本文のストレージ送信に失敗しました: ${(error as Error).message}`,
    );
    process.exitCode = 1;
    return;
  }

  console.log('ドキュメントをコミット中...');
  const commitPayload: DocumentCommitRequest = {
    title,
    contentR2Key: markdownSignItem.r2Key,
    attachments,
    expiration,
    visibility,
    ...(visibility === 'protected' && passcode ? { passcode } : {}),
    ...(folderId ? { folderId } : {}),
    ...(tags ? { tags } : {}),
  };

  let commitResult;
  try {
    commitResult = await commitDocument(commitPayload, pat, apiUrl);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }

  const publicUrl = `${frontendUrl}/p/${commitResult.id}`;

  let copied = false;
  if (options.copy !== false) {
    copied = await copyToClipboard(publicUrl);
  }

  console.log('\n--- 公開完了 ---');
  console.log(`タイトル: ${title}`);
  console.log(`URL: ${publicUrl}`);
  console.log(`有効期限: ${expiration}`);
  console.log(`公開範囲: ${visibility}`);
  if (canonicalFolderSlug !== undefined) {
    console.log(`フォルダ: ${canonicalFolderSlug}`);
    if (visibility !== 'public') {
      const hint =
        visibility === 'protected'
          ? '(パスコードを付けない場合は --visibility public で変更可能)'
          : '(--visibility public で変更可能)';
      console.log(
        `公開範囲が ${visibility} のため、文書はフォルダの管理者以外の一覧に表示されません。${hint}`,
      );
    }
  }
  if (tags) {
    console.log(`タグ: ${tags.join(', ')}`);
  }
  if (options.copy !== false) {
    console.log(
      copied
        ? 'クリップボードにURLをコピーしました。'
        : 'クリップボードへの自動コピーはスキップされました。',
    );
  }
}

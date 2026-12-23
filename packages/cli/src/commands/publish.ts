import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BYTES_PER_MIB,
  MAX_PASSCODE_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_TOTAL_FILE_SIZE,
  MIN_PASSCODE_LENGTH,
  generatePlaceholderR2Key,
  isValidPasscodeLength,
  type DocumentAttachmentCommit,
  type DocumentCommitRequest,
  type DocumentVisibility,
  type ExpirationPreset,
  type UploadSignFileItem,
} from '@patto-md/shared';
import { NON_IMAGE_NOTATION_LABELS } from '@patto-md/shared/markdown';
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
import { CliUserError, toCliUserError } from '../lib/errors.ts';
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

/** 公開の前に、オプションと本文から決める設定。 */
interface PublishSettings {
  /** 文書のタイトル。 */
  title: string;

  /** 有効期限のプリセット。 */
  expiration: ExpirationPreset;

  /** 公開範囲。 */
  visibility: DocumentVisibility;

  /** パスコード。指定が無い場合は `undefined`。 */
  passcode: string | undefined;

  /** 投稿先のフォルダの指定 (slug、別名、または URL から取り出した値)。 */
  folderSlug: string | undefined;

  /** 文書に付けるタグ。 */
  tags: string[] | undefined;
}

/** 接続先の API とフロントエンド、投稿先のフォルダ。 */
interface PublishDestination {
  /** API のベース URL。 */
  apiUrl: string;

  /** 閲覧用のフロントエンドのベース URL。 */
  frontendUrl: string;

  /** 投稿先のフォルダの ID。指定が無い場合は `undefined`。 */
  folderId: string | undefined;

  /** 投稿先のフォルダの正規の slug。指定が無い場合は `undefined`。 */
  canonicalFolderSlug: string | undefined;
}

/** ストレージへ送り終えたファイルの情報。 */
interface UploadedFiles {
  /** 本文の保存先の R2 キー。 */
  markdownKey: string;

  /** 画像の添付。 */
  attachments: DocumentAttachmentCommit[];
}

/**
 * PAT を取得する。
 *
 * @param options - 実行オプション。
 * @returns PAT。
 * @throws {CliUserError} PAT が見つからない場合。
 */
async function loadPat(options: PublishCommandOptions): Promise<string> {
  try {
    return await requirePat(options.token);
  } catch (error) {
    throw toCliUserError(error);
  }
}

/**
 * 公開する Markdown ファイルを読む。
 *
 * シンボリックリンクは、参照先が Markdown ファイルの場合に限って、参照先を読む。
 *
 * @param filePath - 指定されたファイルのパス。
 * @returns 絶対パスと、本文。
 * @throws {CliUserError} ファイルでない場合、参照先が Markdown でない場合、読み込みに失敗した場合。
 */
async function readMarkdownSource(
  filePath: string,
): Promise<{ absolutePath: string; content: string }> {
  const absolutePath = path.resolve(filePath);
  try {
    const stats = await fs.stat(absolutePath);
    if (!stats.isFile()) {
      throw new CliUserError(
        `指定されたパスはファイルではありません: ${filePath}`,
      );
    }
    const sourcePath = await resolveMarkdownSourcePath(absolutePath);
    if (sourcePath === null) {
      throw new CliUserError(
        `シンボリックリンクの参照先が Markdown ファイル(.md, .markdown)ではありません: ${filePath}`,
      );
    }
    return {
      absolutePath,
      content: await fs.readFile(sourcePath, 'utf-8'),
    };
  } catch (error) {
    if (error instanceof CliUserError) {
      throw error;
    }
    throw toCliUserError(error, 'Markdownファイルの読み込みに失敗しました: ');
  }
}

/**
 * タイトルを決める。指定が無い場合は、本文の見出しとファイル名から求める。
 *
 * @param options - 実行オプション。
 * @param content - 本文。
 * @param absolutePath - Markdown ファイルの絶対パス。
 * @returns 上限以内のタイトル。
 * @throws {CliUserError} 指定したタイトルが上限を超えている場合。
 */
function resolveTitle(
  options: PublishCommandOptions,
  content: string,
  absolutePath: string,
): string {
  const title =
    options.title && options.title.trim().length > 0
      ? options.title.trim()
      : extractTitle(content, absolutePath);

  if (title.length <= MAX_TITLE_LENGTH) {
    return title;
  }
  if (options.title) {
    throw new CliUserError(
      `タイトルは${MAX_TITLE_LENGTH}文字以内で指定してください。(指定文字数: ${title.length})`,
    );
  }
  console.warn(
    `警告: 本文見出しから抽出したタイトルが${MAX_TITLE_LENGTH}文字を超えているため切り詰めます。`,
  );
  return title.slice(0, MAX_TITLE_LENGTH);
}

/**
 * 公開範囲とパスコードを、オプションの組み合わせから決める。
 *
 * @param options - 実行オプション。
 * @returns 公開範囲と、パスコード。
 * @throws {CliUserError} パスコードの長さや、公開範囲との組み合わせが不正な場合。
 */
function resolveVisibility(options: PublishCommandOptions): {
  visibility: DocumentVisibility;
  passcode: string | undefined;
} {
  const passcode = options.passcode?.trim();

  if (options.passcode !== undefined) {
    if (!passcode || !isValidPasscodeLength(passcode)) {
      throw new CliUserError(
        `パスコードは${MIN_PASSCODE_LENGTH}文字以上${MAX_PASSCODE_LENGTH}文字以下で指定してください。(指定文字数: ${passcode ? passcode.length : 0})`,
      );
    }
    if (options.visibility && options.visibility !== 'protected') {
      throw new CliUserError(
        `--passcode 指定時は公開範囲(--visibility)を 'protected' に設定する必要があります。(指定値: ${options.visibility})`,
      );
    }
    return { visibility: 'protected', passcode };
  }

  const visibility = options.visibility || 'unlisted';
  if (visibility === 'protected') {
    throw new CliUserError(
      `公開範囲(--visibility)に 'protected' を指定する場合は、--passcode で暗証番号(${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字)を指定する必要があります。`,
    );
  }
  return { visibility, passcode };
}

/**
 * オプションと本文から、公開の設定を決める。
 *
 * @param options - 実行オプション。
 * @param content - 本文。
 * @param absolutePath - Markdown ファイルの絶対パス。
 * @returns 公開の設定。
 * @throws {CliUserError} いずれかの指定が不正な場合。
 */
function resolveSettings(
  options: PublishCommandOptions,
  content: string,
  absolutePath: string,
): PublishSettings {
  const title = resolveTitle(options, content, absolutePath);
  const expiration: ExpirationPreset = options.expiration || '7days';
  const { visibility, passcode } = resolveVisibility(options);

  let folderSlug: string | undefined;
  if (options.folder !== undefined) {
    const parsedFolder = parseFolderOption(options.folder);
    if (!parsedFolder.ok) {
      throw new CliUserError(parsedFolder.message);
    }
    folderSlug = parsedFolder.value;
  }

  let tags: string[] | undefined;
  if (options.tag !== undefined) {
    const parsedTags = parseTagOption(options.tag);
    if (!parsedTags.ok) {
      throw new CliUserError(parsedTags.message);
    }
    tags = parsedTags.value;
  }

  return { title, expiration, visibility, passcode, folderSlug, tags };
}

/**
 * `--root` に、存在するディレクトリが指定されているかを確かめる。
 *
 * @param root - `--root` の値。指定が無い場合は `undefined`。
 * @throws {CliUserError} ディレクトリでない場合。
 */
async function validateRootOption(root: unknown): Promise<void> {
  if (root === undefined) {
    return;
  }
  // 空文字列や数字だけの指定は引数解析で数値になるため、文字列以外は受け付けない。
  const isDirectory =
    typeof root === 'string' &&
    (await fs.stat(root).then(
      (stats) => stats.isDirectory(),
      () => false,
    ));
  if (!isDirectory) {
    throw new CliUserError(
      '--root には存在するディレクトリを 1 つ指定してください。(数字だけの名前は ./2026 の形式で指定)',
    );
  }
}

/**
 * 画像の解決結果の問題を表示する。公開を続けられない問題は、例外にする。
 *
 * @param resolved - 解決した画像。
 * @param options - 実行オプション。
 * @throws {CliUserError} 不正な画像がある場合、または画像が無く、スキップも許可されていない場合。
 */
function reportAssetProblems(
  resolved: ResolvedAssetsResult,
  options: PublishCommandOptions,
): void {
  if (resolved.invalidPaths.length > 0) {
    const details = resolved.invalidPaths.map(
      (item) => `  - ${item.path}: ${item.reason}`,
    );
    if (
      resolved.invalidPaths.some((item) => item.reason === OUTSIDE_ROOT_REASON)
    ) {
      details.push(
        '読み込みを許可するディレクトリは --root <dir> で指定できます。(未指定時は Markdown ファイルのあるディレクトリ)',
      );
    }
    throw new CliUserError(
      '参照画像に不正なファイルが含まれています:',
      ...details,
    );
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
    if (!allowMissing) {
      throw new CliUserError(
        '以下の参照画像がローカルに見つかりません(--allow-missing オプションでリンク切れ公開を許可可能):',
        ...resolved.missingPaths.map((missing) => `  - ${missing}`),
      );
    }
    console.warn('警告: 以下の参照画像が存在しないためスキップします:');
    for (const missing of resolved.missingPaths) {
      console.warn(`  - ${missing}`);
    }
  }
}

/**
 * アップロードする本文と画像の大きさを求め、合計の上限を確かめる。
 *
 * 署名にはアップロードする本体の大きさを申告する。キーは署名の発行で決まるため、
 * 同じ長さの仮のキーで画像の URL を置換して数える。
 *
 * @param content - 原本の Markdown。
 * @param resolved - 解決した画像。
 * @param expiration - 有効期限のプリセット。
 * @returns 置換後の本文のバイト数と、合計のバイト数。
 * @throws {CliUserError} 合計が上限を超える場合。
 */
function measureUpload(
  content: string,
  resolved: ResolvedAssetsResult,
  expiration: ExpirationPreset,
): { markdownByteLength: number; totalUploadSize: number } {
  const markdownByteLength = Buffer.byteLength(
    replaceAssetUrls(
      content,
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
    throw new CliUserError(
      `全体の合計ファイルサイズ制限(30MB)を超過しています: ${(totalUploadSize / BYTES_PER_MIB).toFixed(2)}MB`,
    );
  }
  return { markdownByteLength, totalUploadSize };
}

/**
 * 接続先を解決し、投稿先のフォルダがあれば存在を確かめる。
 *
 * 投稿先は、ファイルの送信より前に確かめる。存在しないフォルダへ、本文を送らないためである。
 *
 * @param options - 実行オプション。
 * @param folderSlug - 投稿先のフォルダの指定。
 * @returns 接続先と、投稿先のフォルダ。
 * @throws {CliUserError} 接続先が未設定の場合、フォルダを解決できない場合。
 */
async function resolveDestination(
  options: PublishCommandOptions,
  folderSlug: string | undefined,
): Promise<PublishDestination> {
  let apiUrl: string;
  try {
    apiUrl = await requireApiUrl(options.apiUrl);
  } catch (error) {
    throw toCliUserError(error);
  }
  const frontendUrl = await resolveFrontendUrl(options.frontendUrl, apiUrl);

  if (folderSlug === undefined) {
    return {
      apiUrl,
      frontendUrl,
      folderId: undefined,
      canonicalFolderSlug: undefined,
    };
  }
  try {
    const folder = await resolveFolder(folderSlug, apiUrl);
    return {
      apiUrl,
      frontendUrl,
      folderId: folder.id,
      canonicalFolderSlug: folder.slug,
    };
  } catch (error) {
    throw toCliUserError(error);
  }
}

/**
 * 署名を発行し、画像と本文を R2 へ直接アップロードする。
 *
 * @param params - アップロードに必要な情報。
 * @returns 本文の R2 キーと、画像の添付。
 * @throws {CliUserError} 署名の発行か、アップロードに失敗した場合。
 */
async function uploadFiles(params: {
  absoluteMarkdownPath: string;
  content: string;
  resolved: ResolvedAssetsResult;
  expiration: ExpirationPreset;
  markdownByteLength: number;
  pat: string;
  apiUrl: string;
}): Promise<UploadedFiles> {
  const {
    absoluteMarkdownPath,
    content,
    resolved,
    expiration,
    markdownByteLength,
    pat,
    apiUrl,
  } = params;

  const signFilesPayload: UploadSignFileItem[] = [
    {
      name: path.basename(absoluteMarkdownPath),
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
    throw toCliUserError(error);
  }

  const markdownSignItem = signResponse.files[0];
  const imageSignItems = signResponse.files.slice(1);

  if (!markdownSignItem || imageSignItems.length !== resolved.assets.length) {
    throw new CliUserError('署名レスポンスのファイル件数が一致しません。');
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
    throw toCliUserError(error);
  }

  const replacedMarkdownContent = replaceAssetUrls(
    content,
    resolved,
    imageSignItems.map((item) => item.r2Key),
  );

  try {
    await uploadDirectToR2(
      markdownSignItem.uploadUrl,
      Buffer.from(replacedMarkdownContent, 'utf-8'),
      'text/markdown',
    );
  } catch (error) {
    throw toCliUserError(error, 'Markdown本文のストレージ送信に失敗しました: ');
  }

  return { markdownKey: markdownSignItem.r2Key, attachments };
}

/**
 * 公開の結果を表示し、必要ならクリップボードへ URL をコピーする。
 *
 * @param params - 表示する内容。
 */
async function reportPublished(params: {
  settings: PublishSettings;
  destination: PublishDestination;
  publicUrl: string;
  copy: boolean;
}): Promise<void> {
  const { settings, destination, publicUrl, copy } = params;
  const { title, expiration, visibility, tags } = settings;

  let copied = false;
  if (copy) {
    copied = await copyToClipboard(publicUrl);
  }

  console.log('\n--- 公開完了 ---');
  console.log(`タイトル: ${title}`);
  console.log(`URL: ${publicUrl}`);
  console.log(`有効期限: ${expiration}`);
  console.log(`公開範囲: ${visibility}`);
  if (destination.canonicalFolderSlug !== undefined) {
    console.log(`フォルダ: ${destination.canonicalFolderSlug}`);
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
  if (copy) {
    console.log(
      copied
        ? 'クリップボードにURLをコピーしました。'
        : 'クリップボードへの自動コピーはスキップされました。',
    );
  }
}

/**
 * 公開の各段階を順に実行する。想定内の失敗は `CliUserError` を投げる。
 *
 * @param filePath - 対象Markdownファイルのパス。
 * @param options - 実行オプション。
 */
async function publishDocument(
  filePath: string,
  options: PublishCommandOptions,
): Promise<void> {
  const pat = await loadPat(options);
  const source = await readMarkdownSource(filePath);
  const settings = resolveSettings(
    options,
    source.content,
    source.absolutePath,
  );
  await validateRootOption(options.root);

  console.log(`Markdown本文を解析中: ${path.basename(source.absolutePath)}`);
  const resolved = await extractAndResolveAssets(
    source.content,
    source.absolutePath,
    { root: options.root },
  );
  reportAssetProblems(resolved, options);

  const { markdownByteLength, totalUploadSize } = measureUpload(
    source.content,
    resolved,
    settings.expiration,
  );
  const destination = await resolveDestination(options, settings.folderSlug);

  console.log(
    `アップロード準備中(画像 ${resolved.assets.length} 件, 合計 ${(totalUploadSize / 1024).toFixed(1)} KB)...`,
  );
  const uploaded = await uploadFiles({
    absoluteMarkdownPath: source.absolutePath,
    content: source.content,
    resolved,
    expiration: settings.expiration,
    markdownByteLength,
    pat,
    apiUrl: destination.apiUrl,
  });

  console.log('ドキュメントをコミット中...');
  const { title, expiration, visibility, passcode, tags } = settings;
  const commitPayload: DocumentCommitRequest = {
    title,
    contentR2Key: uploaded.markdownKey,
    attachments: uploaded.attachments,
    expiration,
    visibility,
    ...(visibility === 'protected' && passcode ? { passcode } : {}),
    ...(destination.folderId ? { folderId: destination.folderId } : {}),
    ...(tags ? { tags } : {}),
  };

  let commitResult;
  try {
    commitResult = await commitDocument(commitPayload, pat, destination.apiUrl);
  } catch (error) {
    throw toCliUserError(error);
  }

  await reportPublished({
    settings,
    destination,
    publicUrl: `${destination.frontendUrl}/p/${commitResult.id}`,
    copy: options.copy !== false,
  });
}

/**
 * publish コマンドを実行する。
 *
 * ローカルのMarkdownファイルと相対参照された画像を解析し、Presigned PUT URL を経由して
 * 直接R2ストレージへアップロードした上で、本文内の画像パスを永続URLに置換してコミットし、
 * 発行された閲覧用パーマリンクを表示する。
 * 想定内の失敗は、文言を標準エラー出力へ書き、終了コードを 1 にする。
 *
 * 次の図は、公開の処理の順序と通信先を示す。送信や登録に失敗した場合は、その場で処理を中断する。
 * CLI は、失敗した場合も、送信を終えたオブジェクトを削除しない。
 *
 * ```mermaid
 * sequenceDiagram
 *   participant CLI
 *   participant API
 *   participant R2
 *   Note over CLI: PAT の取得、本文の読み込み、<br>オプションの検査
 *   Note over CLI: 画像の参照の解決と問題の報告、<br>合計サイズの確認、接続先の解決
 *   opt フォルダの指定がある
 *     CLI->>API: GET /api/folders/:slug/resolve
 *     API-->>CLI: フォルダの ID と正規の slug
 *   end
 *   CLI->>API: POST /api/upload/sign
 *   API-->>CLI: ファイルごとの署名済み URL と R2 キー
 *   par 画像ごとに並列
 *     CLI->>R2: PUT 画像
 *   end
 *   Note over CLI: 本文の画像の URL を<br>/api/assets/ と R2 キーへ置換
 *   CLI->>R2: PUT 本文
 *   CLI->>API: POST /api/documents
 *   API-->>CLI: 文書の ID
 *   Note over CLI: URL のコピー（--no-copy で省略）と<br>結果の表示
 * ```
 *
 * @param filePath - 対象Markdownファイルのパス。
 * @param options - 実行オプション。
 */
export async function runPublish(
  filePath: string,
  options: PublishCommandOptions = {},
): Promise<void> {
  try {
    await publishDocument(filePath, options);
  } catch (error) {
    if (error instanceof CliUserError) {
      for (const line of error.lines) {
        console.error(line);
      }
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

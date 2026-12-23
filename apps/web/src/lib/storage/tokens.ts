/**
 * トークンの保存と取得の入口。
 *
 * 文書の権限トークンは `documentTokens.ts`、パスコード保護の閲覧用署名トークンは `passcodeViewTokens.ts` に置く。
 * 利用側が読み込む場所を変えずに済むよう、ここから再エクスポートする。
 * 2 つのファイルが共有する内部の読み書きは、ここからは公開しない。
 *
 * @module
 */
export {
  DOCUMENT_TOKENS_STORAGE_KEY,
  clearStaleTokens,
  consumeTokenFromUrlHash,
  discardCapabilityTokens,
  getAllDocumentTokens,
  getDocumentTokenRole,
  getDocumentTokens,
  hasEditPermission,
  hasModifyPermission,
  mergeImportedDocumentTokens,
  removeDocumentTokens,
  saveDocumentTokens,
  type DocumentTokenMap,
  type DocumentTokenRole,
  type ImportedDocumentTokens,
  type StoredDocumentTokens,
} from './documentTokens.ts';
export {
  getFolderPasscodeViewToken,
  getPasscodeViewToken,
  removePasscodeViewToken,
  saveFolderPasscodeViewToken,
  savePasscodeViewToken,
} from './passcodeViewTokens.ts';

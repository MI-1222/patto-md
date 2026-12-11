/**
 * 移行の画面 (`/migrate`) の操作。
 *
 * 移行元 (`workers.dev`) では、このブラウザに保存した情報をフラグメントに載せて、移行先の画面へ移る。
 * 移行先では、フラグメントの情報をアドレスバーから消してから件数を示し、利用者が取り込みを押したときに保存する。
 * 開いただけで取り込まないのは、他のサイトが用意したリンクで、知らない文書のトークンを足されないようにするためである。
 * 取り込みでは、既に保存しているトークンを上書きしない。
 */
import {
  collectMigrationPayload,
  decodeMigrationHash,
  encodeMigrationHash,
  hasMigrationHash,
  importMigrationPayload,
  type MigrationPayload,
} from '../storage/migration.ts';

/** 移行の画面の操作の設定。 */
export interface MigrationPageOptions {
  /** 移行先へ移る処理。既定は `window.location.assign`。 */
  navigate?: (url: string) => void;
}

/**
 * 件数の説明の文言を作る。
 *
 * @param payload - 移す情報。
 */
function describePayload(payload: MigrationPayload): string {
  return describeCounts(payload.documents.length, payload.documentIds.length);
}

/**
 * 件数の文言を作る。
 *
 * @param documentCount - トークンを保存した文書の数。
 * @param documentIdCount - 作成した文書の一覧の件数。
 */
function describeCounts(
  documentCount: number,
  documentIdCount: number,
): string {
  return `トークンを保存した文書: ${documentCount} 件、作成した文書の一覧: ${documentIdCount} 件`;
}

/**
 * 移す情報が空かを判定する。
 *
 * @param payload - 移す情報。
 */
function isEmptyPayload(payload: MigrationPayload): boolean {
  return payload.documents.length === 0 && payload.documentIds.length === 0;
}

/**
 * 移行の画面の操作を初期化する。
 *
 * `data-migration-export` (移行元) か `data-migration-import` (移行先) の要素を探し、該当する操作を付ける。
 * それぞれ、`data-migration-summary` に件数、`data-migration-action` にボタン、
 * `data-migration-done` に完了後に示す要素を持つ。
 *
 * @param root - 画面の要素を探す起点。
 * @param options - 操作の設定。
 */
export function initMigrationPage(
  root: ParentNode,
  options: MigrationPageOptions = {},
): void {
  const exportSection = root.querySelector<HTMLElement>(
    '[data-migration-export]',
  );
  if (exportSection) {
    initExport(exportSection, options);
    return;
  }

  const importSection = root.querySelector<HTMLElement>(
    '[data-migration-import]',
  );
  if (importSection) {
    initImport(importSection);
  }
}

/**
 * 移行元の操作を付ける。
 *
 * @param section - 移行元の要素。`data-target` に移行先の画面の URL を持つ。
 * @param options - 操作の設定。
 */
function initExport(section: HTMLElement, options: MigrationPageOptions): void {
  const target = section.dataset.target;
  const summary = section.querySelector<HTMLElement>(
    '[data-migration-summary]',
  );
  const action = section.querySelector<HTMLButtonElement>(
    '[data-migration-action]',
  );
  if (!target || !summary || !action) {
    return;
  }

  const payload = collectMigrationPayload();
  if (isEmptyPayload(payload)) {
    summary.textContent = 'このブラウザには、移す情報がありません。';
    return;
  }

  summary.textContent = describePayload(payload);
  action.hidden = false;
  const navigate =
    options.navigate ?? ((url: string) => window.location.assign(url));
  action.addEventListener('click', () => {
    navigate(`${target}#${encodeMigrationHash(payload)}`);
  });
}

/**
 * 移行先の操作を付ける。
 *
 * @param section - 移行先の要素。
 */
function initImport(section: HTMLElement): void {
  const hash = window.location.hash;
  if (!hasMigrationHash(hash)) {
    return;
  }
  // トークンを含みうるため、画面の共有や URL のコピーで漏れないよう、解釈の成否によらず、すぐにアドレスバーから消す。
  window.history.replaceState(
    null,
    '',
    window.location.pathname + window.location.search,
  );

  const summary = section.querySelector<HTMLElement>(
    '[data-migration-summary]',
  );
  const action = section.querySelector<HTMLButtonElement>(
    '[data-migration-action]',
  );
  const done = section.querySelector<HTMLElement>('[data-migration-done]');
  if (!summary || !action || !done) {
    return;
  }

  const payload = decodeMigrationHash(hash);
  if (!payload) {
    summary.textContent =
      '受け取った情報を読み取れませんでした。以前のアドレスの画面から、もう一度移してください。';
    return;
  }
  if (isEmptyPayload(payload)) {
    return;
  }

  summary.textContent = `次の情報を受け取りました。${describePayload(payload)}`;
  action.hidden = false;
  action.addEventListener(
    'click',
    () => {
      const result = importMigrationPayload(payload);
      const isPartial =
        result.documentCount < payload.documents.length ||
        result.documentIdCount < payload.documentIds.length;
      summary.textContent = `取り込みに成功しました。${describeCounts(result.documentCount, result.documentIdCount)}${
        isPartial
          ? '。既に保存している情報と、保存の上限 (100 件) を超える分は取り込んでいません。'
          : ''
      }`;
      action.hidden = true;
      done.hidden = false;
    },
    { once: true },
  );
}

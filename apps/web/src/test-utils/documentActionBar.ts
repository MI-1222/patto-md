/**
 * `DocumentActionBar` のテストで使う、文書の ID、トークン、見えている文言の取り出し、メニューの中を含む操作の検索。
 */

import { act } from 'react';

/** テスト用のドキュメント ID。 */
export const DOCUMENT_ID = 'doc123456789';

/** テスト用の管理トークン (作成者の権限)。 */
export const EDIT_TOKEN = `pt_edt_${'x'.repeat(43)}`;

/** テスト用の修正トークン (共同編集の権限)。 */
export const MODIFY_TOKEN = `pt_mod_${'y'.repeat(43)}`;

/**
 * ボタンの中で、見えている文言を取り出す。
 *
 * `invisible` の要素の中の文言は、場所を取るだけで見えないため除く。
 *
 * @param element - 対象のボタン。
 * @returns 見えている文言。
 */
export function getVisibleLabel(element: Element | null | undefined): string {
  return Array.from(element?.querySelectorAll('span') ?? [])
    .filter((span) => span.children.length === 0 && !span.closest('.invisible'))
    .map((span) => span.textContent ?? '')
    .join('');
}

/**
 * メニューを開閉するボタンを返す。
 *
 * @param container - 部品を描画した要素。
 * @param label - ボタンの名前 (`aria-label`)。
 * @returns 開閉のボタン。無ければ `null`。
 */
export function findMenuTrigger(
  container: Element,
  label: string,
): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(
    `button[aria-haspopup="menu"][aria-label="${label}"]`,
  );
}

/**
 * メニューが閉じていれば開く。
 *
 * @param container - 部品を描画した要素。
 * @param label - 開閉のボタンの名前。
 * @returns 開いたメニューの項目。メニューが無ければ空の配列。
 */
export async function openMenu(
  container: Element,
  label: string,
): Promise<HTMLElement[]> {
  const trigger = findMenuTrigger(container, label);
  if (!trigger) return [];
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    await act(async () => trigger.click());
  }
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      `[role="menu"][aria-label="${label}"] [role="menuitem"]`,
    ),
  );
}

/** 開いたメニューを閉じる。 */
async function closeMenus(container: Element): Promise<void> {
  for (const trigger of container.querySelectorAll<HTMLButtonElement>(
    'button[aria-haspopup="menu"][aria-expanded="true"]',
  )) {
    await act(async () => trigger.click());
  }
}

/**
 * 画面の操作の名前を、閉じたメニューの中の項目も含めて集める。メニューを開閉するボタンは含めない。
 *
 * @param container - 部品を描画した要素。
 * @returns 操作の名前の配列。
 */
export async function collectOperationLabels(
  container: Element,
): Promise<string[]> {
  const labels = Array.from(
    container.querySelectorAll(
      'button:not([aria-haspopup]):not([role="menuitem"])',
    ),
    getVisibleLabel,
  );
  for (const trigger of container.querySelectorAll(
    'button[aria-haspopup="menu"]',
  )) {
    const items = await openMenu(
      container,
      trigger.getAttribute('aria-label') ?? '',
    );
    labels.push(...items.map((item) => item.textContent ?? ''));
    await closeMenus(container);
  }
  return labels;
}

/**
 * 名前の一致する操作を返す。メニューの項目の場合は、そのメニューを開いたままにする。
 *
 * @param container - 部品を描画した要素。
 * @param label - 操作の名前。
 * @returns 操作の要素。無ければ `undefined`。
 */
export async function findOperation(
  container: Element,
  label: string,
): Promise<HTMLElement | undefined> {
  const button = Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([aria-haspopup]):not([role="menuitem"])',
    ),
  ).find((candidate) => getVisibleLabel(candidate) === label);
  if (button) return button;
  for (const trigger of container.querySelectorAll(
    'button[aria-haspopup="menu"]',
  )) {
    const items = await openMenu(
      container,
      trigger.getAttribute('aria-label') ?? '',
    );
    const item = items.find((candidate) => candidate.textContent === label);
    if (item) return item;
    await closeMenus(container);
  }
  return undefined;
}

/**
 * 名前の一致する操作を選ぶ。
 *
 * @param container - 部品を描画した要素。
 * @param label - 操作の名前。
 * @throws {Error} 操作が無い場合。
 */
export async function clickOperation(
  container: Element,
  label: string,
): Promise<void> {
  const operation = await findOperation(container, label);
  if (!operation) {
    throw new Error(`操作「${label}」が見つかりません。`);
  }
  await act(async () => operation.click());
}

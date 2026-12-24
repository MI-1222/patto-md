/**
 * 閲覧ページの本文の目次を、本文の変化に合わせて取り直すフック。
 *
 * @module
 */
import { useEffect, useState } from 'react';
import { collectOutline, type OutlineItem } from '../../lib/viewer/outline';
import { DOCUMENT_BODY_CONTAINER_ID } from '../../lib/viewer/viewerLayout';

/** 項目の内容が同じかを返す。 */
function isSameOutline(a: OutlineItem[], b: OutlineItem[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.id === b[index].id &&
        item.level === b[index].level &&
        item.text === b[index].text,
    )
  );
}

/**
 * 本文の目次を返す。
 *
 * 「変更履歴」のタブの間は本文を包む要素が隠れるため、空にする。
 *
 * @returns 目次の項目。出さない場合は空。
 */
export function useDocumentOutline(): OutlineItem[] {
  const [items, setItems] = useState<OutlineItem[]>([]);

  useEffect(() => {
    let observer: MutationObserver | undefined;
    const start = () => {
      const container = document.getElementById(DOCUMENT_BODY_CONTAINER_ID);
      if (!container) return;
      const update = () => {
        const next = container.hidden ? [] : collectOutline(container);
        setItems((current) => (isSameOutline(current, next) ? current : next));
      };
      update();
      observer = new MutationObserver(update);
      observer.observe(container, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden'],
      });
    };
    // island は、後ろにある本文の解析より先に動き出す場合がある。
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
    return () => {
      document.removeEventListener('DOMContentLoaded', start);
      observer?.disconnect();
    };
  }, []);

  return items;
}

import { useEffect, useState } from 'react';

/** 閲覧のみとする画面幅の上限 (ピクセル)。Tailwind の `md` (768px) の手前までをスマートフォンとみなす。 */
const VIEW_ONLY_MAX_WIDTH_PX = 767;

/**
 * この端末が、同時編集では閲覧のみか (スマートフォンの画面幅か) を返す。
 *
 * サーバーでの描画と最初の描画では `false` を返し、画面を載せた後の判定で切り替える。
 * 画面幅の変化にも追従する。
 *
 * @returns 閲覧のみの端末なら `true`。
 */
export function useViewOnlyDevice(): boolean {
  const [viewOnly, setViewOnly] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia(`(max-width: ${VIEW_ONLY_MAX_WIDTH_PX}px)`);
    const update = () => setViewOnly(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return viewOnly;
}

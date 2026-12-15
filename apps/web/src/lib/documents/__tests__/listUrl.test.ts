import { describe, expect, it } from 'vitest';
import {
  applyDocumentListState,
  buildLegacyMyRedirect,
  pageAfterRemoval,
  parseDocumentListUrl,
} from '../listUrl';

describe('文書一覧の URL の状態(src/lib/documents/listUrl.ts)', () => {
  describe('parseDocumentListUrl', () => {
    it('クエリが空なら、全体の 1 ページ目で絞り込みなしと解釈する。', () => {
      expect(parseDocumentListUrl('')).toEqual({
        mine: false,
        page: 1,
        tag: '',
        folder: '',
        descendants: false,
        expiry: '',
      });
    });

    it('mine=1 と mine=true を、自分の文書のみと解釈する。', () => {
      expect(parseDocumentListUrl('?mine=1').mine).toBe(true);
      expect(parseDocumentListUrl('?mine=true').mine).toBe(true);
    });

    it('mine に 1 と true 以外が入っていれば、自分の文書のみとは解釈しない。', () => {
      expect(parseDocumentListUrl('?mine=0').mine).toBe(false);
      expect(parseDocumentListUrl('?mine=yes').mine).toBe(false);
    });

    it('旧形式の tab=mine を、自分の文書のみと解釈する。', () => {
      expect(parseDocumentListUrl('?tab=mine').mine).toBe(true);
    });

    it('tab=all は、自分の文書のみとは解釈しない。', () => {
      expect(parseDocumentListUrl('?tab=all').mine).toBe(false);
    });

    it('page が正の整数なら採用し、それ以外は 1 とする。', () => {
      expect(parseDocumentListUrl('?page=3').page).toBe(3);
      expect(parseDocumentListUrl('?page=0').page).toBe(1);
      expect(parseDocumentListUrl('?page=-2').page).toBe(1);
      expect(parseDocumentListUrl('?page=abc').page).toBe(1);
    });

    it('tag を、重複と前後の空白を除いた式として返す。', () => {
      expect(
        parseDocumentListUrl(
          '?tag=%20rust%20rust%20%E8%AD%B0%E4%BA%8B%E9%8C%B2%20',
        ).tag,
      ).toBe('rust 議事録');
    });
  });

  describe('applyDocumentListState', () => {
    it('自分の文書のみのとき mine=1 を付け、旧形式の tab を消す。', () => {
      const params = applyDocumentListState(new URLSearchParams('tab=mine'), {
        mine: true,
        page: 1,
        tag: '',
        folder: '',
        descendants: false,
        expiry: '',
      });
      expect(params.toString()).toBe('mine=1');
    });

    it('自分の文書のみでないとき mine を消す。', () => {
      const params = applyDocumentListState(new URLSearchParams('mine=1'), {
        mine: false,
        page: 1,
        tag: '',
        folder: '',
        descendants: false,
        expiry: '',
      });
      expect(params.toString()).toBe('');
    });

    it('1 ページ目では、元のクエリの page を消す。', () => {
      const params = applyDocumentListState(new URLSearchParams('page=4'), {
        mine: false,
        page: 1,
        tag: '',
        folder: '',
        descendants: false,
        expiry: '',
      });
      expect(params.toString()).toBe('');
    });

    it('page が 2 以上のときだけ page を付け、tag が空なら tag を消す。', () => {
      const params = applyDocumentListState(
        new URLSearchParams('page=4&tag=rust'),
        {
          mine: false,
          page: 2,
          tag: '',
          folder: '',
          descendants: false,
          expiry: '',
        },
      );
      expect(params.toString()).toBe('page=2');
    });

    it('一覧と関係のないクエリは残し、入力の URLSearchParams を書き換えない。', () => {
      const source = new URLSearchParams('utm=x&mine=1');
      const params = applyDocumentListState(source, {
        mine: false,
        page: 1,
        tag: 'rust',
        folder: '',
        descendants: false,
        expiry: '',
      });
      expect(params.get('utm')).toBe('x');
      expect(params.get('tag')).toBe('rust');
      expect(source.toString()).toBe('utm=x&mine=1');
    });
  });

  describe('フォルダの絞り込み', () => {
    it('自分の文書のみのとき、folder と descendants を解釈する。', () => {
      expect(
        parseDocumentListUrl('?mine=1&folder=notes&descendants=1'),
      ).toMatchObject({ folder: 'notes', descendants: true });
    });

    it('自分の文書のみでなければ、folder と descendants は無視する。', () => {
      expect(parseDocumentListUrl('?folder=notes&descendants=1')).toMatchObject(
        { folder: '', descendants: false },
      );
    });

    it('folder が空なら、descendants があっても false とする。', () => {
      expect(parseDocumentListUrl('?mine=1&descendants=1').descendants).toBe(
        false,
      );
    });

    it('folder と descendants をクエリへ反映し、解除すると消す。', () => {
      const applied = applyDocumentListState(new URLSearchParams(), {
        mine: true,
        page: 1,
        tag: '',
        folder: 'notes',
        descendants: true,
        expiry: '',
      });
      expect(applied.toString()).toBe('mine=1&folder=notes&descendants=1');

      const cleared = applyDocumentListState(applied, {
        mine: true,
        page: 1,
        tag: '',
        folder: '',
        descendants: true,
        expiry: '',
      });
      expect(cleared.toString()).toBe('mine=1');
    });

    it('自分の文書のみを外すと、folder と descendants も消す。', () => {
      const params = applyDocumentListState(
        new URLSearchParams('mine=1&folder=notes&descendants=1'),
        {
          mine: false,
          page: 1,
          tag: '',
          folder: 'notes',
          descendants: true,
          expiry: '',
        },
      );
      expect(params.toString()).toBe('');
    });
  });

  describe('buildLegacyMyRedirect', () => {
    it('tab の無い /my は、mine=1 付きの文書一覧へ転送する。', () => {
      expect(buildLegacyMyRedirect('')).toBe('/documents?mine=1');
    });

    it('tab=docs の /my も、文書一覧へ転送する。', () => {
      expect(buildLegacyMyRedirect('?tab=docs')).toBe('/documents?mine=1');
    });

    it('page と tag は引き継ぎ、tab は引き継がない。', () => {
      expect(buildLegacyMyRedirect('?page=2&tag=rust&tab=docs')).toBe(
        '/documents?mine=1&page=2&tag=rust',
      );
    });

    it('tab=tokens の /my は、転送しない。', () => {
      expect(buildLegacyMyRedirect('?tab=tokens')).toBeNull();
    });
  });

  describe('有効期限の絞り込み', () => {
    it.each(['approaching', 'grace'] as const)(
      '自分の文書のみのとき、expiry=%s を解釈する。',
      (expiry) => {
        expect(parseDocumentListUrl(`?mine=1&expiry=${expiry}`).expiry).toBe(
          expiry,
        );
      },
    );

    it('自分の文書のみでなければ、expiry は無視する。', () => {
      expect(parseDocumentListUrl('?expiry=grace').expiry).toBe('');
    });

    it('未知の値は無視する。', () => {
      expect(parseDocumentListUrl('?mine=1&expiry=never').expiry).toBe('');
    });

    it('自分の文書のみのときだけ expiry を付け、空なら消す。', () => {
      const base = {
        page: 1,
        tag: '',
        folder: '',
        descendants: false,
      } as const;
      expect(
        applyDocumentListState(new URLSearchParams(), {
          ...base,
          mine: true,
          expiry: 'grace',
        }).toString(),
      ).toBe('mine=1&expiry=grace');
      expect(
        applyDocumentListState(new URLSearchParams('expiry=grace'), {
          ...base,
          mine: true,
          expiry: '',
        }).toString(),
      ).toBe('mine=1');
      expect(
        applyDocumentListState(new URLSearchParams('expiry=grace'), {
          ...base,
          mine: false,
          expiry: 'grace',
        }).toString(),
      ).toBe('');
    });
  });

  describe('pageAfterRemoval', () => {
    it('2 ページ目以降で、ページの文書をすべて削除したら、1 ページ前を返す。', () => {
      expect(pageAfterRemoval(2, 1, 1)).toBe(1);
      expect(pageAfterRemoval(3, 12, 12)).toBe(2);
    });

    it('ページに文書が残るなら、いまのページのままにする。', () => {
      expect(pageAfterRemoval(2, 12, 11)).toBe(2);
      expect(pageAfterRemoval(2, 2, 1)).toBe(2);
    });

    it('1 ページ目は、すべて削除しても 1 のままにする。', () => {
      expect(pageAfterRemoval(1, 3, 3)).toBe(1);
    });

    it('次のページがあるときは、次のページの文書が繰り上がるため、ページを変えない。', () => {
      expect(pageAfterRemoval(2, 12, 12, true)).toBe(2);
      expect(pageAfterRemoval(2, 12, 12, false)).toBe(1);
    });

    it('何も削除していないときと、ページが空のときは、ページを変えない。', () => {
      expect(pageAfterRemoval(2, 5, 0)).toBe(2);
      expect(pageAfterRemoval(2, 0, 0)).toBe(2);
    });
  });
});

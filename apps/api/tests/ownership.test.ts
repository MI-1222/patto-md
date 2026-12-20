/**
 * 文書とフォルダの所有者の判定 (`isOwnedBy`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { isOwnedBy } from '../src/lib/auth/ownership.ts';

describe('所有者の判定 (`isOwnedBy`)', () => {
  const user = { provider: 'github', providerUserId: '1001' };

  test('プロバイダと利用者 ID の両方が一致する場合は、真を返すこと。', () => {
    assert.strictEqual(
      isOwnedBy({ owner_user_id: '1001', owner_provider: 'github' }, user),
      true,
    );
  });

  test('利用者 ID だけが一致する場合は、偽を返すこと。', () => {
    assert.strictEqual(
      isOwnedBy({ owner_user_id: '1001', owner_provider: 'discord' }, user),
      false,
    );
  });

  test('プロバイダだけが一致する場合は、偽を返すこと。', () => {
    assert.strictEqual(
      isOwnedBy({ owner_user_id: '2002', owner_provider: 'github' }, user),
      false,
    );
  });

  test('所有者のいない行は、どの利用者にも一致しないこと。', () => {
    assert.strictEqual(
      isOwnedBy({ owner_user_id: null, owner_provider: null }, user),
      false,
    );
    assert.strictEqual(
      isOwnedBy({ owner_user_id: '1001', owner_provider: null }, user),
      false,
    );
    assert.strictEqual(
      isOwnedBy({ owner_user_id: null, owner_provider: 'github' }, user),
      false,
    );
  });

  test('所有者のいない行と、`null` を持つ利用者の組は、一致しないこと。', () => {
    const brokenUser = {
      provider: null,
      providerUserId: null,
    } as unknown as { provider: string; providerUserId: string };
    assert.strictEqual(
      isOwnedBy({ owner_user_id: null, owner_provider: null }, brokenUser),
      false,
    );
  });
});

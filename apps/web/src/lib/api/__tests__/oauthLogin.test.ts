import { describe, expect, it } from 'vitest';
import { buildOAuthLoginUrl } from '../oauthLogin';

describe('OAuth のログインの URL (`buildOAuthLoginUrl`)', () => {
  it('戻り先のパスを符号化して、サービスごとの URL を作る。', () => {
    expect(
      buildOAuthLoginUrl('https://api.example', 'github', '/a?b=1&c=2#d'),
    ).toBe(
      'https://api.example/api/auth/github?return_to=%2Fa%3Fb%3D1%26c%3D2%23d',
    );
    expect(buildOAuthLoginUrl('', 'discord', '')).toBe(
      '/api/auth/discord?return_to=',
    );
  });
});

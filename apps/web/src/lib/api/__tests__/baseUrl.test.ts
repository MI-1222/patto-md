import { afterEach, describe, expect, it, vi } from 'vitest';
import { getApiBaseUrl, getFetcher, resolveServerApiBaseUrl } from '../baseUrl';

/** グローバルに注入するベース URL の型。 */
type GlobalWithApiUrl = { __PATTO_API_URL__?: string };

describe('API の接続先の解決(src/lib/api/baseUrl.ts)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    delete (globalThis as GlobalWithApiUrl).__PATTO_API_URL__;
  });

  describe('getApiBaseUrl', () => {
    it('環境変数が空の場合は、ローカル開発用の既定の URL を返却。', () => {
      vi.stubEnv('PUBLIC_API_URL', '');
      expect(getApiBaseUrl()).toBe('http://localhost:8787');
    });

    it('環境変数が空白のみの場合は、既定の URL を返却。', () => {
      vi.stubEnv('PUBLIC_API_URL', '   ');
      expect(getApiBaseUrl()).toBe('http://localhost:8787');
    });

    it('環境変数が未設定の場合は、既定の URL を返却。', () => {
      vi.stubEnv('PUBLIC_API_URL', undefined);
      expect(getApiBaseUrl()).toBe('http://localhost:8787');
    });

    it('環境変数の前後の空白と末尾のスラッシュを取り除いて返却。', () => {
      vi.stubEnv('PUBLIC_API_URL', '  https://api.example.com//  ');
      expect(getApiBaseUrl()).toBe('https://api.example.com');
    });

    it('グローバルに注入された URL を、環境変数より優先して返却。', () => {
      vi.stubEnv('PUBLIC_API_URL', 'https://env.example.com');
      (globalThis as GlobalWithApiUrl).__PATTO_API_URL__ =
        'https://injected.example.com/';
      expect(getApiBaseUrl()).toBe('https://injected.example.com');
    });
  });

  describe('getApiBaseUrl (グローバルの注入値)', () => {
    it('注入値が空文字の場合は、環境変数を返却。', () => {
      vi.stubEnv('PUBLIC_API_URL', 'https://env.example.com');
      (globalThis as GlobalWithApiUrl).__PATTO_API_URL__ = '';
      expect(getApiBaseUrl()).toBe('https://env.example.com');
    });

    it('注入値の空白は取り除かず、末尾のスラッシュだけを取り除いて返却。', () => {
      (globalThis as GlobalWithApiUrl).__PATTO_API_URL__ =
        ' https://injected.example.com/ ';
      expect(getApiBaseUrl()).toBe(' https://injected.example.com/ ');
    });
  });

  describe('resolveServerApiBaseUrl', () => {
    it('開発モードでは、locals の値を見ずに環境変数を返却。', () => {
      vi.stubEnv('DEV', true);
      vi.stubEnv('PUBLIC_API_URL', 'https://dev.example.com/');
      const locals = {
        runtime: { env: { PUBLIC_API_URL: 'https://runtime.example.com' } },
      };
      expect(resolveServerApiBaseUrl(locals)).toBe('https://dev.example.com');
    });

    it('開発モードで環境変数が空の場合は、既定の URL を返却。', () => {
      vi.stubEnv('DEV', true);
      vi.stubEnv('PUBLIC_API_URL', '');
      expect(resolveServerApiBaseUrl()).toBe('http://localhost:8787');
    });

    it('本番では、ランタイムの環境変数を優先して返却。', () => {
      vi.stubEnv('DEV', false);
      vi.stubEnv('PUBLIC_API_URL', 'https://build.example.com');
      const locals = {
        runtime: { env: { PUBLIC_API_URL: ' https://runtime.example.com/ ' } },
      };
      expect(resolveServerApiBaseUrl(locals)).toBe(
        'https://runtime.example.com',
      );
    });

    it('本番でランタイムの値が無い場合は、ビルド時の環境変数を返却。', () => {
      vi.stubEnv('DEV', false);
      vi.stubEnv('PUBLIC_API_URL', 'https://build.example.com/');
      expect(resolveServerApiBaseUrl({})).toBe('https://build.example.com');
    });

    it('本番でランタイムの値が空文字の場合は、ビルド時の環境変数を返却。', () => {
      vi.stubEnv('DEV', false);
      vi.stubEnv('PUBLIC_API_URL', 'https://build.example.com');
      const locals = { runtime: { env: { PUBLIC_API_URL: '' } } };
      expect(resolveServerApiBaseUrl(locals)).toBe('https://build.example.com');
    });

    it('本番でランタイムの値が空白のみの場合は、ビルド時の値へ落とさず既定の URL を返却。', () => {
      vi.stubEnv('DEV', false);
      vi.stubEnv('PUBLIC_API_URL', 'https://build.example.com');
      const locals = { runtime: { env: { PUBLIC_API_URL: '   ' } } };
      expect(resolveServerApiBaseUrl(locals)).toBe('http://localhost:8787');
    });

    it('本番でどちらの値も無い場合は、既定の URL を返却。', () => {
      vi.stubEnv('DEV', false);
      vi.stubEnv('PUBLIC_API_URL', '');
      expect(resolveServerApiBaseUrl({})).toBe('http://localhost:8787');
    });
  });

  describe('getFetcher', () => {
    it('Service Binding がある場合は、その fetch を束縛して返却。', async () => {
      const bindingFetch = vi.fn(async function (this: unknown) {
        return new Response(String(this === binding));
      });
      const binding = { fetch: bindingFetch };
      const fetcher = getFetcher({ runtime: { env: { API: binding } } });

      const response = await fetcher('https://example.com/');
      expect(bindingFetch).toHaveBeenCalledTimes(1);
      expect(await response.text()).toBe('true');
    });

    it('Service Binding が無い場合は、グローバルの fetch を返却。', () => {
      expect(getFetcher()).toBe(fetch);
      expect(getFetcher({ runtime: { env: {} } })).toBe(fetch);
    });

    it('Service Binding の fetch が関数でない場合は、グローバルの fetch を返却。', () => {
      const locals = { runtime: { env: { API: { fetch: 'invalid' } } } };
      expect(getFetcher(locals)).toBe(fetch);
    });
  });
});

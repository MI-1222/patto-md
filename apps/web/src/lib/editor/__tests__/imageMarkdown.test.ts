import { describe, it, expect } from 'vitest';
import { buildImageMarkdown } from '../imageMarkdown';

describe('buildImageMarkdown 挿入する画像の記法', () => {
  it('代替テキストの、記法として解釈される文字をエスケープする。', () => {
    expect(buildImageMarkdown('$x$.png')).toBe('![\\$x\\$.png]($x$.png)');
    expect(buildImageMarkdown('~a~_b*.png')).toBe(
      '![\\~a\\~\\_b\\*.png](~a~_b*.png)',
    );
  });

  it('新しい画像は、照合でデコードや切り離しを受ける文字をパーセントエンコードし、スキームに見える名前には ./ を付ける。', () => {
    expect(buildImageMarkdown('a#b?.png')).toBe('![a#b?.png](a%23b%3F.png)');
    expect(buildImageMarkdown('100%.png')).toBe('![100%.png](100%25.png)');
    expect(buildImageMarkdown('a:b.png')).toBe('![a:b.png](./a:b.png)');
  });

  it('既存の添付は、記号を含む名前でも配信パスを参照する。', () => {
    expect(buildImageMarkdown('my_photo (1).png', 'doc/key a.png')).toBe(
      '![my\\_photo (1).png](</api/assets/doc/key a.png>)',
    );
  });
});

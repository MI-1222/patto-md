import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../../markdown';
import * as elementIds from '../elementIds';

/** 描画した HTML から `id` 属性の値をすべて取り出す。 */
function extractIds(html: string): string[] {
  return Array.from(html.matchAll(/\sid="([^"]*)"/g), (match) => match[1]);
}

/** 接頭辞を除いた、アプリの要素の ID の一覧。 */
const appElementIds = Object.entries(elementIds)
  .filter(([name]) => name !== 'APP_ELEMENT_ID_PREFIX')
  .map(([, value]) => value);

describe('アプリの要素の ID', () => {
  it('すべての ID が大文字を含む接頭辞で始まる。', () => {
    expect(appElementIds.length).toBeGreaterThan(0);
    expect(elementIds.APP_ELEMENT_ID_PREFIX).toMatch(/[A-Z]/);
    for (const id of appElementIds) {
      expect(id.startsWith(elementIds.APP_ELEMENT_ID_PREFIX)).toBe(true);
    }
  });

  it('同じ文字列や接頭辞を除いた文字列の見出しを書いても、見出しの ID と重ならない。', async () => {
    for (const id of appElementIds) {
      const unprefixed = id.slice(elementIds.APP_ELEMENT_ID_PREFIX.length);
      const { html } = await renderMarkdown(`# ${id}\n\n## ${unprefixed}`);
      expect(extractIds(html)).not.toContain(id);
    }
  });

  it('見出し、コード行、表、脚注を含む本文の ID のどれとも重ならない。', async () => {
    const markdown = [
      ...appElementIds.map((id) => `# ${id}`),
      'text[^PattoMd]',
      '```ts\nconst value = 1;\n```',
      '| a |\n| - |\n| b |',
      '[^PattoMd]: note',
    ].join('\n\n');
    const { html } = await renderMarkdown(markdown);
    const ids = extractIds(html);

    expect(ids).toContain('user-content-fn-pattomd');
    expect(ids.some((id) => /^L\d+$/.test(id))).toBe(true);
    for (const id of appElementIds) {
      expect(ids).not.toContain(id);
    }
  });

  it('見出しの ID は大文字を含まない。', async () => {
    const { html } = await renderMarkdown(
      ['# PattoMd-Line', '## Mixed CASE Title', '### L12', '#### ÄÖÜ'].join(
        '\n\n',
      ),
    );
    const headingIds = Array.from(
      html.matchAll(/<h[1-6][^>]*\sid="([^"]*)"/g),
      (match) => match[1],
    );

    expect(headingIds).toHaveLength(4);
    for (const id of headingIds) {
      expect(id).toBe(id.toLowerCase());
    }
  });
});

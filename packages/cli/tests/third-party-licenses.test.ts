import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectPackageRoots,
  formatThirdPartyLicenses,
  readThirdPartyPackage,
  resolvePackageRoot,
} from '../scripts/third-party-licenses.ts';

/** バンドルした第三者のパッケージのライセンスの収集の単体テスト。 */
describe('バンドルした依存のライセンスの収集 (scripts/third-party-licenses.ts)', () => {
  it('pnpm の node_modules の入力から、最後の node_modules の直後をパッケージのルートとして求めること。', () => {
    expect(
      resolvePackageRoot(
        '../../node_modules/.pnpm/zod@4.6.7/node_modules/zod/v4/classic/schemas.js',
      ),
    ).toBe('../../node_modules/.pnpm/zod@4.6.7/node_modules/zod');
  });

  it('スコープ付きのパッケージは、スコープと名前の 2 区切りをルートに含めること。', () => {
    expect(
      resolvePackageRoot(
        'node_modules/.pnpm/@scope+pkg@1.0.0/node_modules/@scope/pkg/index.js',
      ),
    ).toBe('node_modules/.pnpm/@scope+pkg@1.0.0/node_modules/@scope/pkg');
  });

  it('node_modules の外の自前のソースは対象外とすること。', () => {
    expect(resolvePackageRoot('src/index.ts')).toBeNull();
    expect(resolvePackageRoot('../shared/src/utils/pat.ts')).toBeNull();
    expect(resolvePackageRoot('package.json')).toBeNull();
  });

  it('パッケージ名の無い不完全なパスは対象外とすること。', () => {
    expect(resolvePackageRoot('node_modules/')).toBeNull();
    expect(resolvePackageRoot('node_modules/@scope')).toBeNull();
  });

  it('同じパッケージの複数の入力を 1 つにまとめ、昇順に並べること。', () => {
    expect(
      collectPackageRoots([
        'node_modules/zod/a.js',
        'src/index.ts',
        'node_modules/cac/dist/index.mjs',
        'node_modules/zod/b.js',
      ]),
    ).toEqual(['node_modules/cac', 'node_modules/zod']);
  });

  it('ライセンスの本文を名前の順に並べ、本文の無いパッケージには識別子だけを記すこと。', () => {
    const text = formatThirdPartyLicenses([
      {
        name: 'zod',
        version: '4.6.7',
        license: 'MIT',
        licenseFiles: [
          { fileName: 'LICENSE', text: 'MIT License\n\nCopyright (c) Zod\n\n' },
        ],
      },
      { name: 'cac', version: '6.7.14', license: null, licenseFiles: [] },
    ]);

    expect(text.indexOf('## cac@6.7.14')).toBeLessThan(
      text.indexOf('## zod@4.6.7'),
    );
    expect(text).toContain('License: UNKNOWN');
    expect(text).toContain(
      'ライセンスのファイルは、パッケージに含まれていません。',
    );
    expect(text).toContain('```text\nMIT License\n\nCopyright (c) Zod\n```');
  });

  it('ライセンスのファイルが複数ある場合は、ファイル名を添えてすべての本文を載せること。', () => {
    const text = formatThirdPartyLicenses([
      {
        name: 'dual',
        version: '1.0.0',
        license: '(MIT OR Apache-2.0)',
        licenseFiles: [
          { fileName: 'LICENSE-APACHE', text: 'Apache License' },
          { fileName: 'LICENSE-MIT', text: 'MIT License' },
        ],
      },
    ]);

    expect(text).toContain('LICENSE-APACHE:\n\n```text\nApache License\n```');
    expect(text).toContain('LICENSE-MIT:\n\n```text\nMIT License\n```');
  });

  it('本文にバッククォートの連続を含む場合は、それより長いフェンスで囲むこと。', () => {
    const text = formatThirdPartyLicenses([
      {
        name: 'fenced',
        version: '1.0.0',
        license: 'MIT',
        licenseFiles: [{ fileName: 'LICENSE', text: 'a ``` b ```` c' }],
      },
    ]);

    expect(text).toContain('`````text\na ``` b ```` c\n`````');
  });

  describe('readThirdPartyPackage', () => {
    let tempDir: string | null = null;

    afterEach(async () => {
      if (tempDir) {
        await fs.rm(tempDir, { recursive: true, force: true });
        tempDir = null;
      }
    });

    it('package.json の情報と、ライセンスとみなす名前のファイルをすべて読むこと。', async () => {
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'patto-licenses-'));
      await fs.writeFile(
        path.join(tempDir, 'package.json'),
        JSON.stringify({ name: 'dual', version: '1.0.0', license: 'MIT' }),
      );
      await fs.writeFile(path.join(tempDir, 'LICENSE-MIT'), 'MIT License');
      await fs.writeFile(path.join(tempDir, 'licence.txt'), 'Licence');
      await fs.writeFile(path.join(tempDir, 'COPYING'), 'Copying');
      await fs.writeFile(path.join(tempDir, 'README.md'), 'readme');
      await fs.writeFile(path.join(tempDir, 'licenses.json'), '{}');
      await fs.mkdir(path.join(tempDir, 'LICENSE.d'));

      const pkg = await readThirdPartyPackage(tempDir);

      expect(pkg.name).toBe('dual');
      expect(pkg.version).toBe('1.0.0');
      expect(pkg.license).toBe('MIT');
      expect(pkg.licenseFiles).toEqual([
        { fileName: 'COPYING', text: 'Copying' },
        { fileName: 'licence.txt', text: 'Licence' },
        { fileName: 'LICENSE-MIT', text: 'MIT License' },
      ]);
    });
  });
});

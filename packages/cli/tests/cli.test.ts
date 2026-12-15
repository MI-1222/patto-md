import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLI_VERSION, createCli, run } from '../src/index.ts';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/** CLI 基本機能および引数解析の単体テスト。 */
describe('patto-md CLI 引数解析 (src/index.ts)', () => {
  it('正しいバージョン情報が設定されていること。', () => {
    const cli = createCli();
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(currentDir, '..', 'package.json'), 'utf8'),
    ) as { version: string };
    expect(cli.globalCommand.versionNumber).toBe(packageJson.version);
    expect(CLI_VERSION).toBe(packageJson.version);
    expect(cli.name).toBe('patto-md');
  });

  it('引数なしでパースした際に引数リストが空であること。', () => {
    const cli = createCli();
    const parsed = cli.parse(['node', 'patto-md'], { run: false });
    expect(parsed.args).toEqual([]);
  });

  it('ファイル引数が渡された際に引数を正しく認識すること。', () => {
    const cli = createCli();
    const parsed = cli.parse(['node', 'patto-md', 'README.md'], { run: false });
    expect(parsed.args).toEqual(['README.md']);
  });

  it('publish サブコマンドの各オプションが正しくパースされること。', () => {
    const cli = createCli();
    const parsed = cli.parse(
      [
        'node',
        'patto-md',
        'publish',
        'doc.md',
        '--title',
        'カスタムタイトル',
        '--expiration',
        '30days',
        '--visibility',
        'public',
        '--passcode',
        'pass1234',
        '--token',
        'pmd_pat_0123456789012345678901234567890123456789012',
        '--api-url',
        'http://localhost:9999',
        '--no-copy',
        '--allow-missing',
        '--root',
        '../repo',
      ],
      { run: false },
    );

    expect(parsed.args).toEqual(['doc.md']);
    expect(parsed.options.title).toBe('カスタムタイトル');
    expect(parsed.options.expiration).toBe('30days');
    expect(parsed.options.visibility).toBe('public');
    expect(parsed.options.passcode).toBe('pass1234');
    expect(parsed.options.token).toBe(
      'pmd_pat_0123456789012345678901234567890123456789012',
    );
    expect(parsed.options.apiUrl).toBe('http://localhost:9999');
    expect(parsed.options.copy).toBe(false);
    expect(parsed.options.allowMissing).toBe(true);
    expect(parsed.options.root).toBe('../repo');
  });

  it('publish を省略した形式でも --root がパースされること。', () => {
    const cli = createCli();
    const parsed = cli.parse(['node', 'patto-md', 'doc.md', '--root', '.'], {
      run: false,
    });

    expect(parsed.options.root).toBe('.');
  });

  it('--folder と --tag が、publish と省略形の両方で正しくパースされること。', () => {
    const cli = createCli();
    const named = cli.parse(
      [
        'node',
        'patto-md',
        'publish',
        'doc.md',
        '--folder',
        'team-notes',
        '--tag',
        '設計',
        '--tag',
        '運用,メモ',
      ],
      { run: false },
    );
    expect(named.options.folder).toBe('team-notes');
    expect(named.options.tag).toEqual(['設計', '運用,メモ']);

    const shorthand = cli.parse(
      ['node', 'patto-md', 'doc.md', '-f', 'team-notes', '--tag', '設計'],
      { run: false },
    );
    expect(shorthand.options.folder).toBe('team-notes');
    expect(shorthand.options.tag).toBe('設計');
  });

  it('login サブコマンドのオプションが正しくパースされること。', () => {
    const cli = createCli();
    const parsed = cli.parse(
      [
        'node',
        'patto-md',
        'login',
        '--token',
        'pmd_pat_0123456789012345678901234567890123456789012',
      ],
      { run: false },
    );

    expect(parsed.options.token).toBe(
      'pmd_pat_0123456789012345678901234567890123456789012',
    );
  });

  it('--help がエラーなく完了すること。', async () => {
    await expect(run(['node', 'patto-md', '--help'])).resolves.not.toThrow();
  });

  it('package.json の bin 定義は patto-md だけで、実体ファイルが存在すること。', () => {
    const pkgPath = path.resolve(currentDir, '../package.json');
    const pkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

    // 汎用の名前 `cli` は、グローバルにインストールすると他のコマンドと衝突するため定義しない。
    expect(pkgJson.bin).toEqual({ 'patto-md': './bin/patto-md.js' });

    const binFilePath = path.resolve(currentDir, '..', pkgJson.bin['patto-md']);
    expect(fs.existsSync(binFilePath)).toBe(true);
  });

  it('package.json が、依存をバンドルした成果物として配る設定になっていること。', () => {
    const pkgPath = path.resolve(currentDir, '../package.json');
    const pkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

    // npm へは公開しないため、誤った `npm publish` を拒否させる。
    expect(pkgJson.private).toBe(true);
    // すべての依存を `dist` へバンドルするため、インストール時に取得する依存を持たない。
    // `workspace:*` が残ると、tgz からのインストールに失敗する。
    expect(pkgJson.dependencies).toBeUndefined();
    expect(pkgJson.peerDependencies).toBeUndefined();
    expect(pkgJson.optionalDependencies).toBeUndefined();
    expect(pkgJson.license).toBe('MIT');
    expect(pkgJson.engines).toEqual({ node: '>=20' });
    expect(pkgJson.files).toEqual(['dist', 'bin']);
  });
});

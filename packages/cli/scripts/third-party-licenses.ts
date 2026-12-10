import fs from 'node:fs/promises';
import path from 'node:path';
import type { Options } from 'tsup';

/** tsup の `esbuildPlugins` が受け取る esbuild のプラグインの型。 */
type EsbuildPlugin = NonNullable<Options['esbuildPlugins']>[number];

/** `dist` に書き出す、バンドルした第三者のパッケージのライセンスの一覧のファイル名。 */
export const THIRD_PARTY_LICENSES_FILE_NAME = 'THIRD_PARTY_LICENSES.md';

/** ライセンスのファイルとみなす名前 (`LICENSE`、`LICENSE.md`、`LICENCE-MIT`、`COPYING` など)。 */
const LICENSE_FILE_PATTERN = /^(?:licen[cs]e|copying)(?:[.-].*)?$/i;

/** バンドルした第三者のパッケージ 1 つ分のライセンスの情報。 */
export interface ThirdPartyPackage {
  /** `package.json` の `name`。 */
  name: string;
  /** `package.json` の `version`。 */
  version: string;
  /** `package.json` の `license` (SPDX の識別子)。無い場合は `null`。 */
  license: string | null;
  /** ライセンスのファイル (名前の昇順)。二重ライセンスなどで複数ある場合はすべてを持つ。無い場合は空。 */
  licenseFiles: LicenseFile[];
}

/** パッケージに含まれるライセンスのファイル 1 つ分。 */
export interface LicenseFile {
  /** パッケージのルートからのファイル名 (`LICENSE`、`LICENSE-MIT` など)。 */
  fileName: string;
  /** ファイルの本文。 */
  text: string;
}

/**
 * esbuild の metafile の入力のパスから、そのファイルを含むパッケージのルートのパスを求める。
 *
 * 最後の `node_modules` の直後の 1 区切り (スコープ付きは 2 区切り) までをパッケージのルートとみなす。
 * pnpm の `node_modules/.pnpm/zod@4.6.7/node_modules/zod/...` も、最後の `node_modules` で判定する。
 *
 * @param inputPath metafile の `inputs` のキー (区切りは `/`)。
 * @returns パッケージのルートのパス。`node_modules` の外のファイル (自前のソース) は `null`。
 */
export function resolvePackageRoot(inputPath: string): string | null {
  const segments = inputPath.split('/');
  const markerIndex = segments.lastIndexOf('node_modules');
  if (markerIndex === -1) {
    return null;
  }
  const nameStart = markerIndex + 1;
  const nameLength = segments[nameStart]?.startsWith('@') ? 2 : 1;
  const rootSegments = segments.slice(0, nameStart + nameLength);
  if (
    rootSegments.length < nameStart + nameLength ||
    rootSegments.at(-1) === ''
  ) {
    return null;
  }
  return rootSegments.join('/');
}

/**
 * 入力のパスの一覧から、重複を除いたパッケージのルートのパスを求める。
 *
 * @param inputPaths metafile の `inputs` のキーの一覧。
 * @returns パッケージのルートのパス (昇順)。
 */
export function collectPackageRoots(inputPaths: Iterable<string>): string[] {
  const roots = new Set<string>();
  for (const inputPath of inputPaths) {
    const root = resolvePackageRoot(inputPath);
    if (root) {
      roots.add(root);
    }
  }
  return [...roots].sort();
}

/**
 * パッケージのルートから、名前、版、ライセンスの識別子と、ライセンスのファイルをすべて読む。
 *
 * @param packageRoot パッケージのルートの絶対パス。
 * @returns パッケージのライセンスの情報。
 */
export async function readThirdPartyPackage(
  packageRoot: string,
): Promise<ThirdPartyPackage> {
  const manifest = JSON.parse(
    await fs.readFile(path.join(packageRoot, 'package.json'), 'utf8'),
  ) as { name?: string; version?: string; license?: unknown };
  const entries = await fs.readdir(packageRoot, { withFileTypes: true });
  const licenseFileNames = entries
    .filter((entry) => entry.isFile() && LICENSE_FILE_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  const licenseFiles = await Promise.all(
    licenseFileNames.map(async (fileName) => ({
      fileName,
      text: await fs.readFile(path.join(packageRoot, fileName), 'utf8'),
    })),
  );
  return {
    name: manifest.name ?? path.basename(packageRoot),
    version: manifest.version ?? '',
    license: typeof manifest.license === 'string' ? manifest.license : null,
    licenseFiles,
  };
}

/**
 * ライセンスの本文を、本文に含まれる最長のバッククォートの連続より長いフェンスで囲む。
 *
 * @param text ライセンスの本文。
 * @returns Markdown のコードブロック。
 */
function fenceLicenseText(text: string): string {
  const longestRun = Math.max(
    0,
    ...(text.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return [`${fence}text`, text.replace(/\s+$/, ''), fence].join('\n');
}

/**
 * パッケージのライセンスの一覧を Markdown の文書にする。
 *
 * 同じ名前の複数の版は、それぞれ別の節にする。ライセンスのファイルが複数あるパッケージは、
 * ファイルごとに本文を載せる。
 * ライセンスのファイルが無いパッケージは、`package.json` の `license` だけを記す。
 *
 * @param packages バンドルしたパッケージの一覧。
 * @returns `THIRD_PARTY_LICENSES.md` の本文。
 */
export function formatThirdPartyLicenses(
  packages: readonly ThirdPartyPackage[],
): string {
  const sorted = [...packages].sort(
    (a, b) =>
      a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
  const sections = sorted.map((pkg) => {
    const heading = `## ${pkg.name}@${pkg.version}`;
    const licenseLine = `License: ${pkg.license ?? 'UNKNOWN'}`;
    const body =
      pkg.licenseFiles.length === 0
        ? 'ライセンスのファイルは、パッケージに含まれていません。'
        : pkg.licenseFiles
            .map((file) =>
              pkg.licenseFiles.length === 1
                ? fenceLicenseText(file.text)
                : `${file.fileName}:\n\n${fenceLicenseText(file.text)}`,
            )
            .join('\n\n');
    return [heading, '', licenseLine, '', body].join('\n');
  });
  return [
    '# Third-party licenses',
    '',
    '`dist/index.js` は、次のパッケージをバンドルしています。',
    '',
    ...sections.flatMap((section) => [section, '']),
  ].join('\n');
}

/**
 * バンドルした第三者のパッケージのライセンスを、出力先へ書き出す esbuild のプラグインを作る。
 * 書き出すファイルは `THIRD_PARTY_LICENSES.md` である。
 *
 * 依存をバンドルした成果物を配る場合に、各パッケージの著作権表示と許諾の文を同梱するために使う。
 * esbuild の `metafile` を有効にしておく必要がある。
 *
 * @returns esbuild のプラグイン。
 */
export function thirdPartyLicensesPlugin(): EsbuildPlugin {
  return {
    name: 'third-party-licenses',
    setup(build) {
      build.onEnd(async (result) => {
        if (result.errors.length > 0) {
          return;
        }
        if (!result.metafile) {
          throw new Error('esbuild の metafile が有効になっていません。');
        }
        const workingDir = build.initialOptions.absWorkingDir ?? process.cwd();
        const outdir = build.initialOptions.outdir;
        if (!outdir) {
          throw new Error('esbuild の outdir が設定されていません。');
        }
        const roots = collectPackageRoots(Object.keys(result.metafile.inputs));
        const packages = await Promise.all(
          roots.map((root) =>
            readThirdPartyPackage(path.resolve(workingDir, root)),
          ),
        );
        const outputPath = path.resolve(
          workingDir,
          outdir,
          THIRD_PARTY_LICENSES_FILE_NAME,
        );
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, formatThirdPartyLicenses(packages));
      });
    },
  };
}

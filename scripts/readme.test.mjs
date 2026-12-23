/**
 * `apps/` と `packages/` の README が、ディレクトリの実態と一致することの検査。
 *
 * 次を確かめる。
 *
 * - 対象のディレクトリに README.md があること
 * - 「ファイル」の表が、直下のソースをすべて載せ、無いファイルを載せていないこと
 * - 下の対象ディレクトリの README へのリンクがあること
 * - 相対リンクが、実在する Markdown のファイルを指すこと
 * - README を置くと公開されるディレクトリに、README が無いこと
 *
 * 関係図と説明文の内容は検査しない。
 *
 * @module
 */

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 走査しないディレクトリの名前。テストと、生成物や依存の置き場所。 */
const SKIPPED_NAMES = new Set([
  '__tests__',
  'node_modules',
  'dist',
  'coverage',
  '.astro',
  '.wrangler',
]);

/** 中の Markdown がそのまま公開されるため、README を置かないディレクトリ。 */
const PUBLISHED_DIRECTORIES = ['apps/web/public', 'apps/web/src/pages'];

/**
 * 表に載せるソースかを判定する。テストと型定義ファイルは含めない。
 *
 * @param {string} name - ファイル名。
 * @returns {boolean} 表に載せるソースなら `true`。
 */
function isSource(name) {
  return /\.(tsx?|astro)$/.test(name) && !/\.(d|test|spec)\.tsx?$/.test(name);
}

/**
 * README の対象のディレクトリを集める。
 *
 * 直下にソースがあるもの、パッケージのルート、`src/` の中で下に対象を持つものが対象である。
 *
 * @param {string} directory - リポジトリのルートからの相対パス。
 * @param {Map<string, string[]>} targets - 対象のディレクトリと、直下のソースの対応。
 * @returns {boolean} このディレクトリか下に対象があれば `true`。
 */
function collectTargets(directory, targets) {
  if (PUBLISHED_DIRECTORIES.includes(directory)) {
    return false;
  }
  const entries = readdirSync(path.join(ROOT, directory), {
    withFileTypes: true,
  });
  let hasTargetBelow = false;
  for (const entry of entries) {
    if (entry.isDirectory() && !SKIPPED_NAMES.has(entry.name)) {
      const child = `${directory}/${entry.name}`;
      hasTargetBelow = collectTargets(child, targets) || hasTargetBelow;
    }
  }

  // `tests/` の直下はテストだけを置くため、補助のディレクトリと違って対象にしない。
  const sources = /\/tests$/.test(directory)
    ? []
    : entries
        .filter((entry) => entry.isFile() && isSource(entry.name))
        .map((entry) => entry.name);
  const isPackageRoot = entries.some((entry) => entry.name === 'package.json');
  const isIndex = hasTargetBelow && directory.includes('/src/');
  if (sources.length > 0 || isPackageRoot || isIndex) {
    targets.set(directory, sources);
    return true;
  }
  return hasTargetBelow;
}

/**
 * README の本文から、コードブロックを除く。
 *
 * @param {string} markdown - README の本文。
 * @returns {string} コードブロックを除いた本文。
 */
function stripCodeBlocks(markdown) {
  return markdown.replace(/^```[\s\S]*?^```/gm, '');
}

/**
 * 相対リンクの指す先を取り出す。外部の URL とページ内のリンクは含めない。
 *
 * @param {string} markdown - README の本文。
 * @returns {string[]} リンク先の相対パス。
 */
function relativeLinks(markdown) {
  const text = stripCodeBlocks(markdown).replace(/`[^`\n]*`/g, '``');
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((match) => match[1])
    .filter((link) => !/^([a-z]+:|#)/i.test(link))
    .map((link) => link.split('#')[0]);
}

/**
 * 「ファイル」の節の表から、1 列目のファイル名を取り出す。
 *
 * @param {string} markdown - README の本文。
 * @returns {string[]} 表に載っているファイル名。
 */
function listedFiles(markdown) {
  const section = stripCodeBlocks(markdown)
    .split(/^## /m)
    .find((part) => part.startsWith('ファイル\n'));
  if (!section) {
    return [];
  }
  return [...section.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map(
    (match) => match[1],
  );
}

const targets = new Map();
for (const top of ['apps', 'packages']) {
  collectTargets(top, targets);
}

/**
 * 対象のディレクトリの README を読む。
 *
 * @param {string} directory - リポジトリのルートからの相対パス。
 * @returns {string | null} README の本文。無ければ `null`。
 */
function readReadme(directory) {
  const file = path.join(ROOT, directory, 'README.md');
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

test('対象のディレクトリに README があることの確認。', () => {
  const missing = [...targets.keys()].filter(
    (directory) => readReadme(directory) === null,
  );
  assert.deepEqual(missing, [], 'README.md の無いディレクトリがあります。');
});

test('ファイルの表と直下のファイルが一致することの確認。', () => {
  const problems = [];
  for (const [directory, sources] of targets) {
    const readme = readReadme(directory);
    if (readme === null) {
      continue;
    }
    const listed = listedFiles(readme);
    for (const name of sources) {
      if (!listed.includes(name)) {
        problems.push(`${directory}: 表に無いファイル ${name}`);
      }
    }
    for (const name of listed) {
      if (!existsSync(path.join(ROOT, directory, name))) {
        problems.push(`${directory}: 実在しないファイル ${name}`);
      }
    }
  }
  assert.deepEqual(problems, [], 'ファイルの表が実態と異なります。');
});

test('下のディレクトリの README へのリンクがあることの確認。', () => {
  const problems = [];
  for (const directory of targets.keys()) {
    let parent = path.posix.dirname(directory);
    while (parent !== '.' && !targets.has(parent)) {
      parent = path.posix.dirname(parent);
    }
    const readme = targets.has(parent) ? readReadme(parent) : null;
    if (readme === null) {
      continue;
    }
    const expected = `${path.posix.relative(parent, directory)}/README.md`;
    const linked = relativeLinks(readme).some(
      (link) => path.posix.normalize(link) === expected,
    );
    if (!linked) {
      problems.push(`${parent}: リンクの無いディレクトリ ${expected}`);
    }
  }
  assert.deepEqual(
    problems,
    [],
    '下のディレクトリへのリンクが不足しています。',
  );
});

test('相対リンクが実在する Markdown を指すことの確認。', () => {
  const problems = [];
  for (const directory of targets.keys()) {
    const readme = readReadme(directory);
    if (readme === null) {
      continue;
    }
    for (const link of relativeLinks(readme)) {
      // ソースへのリンクは、TypeDoc の出力にファイルが複製されることがある。
      const target = path.join(ROOT, directory, link);
      if (!link.endsWith('.md') || !existsSync(target)) {
        problems.push(`${directory}: ${link}`);
      }
    }
  }
  assert.deepEqual(problems, [], '使えない相対リンクがあります。');
});

test('公開されるディレクトリに README が無いことの確認。', () => {
  const found = PUBLISHED_DIRECTORIES.flatMap((directory) =>
    readdirSync(path.join(ROOT, directory), { recursive: true })
      .filter((name) => /(^|\/)README\.md$/i.test(name))
      .map((name) => `${directory}/${name}`),
  );
  assert.deepEqual(
    found,
    [],
    '公開されるディレクトリに README.md があります。',
  );
});

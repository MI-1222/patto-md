import React, { memo, useMemo } from 'react';
import type { Definition, Image, Root, RootContent } from 'mdast';
import { WarningSvg } from '../../svg/FileIcons';
import { MermaidBlock } from '../../mermaid';
import {
  collectDefinitions,
  isExternalUrl,
  isHostedAssetUrl,
  type ReconciliationResult,
} from '../../../lib/markdown';

/** ローカルプレビューコンポーネントのプロパティ定義。 */
interface MarkdownPreviewProps {
  /** ドキュメントのタイトル。 */
  title: string | null;
  /** 原本のAST (`reconciliation` を求めた解析結果と同じ構文木)。 */
  ast: Root | null;
  /** 照合の結果。画像のノードから、解決済みか未解決かを引くのに使う。 */
  reconciliation: ReconciliationResult | null;
  /** 解決済みプレビューURLマップ(キー: `reconciliation.resolved` のキー)。 */
  previewUrlMap: Map<string, string>;
}

/** 画像のノード (参照形式では参照の定義) ごとの、プレビューでの表示先。 */
interface PreviewImageSource {
  /** 照合に使ったパス。 */
  cleanPath: string;
  /** プレビュー用 URL。未解決の場合は無い。 */
  url?: string;
}

/** 再帰描画で引き回す、画像の表示に必要な情報。 */
interface RenderContext {
  /** 画像のノードまたは参照の定義のノードから、表示先を引く表。 */
  imageSources: Map<Image | Definition, PreviewImageSource>;
  /** 参照の定義 (キー: 正規化したラベル)。同じラベルが複数ある場合は先の定義。 */
  definitions: Map<string, Definition>;
}

/**
 * 照合の結果から、画像のノードごとの表示先の表を作る。
 *
 * 照合の各参照は、画像のノード (参照形式では参照の定義のノード) を持つ。
 * そのノードを鍵にするため、プレビューの側で URL から照合のキーを作り直さない。
 *
 * @param reconciliation - 照合の結果。
 * @param previewUrlMap - 解決済みの画像のプレビュー用 URL (キー: `reconciliation.resolved` のキー)。
 * @returns ノードから表示先を引く表。
 */
function buildImageSources(
  reconciliation: ReconciliationResult | null,
  previewUrlMap: Map<string, string>,
): Map<Image | Definition, PreviewImageSource> {
  const sources = new Map<Image | Definition, PreviewImageSource>();
  if (!reconciliation) {
    return sources;
  }

  for (const [key, asset] of reconciliation.resolved) {
    const url = previewUrlMap.get(key);
    for (const ref of asset.refs) {
      sources.set(ref.node, { cleanPath: asset.cleanPath, url });
    }
  }
  for (const asset of reconciliation.missing) {
    for (const ref of asset.refs) {
      sources.set(ref.node, { cleanPath: asset.cleanPath });
    }
  }
  return sources;
}

/**
 * 照合の対象にならなかった画像の URL を、そのまま表示してよいかを判定する。
 *
 * `isExternalUrl` は、空の URL とページ内のアンカー (`#...`) も照合の対象外として扱う。
 * これらは画像として読み込めないため、表示せずに未解決として示す。
 * 公開済みの画像の配信パス (`/api/assets/...`) は、Web が同じオリジンで中継するため、そのまま表示する。
 *
 * @param url - 画像の URL。
 * @returns 外部の画像 (`https:`、`data:`、プロトコル相対など) か公開済みの画像として表示する場合は true。
 */
function isDisplayableUnreconciledUrl(url: string): boolean {
  const trimmed = url.trim();
  if (isHostedAssetUrl(trimmed)) {
    return true;
  }
  return trimmed !== '' && !trimmed.startsWith('#') && isExternalUrl(trimmed);
}

/**
 * 画像を描画する。照合で未解決の画像と、照合の対象にならなかったローカルの画像は警告として表示する。
 *
 * @param key - React の key。
 * @param image - 画像の URL、alt、title。
 * @param source - 照合の結果から求めた表示先。照合の対象でない場合は `undefined`。
 * @returns React要素。
 */
function renderImage(
  key: string,
  image: { url: string; alt: string | null; title: string | null },
  source: PreviewImageSource | undefined,
): React.ReactNode {
  const src = source
    ? source.url
    : isDisplayableUnreconciledUrl(image.url)
      ? image.url
      : '';

  if (!src) {
    return (
      <span
        key={key}
        className="my-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-300"
      >
        <WarningSvg className="size-4 shrink-0 text-amber-400" />
        <span>
          未解決画像:{' '}
          <code className="font-mono">{source?.cleanPath ?? image.url}</code>
          {image.alt ? ` (alt: "${image.alt}")` : ''}
        </span>
      </span>
    );
  }

  return (
    <figure key={key} className="my-4">
      <img
        src={src}
        alt={image.alt || ''}
        title={image.title || undefined}
        className="max-h-96 w-auto max-w-full rounded-lg border border-neutral-800 object-contain shadow-md"
        loading="lazy"
      />
      {image.alt && (
        <figcaption className="mt-1.5 text-center text-xs text-neutral-400">
          {image.alt}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * `MDAST` ノードをReact要素へ安全に変換・描画する再帰ヘルパー。
 *
 * @param node - 対象ノード。
 * @param index - リスト内インデックス。
 * @param context - 画像の表示に必要な情報。
 * @returns React要素。
 */
function renderAstNode(
  node: RootContent | Root,
  index: number,
  context: RenderContext,
): React.ReactNode {
  if (!node) {
    return null;
  }

  const key = `${node.type}-${index}`;

  switch (node.type) {
    case 'root':
      return (
        <div key={key} className="space-y-4">
          {node.children.map((child, i) => renderAstNode(child, i, context))}
        </div>
      );

    case 'heading': {
      const depth = node.depth;
      const content = node.children.map((c, i) => renderAstNode(c, i, context));
      if (depth === 1) {
        return (
          <h1
            key={key}
            className="border-b border-neutral-800 pb-2 text-2xl font-bold tracking-tight text-neutral-100"
          >
            {content}
          </h1>
        );
      }
      if (depth === 2) {
        return (
          <h2
            key={key}
            className="border-b border-neutral-800/60 pb-1.5 text-xl font-semibold text-neutral-100"
          >
            {content}
          </h2>
        );
      }
      if (depth === 3) {
        return (
          <h3 key={key} className="text-lg font-medium text-neutral-200">
            {content}
          </h3>
        );
      }
      return (
        <h4 key={key} className="text-base font-medium text-neutral-300">
          {content}
        </h4>
      );
    }

    case 'paragraph':
      return (
        <p key={key} className="leading-relaxed text-neutral-300">
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </p>
      );

    case 'text':
      return <span key={key}>{node.value}</span>;

    case 'strong':
      return (
        <strong key={key} className="font-semibold text-neutral-100">
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </strong>
      );

    case 'emphasis':
      return (
        <em key={key} className="text-neutral-200 italic">
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </em>
      );

    case 'delete':
      return (
        <del key={key} className="text-neutral-500 line-through">
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </del>
      );

    case 'inlineCode':
      return (
        <code
          key={key}
          className="rounded bg-neutral-800 px-1.5 py-0.5 font-mono text-xs text-blue-300"
        >
          {node.value}
        </code>
      );

    case 'code':
      if (node.lang === 'mermaid') {
        return <MermaidBlock key={key} code={node.value} />;
      }
      return (
        <div key={key} className="overflow-hidden rounded-xl bg-neutral-950">
          {node.lang && (
            <div className="border-b border-neutral-800 px-4 py-1 font-mono text-[11px] text-neutral-400">
              {node.lang}
            </div>
          )}
          <pre className="overflow-x-auto p-4 font-mono text-xs text-neutral-200">
            <code>{node.value}</code>
          </pre>
        </div>
      );

    case 'image':
      return renderImage(
        key,
        {
          url: node.url || '',
          alt: node.alt ?? null,
          title: node.title ?? null,
        },
        context.imageSources.get(node),
      );

    case 'imageReference': {
      const definition = context.definitions.get(node.identifier.toLowerCase());
      if (!definition) {
        // 解析器は定義の無い参照を文字として扱うため、通常は到達しない。
        // ほかの経路で作った構文木に備え、CommonMark と同じく画像にせず文字のまま表示する。
        const label =
          node.referenceType === 'full'
            ? `[${node.label ?? node.identifier}]`
            : node.referenceType === 'collapsed'
              ? '[]'
              : '';
        return <span key={key}>{`![${node.alt ?? ''}]${label}`}</span>;
      }
      return renderImage(
        key,
        {
          url: definition.url || '',
          alt: node.alt ?? null,
          title: definition.title ?? null,
        },
        context.imageSources.get(definition),
      );
    }

    case 'list': {
      const Tag = node.ordered ? 'ol' : 'ul';
      const listStyle = node.ordered ? 'list-decimal' : 'list-disc';
      return (
        <Tag
          key={key}
          className={`space-y-1 pl-6 ${listStyle} text-neutral-300`}
        >
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </Tag>
      );
    }

    case 'listItem':
      return (
        <li key={key} className="leading-relaxed">
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </li>
      );

    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="border-l-4 border-neutral-700 pl-4 text-neutral-400 italic"
        >
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </blockquote>
      );

    case 'link':
      return (
        <a
          key={key}
          href={node.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-400 underline underline-offset-2 transition-colors hover:text-blue-300"
        >
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </a>
      );

    case 'table':
      return (
        <div key={key} className="my-4 overflow-x-auto">
          <table className="w-full border-collapse border border-neutral-800 text-left text-xs">
            {node.children.map((c, i) => renderAstNode(c, i, context))}
          </table>
        </div>
      );

    case 'tableRow':
      return (
        <tr
          key={key}
          className="border-b border-neutral-800 transition-colors even:bg-neutral-950/40"
        >
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </tr>
      );

    case 'tableCell':
      return (
        <td
          key={key}
          className="border border-neutral-800 p-2.5 text-neutral-300"
        >
          {node.children.map((c, i) => renderAstNode(c, i, context))}
        </td>
      );

    case 'thematicBreak':
      return <hr key={key} className="my-6 border-neutral-800" />;

    default: {
      const parentNode = node as { children?: RootContent[] };
      if ('children' in node && Array.isArray(parentNode.children)) {
        return (
          <div key={key}>
            {parentNode.children.map((child: RootContent, i: number) =>
              renderAstNode(child, i, context),
            )}
          </div>
        );
      }
      return null;
    }
  }
}

/**
 * 解決済みBlob URLを差し替えてMarkdownのローカルプレビューを描画するコンポーネント。
 * ※ 本コンポーネントはアップロード前の画像配置・突合状態を視覚確認するための軽量プレビュー。
 * 構文ハイライト、数式、アンカーの生成などの本格的な描画は行わない。これらは閲覧ページと、編集画面のプレビューで描画する。
 * 本文が大きいと描画に時間がかかるため、`memo` にして、公開の設定の入力では描画し直さない。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns プレビュー表示UI。
 */
export const MarkdownPreview = memo(function MarkdownPreview({
  title,
  ast,
  reconciliation,
  previewUrlMap,
}: MarkdownPreviewProps) {
  const context = useMemo<RenderContext>(
    () => ({
      imageSources: buildImageSources(reconciliation, previewUrlMap),
      definitions: ast ? collectDefinitions(ast) : new Map(),
    }),
    [ast, reconciliation, previewUrlMap],
  );

  if (!ast || ast.children.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-800 p-8 text-center text-xs text-neutral-500">
        プレビュー対象のコンテンツがありません。
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-6 sm:p-8">
      {title && (
        <div className="mb-6 border-b border-neutral-800 pb-4">
          <span className="text-[11px] font-semibold tracking-wider text-blue-400 uppercase">
            Document Preview
          </span>
          <h1 className="mt-1 text-2xl font-bold text-neutral-100">{title}</h1>
        </div>
      )}

      <article className="prose max-w-none text-sm text-neutral-200 prose-invert">
        {renderAstNode(ast, 0, context)}
      </article>
    </div>
  );
});

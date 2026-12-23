import { defaultSchema } from 'rehype-sanitize';

/**
 * 既存の属性配列から指定プロパティ定義を除外し、新しい定義を追加するヘルパー。
 */
function updateAttributeDefinitions(
  existing: Array<string | [string, ...unknown[]]> = [],
  removeName: string,
  additions: Array<string | [string, ...unknown[]]>,
): Array<string | [string, ...unknown[]]> {
  const filtered = existing.filter((item) => {
    const name = typeof item === 'string' ? item : item[0];
    return name !== removeName;
  });
  return [...filtered, ...additions];
}

/** 要素の属性リストから既存の `className` 制限(タプル定義)を除去し、クラス名と行番号属性を許可する定義を返却する。 */
function allowClassAndLineAttributes(
  existing: Array<string | [string, ...unknown[]]> = [],
  additional: Array<string | [string, ...unknown[]]> = [],
): Array<string | [string, ...unknown[]]> {
  return updateAttributeDefinitions(existing, 'className', [
    'className',
    'class',
    ...lineAttributes,
    ...additional,
  ]);
}

/** 行番号リンクおよびディープリンク用の許可属性リスト。 */
const lineAttributes: string[] = [
  'id',
  'data-line',
  'data-line-start',
  'data-line-end',
  'dataLine',
  'dataLineStart',
  'dataLineEnd',
  'data-heading-id',
  'dataHeadingId',
  'line',
  'role',
  'tabIndex',
  'tabindex',
  'title',
  'ariaLabel',
  'aria-label',
  'ariaHidden',
  'aria-hidden',
];

/**
 * サニタイズ処理用のカスタムスキーマ。
 * シンタックスハイライト、見出しアンカー、GFMテーブル、行番号リンクの属性を保護する。
 */
export const sanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: '',
  attributes: {
    ...defaultSchema.attributes,
    h1: allowClassAndLineAttributes(defaultSchema.attributes?.h1, [
      'dataTitleHeading',
    ]),
    h2: allowClassAndLineAttributes(defaultSchema.attributes?.h2),
    h3: allowClassAndLineAttributes(defaultSchema.attributes?.h3),
    h4: allowClassAndLineAttributes(defaultSchema.attributes?.h4),
    h5: allowClassAndLineAttributes(defaultSchema.attributes?.h5),
    h6: allowClassAndLineAttributes(defaultSchema.attributes?.h6),
    div: allowClassAndLineAttributes(defaultSchema.attributes?.div, [
      'style',
      'data-mermaid-code',
    ]),
    span: allowClassAndLineAttributes(defaultSchema.attributes?.span, [
      'style',
      'ariaHidden',
    ]),
    p: allowClassAndLineAttributes(defaultSchema.attributes?.p),
    blockquote: allowClassAndLineAttributes(
      defaultSchema.attributes?.blockquote,
    ),
    ul: allowClassAndLineAttributes(defaultSchema.attributes?.ul),
    ol: allowClassAndLineAttributes(defaultSchema.attributes?.ol),
    li: allowClassAndLineAttributes(defaultSchema.attributes?.li),
    code: allowClassAndLineAttributes(
      defaultSchema.attributes?.code as Array<string | [string, ...unknown[]]>,
      ['style'],
    ),
    pre: allowClassAndLineAttributes(defaultSchema.attributes?.pre, [
      'style',
      'data-mermaid-code',
    ]),
    a: updateAttributeDefinitions(
      defaultSchema.attributes?.a as Array<string | [string, ...unknown[]]>,
      'className',
      [
        'className',
        'class',
        'target',
        'rel',
        'title',
        'ariaHidden',
        'ariaLabel',
        ...lineAttributes,
      ],
    ),
    img: [
      ...(defaultSchema.attributes?.img || []),
      'loading',
      'decoding',
      'className',
      'class',
      ...lineAttributes,
    ],
    table: allowClassAndLineAttributes(defaultSchema.attributes?.table),
    thead: [...(defaultSchema.attributes?.thead || []), ...lineAttributes],
    tbody: [...(defaultSchema.attributes?.tbody || []), ...lineAttributes],
    tr: allowClassAndLineAttributes(defaultSchema.attributes?.tr),
    th: allowClassAndLineAttributes(defaultSchema.attributes?.th, ['align']),
    td: allowClassAndLineAttributes(defaultSchema.attributes?.td, ['align']),
    hr: [...(defaultSchema.attributes?.hr || []), ...lineAttributes],
  },
};

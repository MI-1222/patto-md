/**
 * `.astro` のモジュールの型宣言。
 *
 * `tsc` は `.astro` を解決できない。
 * テストで Container API に渡すページを import できるよう、既定のエクスポートを、
 * Container API が受け取るコンポーネントの型とする。
 */
declare module '*.astro' {
  const component: Parameters<
    import('astro/container').experimental_AstroContainer['renderToString']
  >[0];
  export default component;
}

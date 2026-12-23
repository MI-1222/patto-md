/**
 * 数式の描画エンジン (Temml) と、その CSS をまとめて読み込む入口。
 *
 * `lib/math/renderer.ts` だけが動的 import する。ビルドではこのモジュールが別のチャンクになり、
 * CSS も同じチャンクとともに読み込まれる。数式の無いページでは、どちらも読み込まない。
 * Temml の ESM 版 (`temml.mjs`) は mhchem の `\ce` と `\pu` を内蔵するため、拡張を別に読み込まない。
 *
 * @module
 */
import './temml.css';

export { default } from 'temml';

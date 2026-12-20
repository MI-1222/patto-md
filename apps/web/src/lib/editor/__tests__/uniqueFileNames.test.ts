import { describe, it, expect } from 'vitest';
import { assignUniqueFileNames } from '../uniqueFileNames';

/** 指定の名前の画像ファイルを作る。 */
function createImage(name: string, content = 'png'): File {
  return new File([content], name, {
    type: 'image/png',
    lastModified: 1_700_000_000_000,
  });
}

describe('assignUniqueFileNames 追加する画像の名前の重複の解消', () => {
  it('既にある画像と同じ名前の画像は、拡張子の前に連番を付けて改名する。', () => {
    const existing = [createImage('image.png')];
    const added = [createImage('image.png', 'second')];

    const result = assignUniqueFileNames(existing, added);

    expect(result.map((file) => file.name)).toEqual(['image-2.png']);
    expect(result[0].type).toBe('image/png');
    expect(result[0].lastModified).toBe(1_700_000_000_000);
    expect(result[0].size).toBe('second'.length);
  });

  it('一度に足す画像どうしの重複も解消し、使用中の連番を飛ばす。', () => {
    const existing = [createImage('image.png'), createImage('image-2.png')];
    const added = [createImage('image.png'), createImage('image.png')];

    const result = assignUniqueFileNames(existing, added);

    expect(result.map((file) => file.name)).toEqual([
      'image-3.png',
      'image-4.png',
    ]);
  });

  it('大文字と小文字の違いや、NFC と NFD の違いだけの名前も重複とみなす。', () => {
    const existing = [
      createImage('Image.PNG'),
      createImage('が.png'.normalize('NFC')),
    ];
    const added = [
      createImage('image.png'),
      createImage('が.png'.normalize('NFD')),
    ];

    const result = assignUniqueFileNames(existing, added);

    expect(result.map((file) => file.name.normalize('NFC'))).toEqual([
      'image-2.png',
      'が-2.png'.normalize('NFC'),
    ]);
  });

  it('前後の空白だけが違う名前も、照合では同じ名前になるため重複とみなす。', () => {
    const result = assignUniqueFileNames(
      [createImage('image.png')],
      [createImage('image.png ')],
    );

    expect(result.map((file) => file.name)).toEqual(['image-2.png ']);
  });

  it('バックスラッシュを含む名前は、照合と同じく区切りの後のファイル名で重複を判定する。', () => {
    const result = assignUniqueFileNames(
      [createImage('b.png')],
      [createImage('a\\b.png')],
    );

    expect(result.map((file) => file.name)).toEqual(['a\\b-2.png']);
  });

  it('重複しない画像は、同じ File をそのまま返す。', () => {
    const added = [createImage('a.png')];

    const result = assignUniqueFileNames([createImage('b.png')], added);

    expect(result[0]).toBe(added[0]);
  });

  it('拡張子の無い名前と、ドットで始まる名前は、末尾に連番を付ける。', () => {
    const existing = [createImage('image'), createImage('.png')];
    const added = [createImage('image'), createImage('.png')];

    const result = assignUniqueFileNames(existing, added);

    expect(result.map((file) => file.name)).toEqual(['image-2', '.png-2']);
  });
});

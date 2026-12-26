import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WarningSvg } from '../FileIcons';

describe('WarningSvg', () => {
  it('塗りつぶし用のパスを、線を重ねずに塗りで描くことに成功。', () => {
    const markup = renderToStaticMarkup(<WarningSvg />);

    expect(markup).toContain('fill="currentColor"');
    // 線で描くと、輪郭が二重に太り、中の印が潰れる。
    expect(markup).not.toContain('stroke');
  });
});

/**
 * クライアントの IP アドレスの取得と、レートリミットの集計単位への変換。
 *
 * レートリミットのほか、IP のハッシュ化 (`ip-hash`) の入力にも使う。
 *
 * @module
 */

import type { Context } from 'hono';

/**
 * Hono コンテキストからクライアントの IP アドレスを安全に抽出する。
 *
 * Cloudflare エッジが付与する `cf-connecting-ip` を最優先とし、
 * 存在しない場合は `x-forwarded-for` の先頭 IP、ローカルフォールバックとして `127.0.0.1` を返却する。
 *
 * @param c - Hono コンテキスト。
 * @returns 抽出された IP アドレス文字列。
 */
export function getClientIp(c: Context): string {
  const cfConnectingIp = c.req.header('cf-connecting-ip');
  if (cfConnectingIp && cfConnectingIp.trim().length > 0) {
    return cfConnectingIp.trim();
  }

  const forwardedFor = c.req.header('x-forwarded-for');
  if (forwardedFor && forwardedFor.trim().length > 0) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp && firstIp.length > 0) {
      return firstIp;
    }
  }

  return '127.0.0.1';
}

/**
 * Cloudflare のエッジを通ってクライアントから直接届いた要求かを判定する。
 *
 * エッジは `cf-connecting-ip` を必ず上書きするため、クライアントは偽れない。
 * Web の Worker から Service Binding で呼ばれた要求には付かず、
 * クライアントの IP を知らない要求を IP 単位で数えると、全員が 1 つの枠を共有してしまう。
 * その判定に使う。
 *
 * @param c - Hono コンテキスト。
 * @returns `cf-connecting-ip` を持つ場合は `true`。
 */
export function hasCloudflareClientIp(c: Context): boolean {
  return (c.req.header('cf-connecting-ip')?.trim().length ?? 0) > 0;
}

/**
 * クライアント IP を、レートリミットの集計単位へ変換する。
 *
 * IPv6 は利用者が /64 の範囲でアドレスを自由に変えられるため、上位 64 ビットに丸める。
 * IPv4 射影アドレス(`::ffff:0:0/96`)は、全体が 1 つの /64 にまとまらないように IPv4 表記へ戻す。
 * IPv4 と、IPv6 として解釈できない文字列は、そのまま返す。
 *
 * @param ip - IP アドレス文字列。
 * @returns IPv6 は `2001:db8:1:2::/64` の形式、IPv4 射影アドレスは IPv4、それ以外は入力値。
 */
export function toRateLimitIpKey(ip: string): string {
  const address = ip.split('%')[0] ?? '';
  // URL の解析へ渡す前に、IPv6 に現れる文字だけかを確かめる。
  if (!address.includes(':') || !/^[0-9a-f:.]+$/i.test(address)) {
    return ip;
  }

  let canonical: string;
  try {
    // 小文字、先頭の 0 と末尾の IPv4 表記を除いた形へ正規化される。
    canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  } catch {
    return ip;
  }

  const [head = '', tail] = canonical.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const omitted = 8 - headGroups.length - tailGroups.length;
  const groups = [
    ...headGroups,
    ...Array<string>(omitted).fill('0'),
    ...tailGroups,
  ];

  if (groups.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
    return groups
      .slice(6)
      .map((group) => parseInt(group, 16))
      .flatMap((value) => [value >> 8, value & 0xff])
      .join('.');
  }

  return `${groups.slice(0, 4).join(':')}::/64`;
}

/**
 * レートリミットの集計に使う、クライアントの識別キーを返す。
 *
 * `getClientIp` で得た IP を `toRateLimitIpKey` で丸める。
 *
 * @param c - Hono コンテキスト。
 * @returns 集計単位の文字列。
 */
export function getRateLimitIpKey(c: Context): string {
  return toRateLimitIpKey(getClientIp(c));
}

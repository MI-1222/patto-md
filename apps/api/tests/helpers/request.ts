/**
 * テストから API を呼ぶための、要求の部品。
 */

/** 発行したクライアント IP の連番。テストのファイルごと (プロセスごと) に独立している。 */
let clientNumber = 0;

/**
 * 要求ごとに異なる、クライアント IP (`cf-connecting-ip` の値) を返す。
 *
 * レート制限は IP ごとに数えるため、制限を検査しないテストは、要求ごとに IP を変えて、
 * 他の要求の回数に影響されないようにする。文書用のアドレスの範囲 (`198.18.0.0/15`) を使う。
 *
 * @returns 呼ぶたびに異なる IPv4 アドレス。
 */
export function nextClientIp(): string {
  clientNumber++;
  return `198.18.${(clientNumber >> 8) & 255}.${clientNumber & 255}`;
}

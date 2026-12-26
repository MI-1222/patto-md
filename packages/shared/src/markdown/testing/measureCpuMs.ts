/** `process.cpuUsage` の値 (マイクロ秒)。 */
interface CpuUsage {
  user: number;
  system: number;
}

// このパッケージは Node の型を読み込まないため、テストで使う分だけを宣言する。
declare const process: { cpuUsage(previous?: CpuUsage): CpuUsage };

/**
 * 処理がこのプロセスで使った CPU 時間を測る。
 *
 * 走査と置換の所要時間の上限を確かめるテストで使う。
 * 実時間と違い、ほかのプロセスに CPU を奪われて待つ時間を含まないため、負荷の高い環境でも値が延びにくい。
 * プロセス全体の時間を測るため、テストのファイルごとにプロセスを分ける Vitest の既定の設定 (`forks`) で使う。
 *
 * @param task - 測る同期の処理。
 * @returns CPU 時間 (ミリ秒)。
 */
export function measureCpuMs(task: () => void): number {
  const startedAt = process.cpuUsage();
  task();
  const { user, system } = process.cpuUsage(startedAt);
  return (user + system) / 1000;
}

/**
 * 同時編集の通信の契約 (API の部屋とブラウザのクライアントが共有する値)。
 *
 * メッセージの形式は `y-protocols` と同じで、先頭の種別の番号に続けて内容を置く。
 *
 * @module
 */

/** メッセージの種別: 文書の同期。 */
export const COLLAB_MESSAGE_SYNC = 0;

/** メッセージの種別: awareness (カーソルや参加者の表示)。 */
export const COLLAB_MESSAGE_AWARENESS = 1;

/** メッセージの種別: 保存する題名と概要 (クライアントから)。内容は JSON の文字列。 */
export const COLLAB_MESSAGE_META = 2;

/** メッセージの種別: 版を残す保存の要求 (クライアントから)。内容は無い。 */
export const COLLAB_MESSAGE_SAVE = 3;

/** メッセージの種別: 保存の状態の通知 (サーバーから)。内容は JSON の文字列。 */
export const COLLAB_MESSAGE_STATUS = 4;

/** 本文を持つ `Y.Text` の名前。部屋もクライアントも、同じ名前で開く。 */
export const COLLAB_TEXT_NAME = 'content';

/** 接続を閉じるときの Close Code: 形式の不正や上限の超過。再接続しても同じ結果になる。 */
export const COLLAB_CLOSE_PROTOCOL_VIOLATION = 4400;

/** 接続を閉じるときの Close Code: 閲覧や編集の権限が変わった。クライアントは、チケットを取り直して再接続する。 */
export const COLLAB_CLOSE_ACCESS_CHANGED = 4401;

/** 接続を閉じるときの Close Code: 文書が部屋の外で更新され、部屋の状態が古くなった。 */
export const COLLAB_CLOSE_DOCUMENT_CHANGED = 4409;

/** 接続を閉じるときの Close Code: 文書が削除、凍結、期限切れで、編集できなくなった。 */
export const COLLAB_CLOSE_DOCUMENT_GONE = 4410;

/** 接続を閉じるときの Close Code: 部屋の準備が済んでいない。クライアントは、少し待って再接続する。 */
export const COLLAB_CLOSE_ROOM_NOT_READY = 4500;

/** 接続を閉じるときの Close Code: 部屋の接続の総数が上限に達している。再接続しても、空きが出るまで入れない。 */
export const COLLAB_CLOSE_ROOM_FULL = 4503;

/** 接続を閉じるときの Close Code: 操作が無い状態が続いた。クライアントは、自動では再接続しない。 */
export const COLLAB_CLOSE_IDLE = 4504;

/** 接続を閉じるときの Close Code: 1 回の接続の継続の上限に達した。クライアントは、自動では再接続しない。 */
export const COLLAB_CLOSE_SESSION_LIMIT = 4505;

/**
 * 操作が無い接続を閉じるまでの時間 (ミリ秒)。
 * 操作は、本文の更新、題名と保存の要求、カーソルなどの状態が変わる awareness で、状態が同じ送り直しは含めない。
 * 閲覧だけの接続は、部屋のだれも操作しない状態が、この時間続いたときに閉じる。
 */
export const COLLAB_IDLE_LIMIT_MS = 15 * 60 * 1000;

/** 1 回の接続の継続の上限 (ミリ秒)。放置された画面が、実行時間の枠を使い続けるのを防ぐ。 */
export const COLLAB_SESSION_LIMIT_MS = 8 * 60 * 60 * 1000;

/**
 * 1 つの部屋で、本文を編集できる接続の上限。
 * 技術の限界ではなく、表示と配信の負荷による運用の線である。上限を超えた接続は、読み取り専用で参加する。
 */
export const COLLAB_MAX_EDITORS = 30;

/** 1 つの部屋の接続の総数の上限。読み取り専用の接続も、他の参加者への配信の負荷になるため数える。 */
export const COLLAB_MAX_CONNECTIONS = 60;

/** 同時編集のチケットの有効秒数。発行から接続までの猶予で、接続した後は関係しない。 */
export const COLLAB_TICKET_TTL_SECONDS = 60;

/**
 * 同時編集の部屋が、編集を文書へ確定するまでの待ち時間 (ミリ秒)。
 * 画面の「約 60 秒後に自動で保存」の案内も、この値から作る。
 */
export const COLLAB_COMMIT_INTERVAL_MS = 60_000;

/**
 * 同時編集の部屋が、前回の履歴の版から次の版を自動で残すまでの、最短の間隔 (ミリ秒)。
 * 履歴が有効な文書では、編集が続く間、この間隔ごとに版が加わる。開始前の案内も、この値から作る。
 */
export const COLLAB_REVISION_INTERVAL_MS = 15 * 60 * 1000;

/**
 * 同時編集中に、部屋の外からの本文の更新を、409 で断るときのメッセージ。
 * 編集画面は、このメッセージで、同時編集中の拒否を他の 409 と見分ける。
 */
export const COLLAB_ACTIVE_MESSAGE =
  '同時編集中のため、本文を更新できません。同時編集が終わってから、再度お試しください。';

/**
 * 同時に動く部屋 (同時編集中の文書) の数の上限。
 * 公式インフラの無料枠 (Durable Objects の実行時間) を、1 日の間に使い切らないための運用の線である。
 * 動いている部屋への参加は、この上限に関係なく許可し、新しい部屋を始めるときだけ判定する。
 */
export const COLLAB_MAX_ROOMS = 3;

/** チケットの発行を 503 で断るときの、エラーの種別: 同時に動く部屋の数が上限に達している。 */
export const COLLAB_ERROR_ROOMS_FULL = 'COLLAB_ROOMS_FULL';

/** チケットの発行を 503 で断るときのメッセージ: 同時に動く部屋の数が上限に達している。 */
export const COLLAB_ROOMS_FULL_MESSAGE =
  '同時編集の部屋が、いま混み合っています。しばらくしてから、再度お試しください。通常の編集画面は、いつでも使えます。';

/**
 * 1 日 (UTC) あたりの、同時編集の部屋の稼働時間の上限 (秒)。複数の部屋の合計で数える。
 * 128MB の部屋で、約 9,000 GB 秒に当たる。無料枠 (1 日 13,000 GB 秒) に、余裕を残した線である。
 * 達すると、新しい接続を 503 で断り、動いている部屋も、確定してから閉じる。
 */
export const COLLAB_DAILY_ROOM_SECONDS_LIMIT = 20 * 60 * 60;

/** 接続を閉じるときの Close Code: 1 日の稼働時間の上限に達した。クライアントは、自動では再接続しない。 */
export const COLLAB_CLOSE_DAILY_LIMIT = 4506;

/** チケットの発行を 503 で断るときの、エラーの種別: 1 日の稼働時間の上限に達している。 */
export const COLLAB_ERROR_DAILY_LIMIT = 'COLLAB_DAILY_LIMIT';

/** チケットの発行を 503 で断るときのメッセージ: 1 日の稼働時間の上限に達している。 */
export const COLLAB_DAILY_LIMIT_MESSAGE =
  '本日の同時編集の枠を使い切りました。UTC の 0 時 (日本時間の 9 時) に戻ります。通常の編集画面は、いつでも使えます。';

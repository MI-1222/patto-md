/**
 * 同時編集の画面の、小さな表示部品 (状態のチップ、参加者、帯)。
 *
 * @module
 */

import type { ReactNode, Ref } from 'react';
import type { CollabPeer } from '../../lib/collab/identity';
import type {
  BannerSpec,
  ChipTone,
  StatusChip,
} from '../../lib/collab/presentation';

/** チップの種類ごとの配色。色だけに頼らず、文言でも状態が分かる。 */
const CHIP_CLASSES: Record<ChipTone, string> = {
  ok: 'border-success/40 bg-success/10 text-emerald-400',
  warn: 'border-warning/40 bg-warning/10 text-amber-400',
  err: 'border-danger/40 bg-danger/10 text-red-400',
  busy: 'border-blue-500/40 bg-blue-500/10 text-blue-300',
};

/** チップの点の配色。 */
const DOT_CLASSES: Record<ChipTone, string> = {
  ok: 'bg-emerald-400',
  warn: 'bg-amber-400',
  err: 'bg-red-400',
  busy: 'bg-blue-400 motion-safe:animate-pulse',
};

/**
 * 状態のチップ。読み上げソフトには、変化を `role="status"` で知らせる。
 *
 * @param props - 表示するチップ。
 */
export function StatusChipView({ chip }: { chip: StatusChip }) {
  return (
    <span
      role="status"
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${CHIP_CLASSES[chip.tone]}`}
    >
      <span
        aria-hidden="true"
        className={`size-2 flex-none rounded-full ${DOT_CLASSES[chip.tone]}`}
      />
      <span className="min-w-0">{chip.text}</span>
    </span>
  );
}

/** 名前の先頭の 1 文字。 */
function initialOf(name: string): string {
  return [...name][0] ?? '?';
}

/**
 * 参加者のアバター (名前の先頭の文字の丸)。
 *
 * @param props - 参加者と、大きさ。
 */
export function PeerAvatar({ peer }: { peer: CollabPeer }) {
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: peer.color }}
      className={`relative inline-grid size-7 flex-none place-items-center rounded-full border-2 border-neutral-950 text-xs font-bold text-white ${
        peer.isSelf
          ? 'outline-1 outline-offset-1 outline-neutral-400 outline-dashed'
          : ''
      }`}
    >
      {initialOf(peer.name)}
    </span>
  );
}

/** 画面の上段に並べる、アバターの最大の数。 */
const MAX_VISIBLE_AVATARS = 5;

/**
 * 画面の上段に並べる、参加者のアバター。
 *
 * @param props - 参加者の一覧。
 */
export function PeerAvatars({ peers }: { peers: CollabPeer[] }) {
  const shown = peers.slice(0, MAX_VISIBLE_AVATARS);
  const rest = peers.length - shown.length;
  return (
    <span
      className="inline-flex items-center"
      title={peers.map((peer) => peer.name).join('、')}
    >
      {shown.map((peer, index) => (
        <span key={peer.clientId} className={index > 0 ? '-ml-2' : ''}>
          <PeerAvatar peer={peer} />
        </span>
      ))}
      {rest > 0 && (
        <span className="ml-1.5 text-xs text-neutral-400">+{rest}</span>
      )}
    </span>
  );
}

/**
 * 参加者の一覧。
 *
 * @param props - 参加者の一覧。
 */
export function PeerList({ peers }: { peers: CollabPeer[] }) {
  return (
    <ul className="space-y-2" aria-label="参加者の一覧">
      {peers.map((peer) => (
        <li key={peer.clientId} className="flex items-center gap-2 text-sm">
          <PeerAvatar peer={peer} />
          <span className="min-w-0 flex-1 truncate text-neutral-200">
            {peer.name}
          </span>
          {peer.isSelf && (
            <span className="flex-none text-xs text-fg-subtle">あなた</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** 帯の種類ごとの配色。 */
const BANNER_CLASSES: Record<BannerSpec['tone'], string> = {
  info: 'border-blue-500/40 bg-blue-500/10',
  warn: 'border-warning/40 bg-warning/10',
  err: 'border-danger/40 bg-danger/10',
};

/** 帯の操作の種類ごとの文言。 */
export const BANNER_ACTION_LABELS: Record<
  BannerSpec['actions'][number],
  string
> = {
  restart: '再接続する',
  'restart-latest': '最新の本文を読み込む',
  copy: '手元の本文をコピー',
  'edit-page': '編集画面を開く',
};

/** 帯の操作の `props`。 */
export interface BannerViewProps {
  /** 画面に出す帯の内容。 */
  banner: BannerSpec;
  /** 操作の描画。操作ごとに、ボタンまたはリンクを返す。 */
  renderAction: (action: BannerSpec['actions'][number]) => ReactNode;
  /** 帯の要素への参照。フォーカスを移すために使う。 */
  ref?: Ref<HTMLDivElement>;
}

/**
 * 画面に出す帯。重大度が高い場合は、読み上げソフトへ即座に知らせる。
 *
 * @param props - 帯の内容と、操作の描画。
 */
export function BannerView({ banner, renderAction, ref }: BannerViewProps) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role={banner.tone === 'info' ? 'status' : 'alert'}
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-surface border px-4 py-3 text-sm text-fg outline-none ${BANNER_CLASSES[banner.tone]}`}
    >
      <p className="min-w-0 flex-[1_1_16rem]">
        <strong className="font-bold">{banner.title}</strong> {banner.body}
      </p>
      {banner.actions.map((action) => (
        <span key={action}>{renderAction(action)}</span>
      ))}
    </div>
  );
}

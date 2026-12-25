import React, { useState } from 'react';
import { getApiBaseUrl } from '../../lib/api';
import { useTransientValue } from '../../lib/ui/useTransientValue';
import { CheckIcon, CopyIcon } from '../svg/ActionIcons';

/** 外部クライアント設定ガイドの `props` 定義。 */
export interface ClientSetupGuideProps {
  /** MCP向けの設定スニペットに埋め込むパーソナルアクセストークン(平文またはプレースホルダー)。CLIのコマンドには埋め込まない。 */
  token?: string;
  /** 接続先APIベースURL(省略時は `getApiBaseUrl()` を使用)。 */
  apiBaseUrl?: string;
  /** コンパクト表示モード(モーダル内部への埋め込み等で利用)。 */
  compact?: boolean;
  /** 閉じた状態で出し、見出しを押して開く形にするか。 */
  collapsible?: boolean;
}

/**
 * 最新のReleaseに添付したCLIのtgzからインストールするコマンド文字列。
 * tgzは依存をすべてバンドルしており、npmのレジストリからの依存の取得を伴わない。
 */
export const CLI_INSTALL_COMMAND =
  'npm install -g https://github.com/MI-1222/patto-md/releases/latest/download/patto-md-cli.tgz';

/** コピーする対象。インストールのコマンド、ログインのコマンド、MCPの設定スニペットのいずれか。 */
type CopyTarget = 'install' | 'cli' | 'mcp';

/** コピーボタンの `props` 定義。 */
interface CopyButtonProps {
  /** コピー完了の表示中かどうか。 */
  copied: boolean;
  /** 押されたときの処理。 */
  onClick: () => void;
  /** ボタンの `title`。コピーする対象を示す。 */
  title: string;
}

/**
 * コマンドや設定の枠の右上に置くコピーボタン。
 * 押した後の一定時間は、文言を「コピー完了」に変えて色を変える。
 */
const CopyButton: React.FC<CopyButtonProps> = ({ copied, onClick, title }) => (
  <button
    type="button"
    onClick={onClick}
    className={`absolute top-2 right-2 inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
      copied
        ? 'bg-emerald-600 text-white'
        : 'bg-neutral-800 text-neutral-300 hover:bg-neutral-700'
    }`}
    title={title}
  >
    {copied ? (
      <>
        <CheckIcon className="size-3" />
        <span>コピー完了</span>
      </>
    ) : (
      <>
        <CopyIcon className="size-3" />
        <span>コピー</span>
      </>
    )}
  </button>
);

/**
 * CLIツールおよびMCP(Claude Desktop等) 向けの設定ガイドコンポーネント。
 *
 * 接続先APIのURLを指定したCLIのログインコマンドと、PATを埋め込んだJSON設定スニペットの
 * ワンクリックコピーUIを提供する。
 * CLIはnpmへ公開していないため、GitHubのReleaseに添付したtgzからインストールする手順を案内する。
 * CLIのコマンドにはPATを含めない。PATはコマンド実行後のプロンプトへ入力させ、
 * シェルの履歴とプロセス一覧に平文のPATが残らないようにする。
 */
export const ClientSetupGuide: React.FC<ClientSetupGuideProps> = ({
  token,
  collapsible = false,
  apiBaseUrl = getApiBaseUrl(),
  compact = false,
}) => {
  const [activeTab, setActiveTab] = useState<'cli' | 'mcp'>('cli');
  const { value: copiedKey, show: showCopiedKey } =
    useTransientValue<CopyTarget>(3000);

  const rawToken = token || '<YOUR_PAT>';
  const normalizedApiBase = apiBaseUrl.replace(/\/+$/, '');
  const mcpUrl = `${normalizedApiBase}/api/mcp`;

  /** CLIログインコマンド文字列。インストールしたCLIを実行し、接続先APIを指定する。PATは引数に含めない。 */
  const cliCommand = `patto-md login --api-url ${normalizedApiBase}`;

  /** MCP(Claude Desktop等) 向けJSON設定スニペット。 */
  const mcpSnippet = `"patto-md": {
  "url": "${mcpUrl}",
  "headers": {
    "Authorization": "Bearer ${rawToken}"
  }
}`;

  /**
   * 指定したテキストをクリップボードにコピーする。
   * コピー完了の表示は、`key` が一致するボタンだけに出す。
   *
   * @param text コピー対象文字列。
   * @param key コピー状態を識別するキー。
   */
  const handleCopy = async (text: string, key: CopyTarget) => {
    try {
      await navigator.clipboard.writeText(text);
      showCopiedKey(key);
    } catch (error) {
      console.error('クリップボードへのコピーに失敗。', error);
    }
  };

  const tabs = (
    <div className="flex rounded-lg border border-neutral-800 bg-neutral-900 p-0.5">
      <button
        type="button"
        onClick={() => setActiveTab('cli')}
        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
          activeTab === 'cli'
            ? 'bg-neutral-800 text-neutral-100 shadow-sm'
            : 'text-neutral-400 hover:text-neutral-200'
        }`}
      >
        CLI
      </button>
      <button
        type="button"
        onClick={() => setActiveTab('mcp')}
        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
          activeTab === 'mcp'
            ? 'bg-neutral-800 text-neutral-100 shadow-sm'
            : 'text-neutral-400 hover:text-neutral-200'
        }`}
      >
        Claude等(MCP)
      </button>
    </div>
  );

  const body = (
    <div className="mt-3">
      {activeTab === 'cli' && (
        <div className="space-y-2">
          <p className="text-[11px] leading-relaxed text-neutral-400">
            CLIはnpmへ公開していません。GitHubのReleaseで配布しているパッケージを、次のコマンドでインストールしてください。Node.js
            20以降が必要です。
          </p>
          <div className="relative rounded-lg border border-neutral-800 bg-neutral-900/90 p-3 font-mono text-[11px] text-neutral-200 select-all">
            <pre className="overflow-x-auto pr-20 break-all whitespace-pre-wrap">
              {CLI_INSTALL_COMMAND}
            </pre>
            <CopyButton
              copied={copiedKey === 'install'}
              onClick={() => handleCopy(CLI_INSTALL_COMMAND, 'install')}
              title="インストールコマンドをコピー"
            />
          </div>
          <p className="text-[11px] leading-relaxed text-neutral-400">
            インストールの後、以下のコマンドを実行し、表示されるプロンプトへ発行したトークンを貼り付けてください。接続を確認できた場合に、ローカル設定ファイルへトークンが保存されます。
          </p>
          <p className="text-[11px] leading-relaxed text-fg-subtle">
            トークンはコマンドの引数に含めないため、シェルの履歴やプロセス一覧に残りません。
          </p>
          <div className="relative rounded-lg border border-neutral-800 bg-neutral-900/90 p-3 font-mono text-[11px] text-neutral-200 select-all">
            <pre className="overflow-x-auto pr-20 break-all whitespace-pre-wrap">
              {cliCommand}
            </pre>
            <CopyButton
              copied={copiedKey === 'cli'}
              onClick={() => handleCopy(cliCommand, 'cli')}
              title="ログインコマンドをコピー"
            />
          </div>
        </div>
      )}

      {activeTab === 'mcp' && (
        <div className="space-y-2">
          <p className="text-[11px] leading-relaxed text-neutral-400">
            Claude Desktop等の設定ファイル(
            <code className="font-mono text-neutral-300">mcpServers</code>
            )に追記してください。
          </p>
          <div className="relative rounded-lg border border-neutral-800 bg-neutral-900/90 p-3 font-mono text-[11px] text-neutral-200 select-all">
            <pre className="overflow-x-auto pr-20 whitespace-pre">
              {mcpSnippet}
            </pre>
            <CopyButton
              copied={copiedKey === 'mcp'}
              onClick={() => handleCopy(mcpSnippet, 'mcp')}
              title="設定スニペットをコピー"
            />
          </div>
        </div>
      )}
    </div>
  );

  const title = '外部クライアント設定ガイド';
  const frameClassName = `rounded-xl border border-neutral-800 bg-neutral-950/70 text-xs ${
    compact ? 'mt-3' : 'mt-6'
  }`;

  if (collapsible) {
    return (
      // 開く見出しと中身が 1 つの枠に見えるように、枠は `details` に持たせる。
      <details className={frameClassName}>
        {/* 開いている間は下の角を丸めず、フォーカスの線も内側に引いて、枠の上端の行に見せる。 */}
        <summary className="cursor-pointer rounded-xl p-4 select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus in-open:rounded-b-none">
          <h3 className="inline font-semibold text-neutral-200">{title}</h3>
        </summary>
        <div className="border-t border-neutral-800 px-4 pt-3 pb-4">
          <div className="flex">{tabs}</div>
          {body}
        </div>
      </details>
    );
  }

  return (
    <div className={`${frameClassName} p-4`}>
      <div className="flex items-center justify-between border-b border-neutral-800 pb-2.5">
        <h3 className="font-semibold text-neutral-200">{title}</h3>
        {tabs}
      </div>
      {body}
    </div>
  );
};

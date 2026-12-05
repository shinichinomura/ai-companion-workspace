import { useEffect, useRef } from 'react'
import { useWorkspaceStore, selectActiveFile } from '../store/workspace'
import { useSettingsStore } from '../store/settings'
import { useTerminalBridge } from '../store/terminalBridge'
import { deskLabel } from '../store/desk'
import type { WorkLayout } from '../../../shared/ipc'
import TerminalInstance, { type TerminalHandle } from './TerminalInstance'

interface TerminalPaneProps {
  // 折りたたみ中か。ヘッダーバーのアイコン向きと本体の表示/非表示に使う。
  collapsed: boolean
  // ヘッダーの開閉アイコンから呼ぶトグル。
  onToggle: () => void
  // Editor / Terminal の並べ方。左右並べ（horizontal）では最小化ボタンを隠す。
  layout: WorkLayout
  // ターミナルをエディタの前（上）に置いているか。上下並びの最小化シェブロンの向きに使う。
  terminalFirst: boolean
}

// claude の `@パス` 参照向けに、パス内の空白をバックスラッシュでエスケープする。
// claude の @ パーサーはトークンを空白で区切るため、空白入りパスは `@sp\ ace\ file.txt` の形にする必要がある。
// これは claude 自身の @ 補完が挿入する正準形でもあり、実機（claude 2.1.x）でこの表記が
// 機能することを確認済み。空白以外の記号はエスケープ不要（過剰エスケープするとパスが壊れる）。
function escapeAtMentionPath(relPath: string): string {
  return relPath.replace(/\s/g, '\\$&')
}

// 右ペイン: 統合ターミナル（spec 2.2.4）。
// ターミナルはデスクごとに 1 つで、表示中のデスクのものだけを見せる。他のデスクのものも
// TerminalInstance をマウントしたまま隠す（PTY を保持する）。フォルダ未選択時は起動しない。
// ターミナル（PTY）自体はアプリ再起動で消えるが、デスク構成は保存してあるので同じ構成で立ち上げ直す。
// （そのターミナルで claude / codex が動いていた場合の会話再開は main 側が担当する。）
function TerminalPane({
  collapsed,
  onToggle,
  layout,
  terminalFirst
}: TerminalPaneProps): JSX.Element {
  // project root。未選択ならターミナルは起動しない。root 変更時は App 側で本コンポーネントごと
  // 再マウントされる（rootKey による key 付け）。
  const root = useWorkspaceStore((s) => s.root)
  // 現在ビューワー/エディタで開いているファイル。null なら「@ で渡す」ボタンは無効。
  const activeFile = useWorkspaceStore(selectActiveFile)
  const desks = useWorkspaceStore((s) => s.desks)
  const activeId = useWorkspaceStore((s) => s.activeDeskId)
  // 表示中のターミナルが終了していたら再起動ボタンを出す。
  const activeExited = useWorkspaceStore((s) => s.exitedDesks[s.activeDeskId] ?? false)

  // 各 TerminalInstance が登録する操作ハンドル（フォーカス・送信・再起動）。
  const handlesRef = useRef<Map<string, TerminalHandle>>(new Map())
  const setHandle = (id: string, handle: TerminalHandle | null): void => {
    if (handle) handlesRef.current.set(id, handle)
    else handlesRef.current.delete(id)
  }
  const handleExitedChange = (id: string, exited: boolean, exitCode?: number): void => {
    const { closeDesk, setDeskExited } = useWorkspaceStore.getState()
    // シェルが正常終了（`exit` / Ctrl-D、code 0）したらデスクごと自動で閉じる。
    // 異常終了（code != 0）は原因を読めるようデスクを残して終了表示に留める。
    // 最後の 1 つ、または未保存の変更の破棄を断った場合も、終了表示＋再起動ボタンに任せる。
    if (exited && exitCode === 0 && closeDesk(id)) return
    setDeskExited(id, exited)
  }

  // 指定パスを、アクティブなターミナルの入力欄に `@relPath ` として挿入する。
  // relPath は project root 基準＝claude の起動 cwd 基準なので、そのまま claude の @ 参照に使える。
  // フォルダは claude の慣習に合わせ末尾に `/` を付ける（`@src/components/`）。
  // 改行は付けない。入力欄に乗るだけで、送信するかどうかはユーザーの Enter に委ねる（自動送信しない・設計原則）。
  const insertMention = (relPath: string, isDirectory: boolean): void => {
    if (!root) return
    if (collapsed) onToggle()
    const suffix = isDirectory ? '/' : ''
    const handle = handlesRef.current.get(activeId)
    handle?.sendText(`@${escapeAtMentionPath(relPath)}${suffix} `)
    handle?.focus()
  }

  // ヘッダーの「@」ボタン: 現在ビューワー/エディタで開いているファイルを挿入する。
  const insertActiveFile = (): void => {
    if (!activeFile) return
    insertMention(activeFile.relPath, false)
  }

  // エクスプローラーの右クリックメニューやデスクバーなど、renderer の他コンポーネントからも
  // 呼べるよう、ブリッジへ登録する。activeId / collapsed 等の最新値を参照するため
  // ref 経由の安定ラッパーを 1 度だけ登録し、アンマウント時に解除する。
  const register = useTerminalBridge((s) => s.register)
  const insertMentionRef = useRef(insertMention)
  insertMentionRef.current = insertMention
  useEffect(() => {
    register({
      insertMention: (relPath, isDirectory) => insertMentionRef.current(relPath, isDirectory),
      focusTerminal: (id) => handlesRef.current.get(id)?.focus()
    })
    return () => register(null)
  }, [register])

  // 終了したアクティブターミナルを再起動する。
  const restartActive = (): void => {
    handlesRef.current.get(activeId)?.restart()
  }

  // 現在アクティブなターミナルを main に報告する。main はこれを使って
  // 「今まさに見ているターミナルが鳴ったとき」だけベル通知を抑制する。
  useEffect(() => {
    window.api.reportActiveTerminal(activeId)
  }, [activeId])

  // ベル通知のクリックで、発生元ターミナルのデスクを表示する。
  // 既に閉じられている場合は何もしない。アプリタブ自体の切替は main 側で行う。
  useEffect(() => {
    const unsubscribe = window.api.onActivateTerminal((id) =>
      useWorkspaceStore.getState().setActiveDesk(id)
    )
    return unsubscribe
  }, [])

  return (
    <div className="pane-inner">
      {/* 開閉バー。折りたたんでもこのバーだけは残る。 */}
      <div className="terminal-header">
        <span>Terminal</span>

        {/* 現在開いているファイルを、アクティブなターミナルの入力欄に `@パス` として挿入する。
            改行は付けないため、そのまま claude に渡すかどうかはユーザーが Enter で決める。
            ファイル未オープン時は無効。ヘッダー右側に置く。 */}
        <button
          type="button"
          className="terminal-action-trigger terminal-insert-file"
          onClick={insertActiveFile}
          disabled={!root || !activeFile}
          title={
            activeFile
              ? `@${activeFile.name} をターミナルに挿入（Enter は自分で押す）`
              : 'ファイルを開くと現在のファイルを @ で渡せます'
          }
          aria-label="現在開いているファイルを @ でターミナルに挿入"
        >
          {/* 「@」は claude の `@path` 参照記法そのもの。機能を最も端的に表す。 */}
          <span aria-hidden="true" className="terminal-insert-file-glyph">
            @
          </span>
        </button>

        {/* アクティブな PTY が終了したときだけ再起動ボタンを出す。押すと同じ cwd で起動し直す。 */}
        {root && activeExited && (
          <button
            type="button"
            className="terminal-restart-btn"
            onClick={restartActive}
            title="ターミナルを再起動する"
          >
            ↻ 再起動
          </button>
        )}
        {/* 左右並べ（horizontal）では最小化しても意味が薄く、畳むと復帰できないため
            最小化ボタンを表示しない。上下並べ（vertical）のときだけ出す。 */}
        {layout === 'vertical' && (
          <button
            type="button"
            className={`terminal-toggle${collapsed ? ' collapsed' : ''}${terminalFirst ? ' flipped' : ''}`}
            onClick={onToggle}
            title={collapsed ? 'ターミナルを表示' : 'ターミナルを隠す'}
            aria-label={collapsed ? 'ターミナルを表示' : 'ターミナルを隠す'}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path
                d="M2.5 4.5 L6 8 L9.5 4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      </div>
      {/* 折りたたみ中は本体を display:none で隠す。各 xterm はマウントしたままにして PTY を保持する。 */}
      <div className="terminal-content" style={{ display: collapsed ? 'none' : undefined }}>
        {root ? (
          // すべてのデスクのターミナルをマウントし続け、表示中のものだけ見せる（PTY を保持）。
          // DOM の並びはデスクの並べ替えに連動させず、作成順（num 昇順）で固定する
          // （xterm の DOM を移動させてスクロール位置などが失われるのを避ける）。
          [...desks]
            .sort((a, b) => a.num - b.num)
            .map((d) => (
              <TerminalInstance
                key={d.id}
                id={d.id}
                label={deskLabel(d)}
                active={d.id === activeId}
                collapsed={collapsed}
                setHandle={setHandle}
                onExitedChange={handleExitedChange}
              />
            ))
        ) : (
          <div className="pane-body placeholder">フォルダを開くとターミナルが起動します</div>
        )}
      </div>
    </div>
  )
}

export default TerminalPane

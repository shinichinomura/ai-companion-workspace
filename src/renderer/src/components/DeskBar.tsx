import { useEffect, useRef, useState } from 'react'
import { useWorkspaceStore, isDirty } from '../store/workspace'
import { useTerminalBridge } from '../store/terminalBridge'
import { deskLabel, type Desk } from '../store/desk'

// デスク（エディタ + ターミナルの組）の切り替えバー。
// クリックで切替、ダブルクリックで名前変更、ドラッグで並べ替え、× で閉じる、+ で追加。
function DeskBar(): JSX.Element {
  const root = useWorkspaceStore((s) => s.root)
  const desks = useWorkspaceStore((s) => s.desks)
  const activeId = useWorkspaceStore((s) => s.activeDeskId)
  const exited = useWorkspaceStore((s) => s.exitedDesks)
  const tabs = useWorkspaceStore((s) => s.tabs)
  const files = useWorkspaceStore((s) => s.files)
  const addDesk = useWorkspaceStore((s) => s.addDesk)
  const closeDesk = useWorkspaceStore((s) => s.closeDesk)
  const setActiveDesk = useWorkspaceStore((s) => s.setActiveDesk)
  const renameDesk = useWorkspaceStore((s) => s.renameDesk)
  const moveDesk = useWorkspaceStore((s) => s.moveDesk)
  const focusTerminal = useTerminalBridge((s) => s.actions?.focusTerminal)

  // 未確認（ベルが鳴ったがまだ見ていない）ターミナルの id 集合。真値は main が持ち、push で受け取る。
  // 通知を閉じても、そのデスクを開く（見る）まで印が残る。開いた時点で main が集合から外す。
  const [unreadIds, setUnreadIds] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    const unsubscribe = window.api.onTerminalUnread((ids) => setUnreadIds(new Set(ids)))
    return unsubscribe
  }, [])

  // 名前のインライン編集状態。id は編集中のデスク、value は入力中の文字列。
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null)
  // blur と Enter/Escape が連続して発火しても二重確定しないよう、確定処理は ref の最新値で判定する。
  const renamingRef = useRef(renaming)
  renamingRef.current = renaming

  const commitRename = (): void => {
    const r = renamingRef.current
    if (!r) return
    renameDesk(r.id, r.value)
    setRenaming(null)
  }

  // ドラッグ並べ替え中のデスク id と、挿入位置（タブ間の隙間の番号 0..desks.length）。
  const [dragId, setDragId] = useState<string | null>(null)
  const [gap, setGap] = useState<number | null>(null)
  const endDrag = (): void => {
    setDragId(null)
    setGap(null)
  }
  // 隙間番号を「ドラッグ元を取り除いた後の位置」に直して並べ替える。
  const dropAt = (g: number): void => {
    const from = desks.findIndex((d) => d.id === dragId)
    if (from !== -1) moveDesk(from, g > from ? g - 1 : g)
    endDrag()
  }

  // 閉じると失われるわけではないが、隠れたデスクに未保存の編集があることは分かるようにする。
  const hasDirty = (desk: Desk): boolean =>
    tabs.some((t) => t.deskId === desk.id && t.relPath != null && isDirty(files[t.relPath] ?? null))

  return (
    <div className="desk-bar">
      <div className="desk-tabs" role="tablist" aria-label="デスク">
        {desks.map((d, i) => (
          <div
            key={d.id}
            className={[
              'desk-tab',
              d.id === activeId ? 'active' : '',
              d.id === dragId ? 'dragging' : '',
              dragId !== null && gap === i ? 'drop-before' : '',
              dragId !== null && gap === i + 1 && i === desks.length - 1 ? 'drop-after' : ''
            ]
              .filter(Boolean)
              .join(' ')}
            role="tab"
            aria-selected={d.id === activeId}
            // 名前編集中は入力欄の文字選択を妨げないよう、ドラッグを無効にする。
            draggable={renaming?.id !== d.id}
            onDragStart={(e) => {
              setDragId(d.id)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', deskLabel(d))
            }}
            onDragOver={(e) => {
              if (dragId === null) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              // カーソルがタブの左半分なら手前、右半分なら後ろに挿入する。
              const rect = e.currentTarget.getBoundingClientRect()
              const g = e.clientX < rect.left + rect.width / 2 ? i : i + 1
              if (g !== gap) setGap(g)
            }}
            onDrop={(e) => {
              if (dragId === null || gap === null) return
              e.preventDefault()
              dropAt(gap)
            }}
            onDragEnd={endDrag}
            onClick={() => setActiveDesk(d.id)}
            onDoubleClick={() => {
              // 編集中のタブをさらにダブルクリックしても入力をリセットしない。
              if (renaming?.id !== d.id) setRenaming({ id: d.id, value: d.name ?? '' })
            }}
            title={`${deskLabel(d)}（ダブルクリックで名前を変更）`}
          >
            {/* 未確認（ベルが鳴ったが未表示）のデスクに琥珀色の印を出す。 */}
            {unreadIds.has(d.id) && (
              <span className="desk-tab-attention" aria-hidden="true" title="操作待ちです" />
            )}
            {renaming?.id === d.id ? (
              /* Enter で確定、Escape でキャンセル、フォーカスを外しても確定する。 */
              <input
                className="desk-tab-rename"
                value={renaming.value}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setRenaming({ id: d.id, value: e.target.value })}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  // ターミナル側のショートカット等に食われないよう、編集中のキーはここで止める。
                  e.stopPropagation()
                  // 日本語入力の変換確定の Enter / 取り消しの Escape では確定しない。
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') {
                    commitRename()
                    // 確定したらターミナル本体へフォーカスを返す。
                    focusTerminal?.(d.id)
                  } else if (e.key === 'Escape') {
                    setRenaming(null)
                  }
                }}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                aria-label="デスク名を編集"
                placeholder={`デスク ${d.num}`}
              />
            ) : (
              <span className="desk-tab-label">
                {/* シェルが終了しているデスクは印を付けて分かるようにする。 */}
                {exited[d.id] ? '○ ' : ''}
                {deskLabel(d)}
              </span>
            )}
            {hasDirty(d) && (
              <span className="dirty-indicator" title="未保存の変更があります">
                ●
              </span>
            )}
            {desks.length > 1 && (
              <button
                type="button"
                className="desk-tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  closeDesk(d.id)
                }}
                title="このデスクを閉じる（ターミナルも終了します）"
                aria-label="このデスクを閉じる"
              >
                ×
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="desk-tab-add"
          onClick={addDesk}
          disabled={!root}
          title="デスクを追加"
          aria-label="デスクを追加"
        >
          +
        </button>
      </div>
    </div>
  )
}

export default DeskBar

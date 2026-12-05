// デスク = エディタ（開いているファイル群）とターミナル 1 つの組。
// 1 つのプロジェクトタブ内に複数持て、切り替えるとエディタとターミナルがまとめて入れ替わる。
// ここには型と保存形式（localStorage）だけを置き、状態の操作は store/workspace.ts が持つ。

export interface Desk {
  // ターミナル（PTY）の識別子を兼ねる。main 側の会話再開情報もこの id で引くため、
  // 旧ターミナルサブタブの id（t1, t2, …）と同じ形式を保つ。
  id: string
  // 表示用の連番。閉じても再利用せず、表示番号を安定させる。
  num: number
  // ユーザーが付けた任意の名前。未設定なら連番を表示する。
  name?: string
}

// 保存する 1 デスク分。開いていたファイルも一緒に持つ。
export interface SavedDesk extends Desk {
  // エディタのタブ順の relPath（空タブは含めない）。
  paths: string[]
  // アクティブだったタブの relPath。
  active: string | null
}

export interface SavedDesks {
  // デスク連番の現在値。
  counter: number
  activeId: string
  desks: SavedDesk[]
}

// 画面やベル通知に出すデスクの表示名。
export function deskLabel(desk: Desk): string {
  return desk.name ?? `デスク ${desk.num}`
}

export function makeDesk(num: number): Desk {
  return { id: `t${num}`, num }
}

// 全プロジェクトタブが localStorage を共有するため root ごとに分ける。
function desksKey(root: string): string {
  return `desks:${root}`
}

function readJson(key: string): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(key)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function isDesk(value: unknown): value is Desk & Record<string, unknown> {
  const d = value as Partial<Desk> | null
  return (
    typeof d?.id === 'string' &&
    typeof d.num === 'number' &&
    (d.name === undefined || typeof d.name === 'string')
  )
}

function toPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string') : []
}

function toActive(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

// 読み込んだ内容の連番とアクティブ id を整合させる。デスクが 1 つも無ければ null。
function normalize(counter: unknown, activeId: unknown, desks: SavedDesk[]): SavedDesks | null {
  if (desks.length === 0) return null
  const maxNum = Math.max(...desks.map((d) => d.num))
  return {
    counter: typeof counter === 'number' ? Math.max(counter, maxNum) : maxNum,
    activeId: desks.find((d) => d.id === activeId)?.id ?? desks[0].id,
    desks
  }
}

// デスク導入前の保存内容（ターミナルのサブタブ構成 + エディタのタブ構成）から組み立てる。
// 旧サブタブはそのままデスクになり、開いていたファイルは表示中だったデスクに引き継ぐ。
// 旧キーは消さずに残す（旧版に戻しても前の状態で開けるように）。
function loadLegacy(root: string): SavedDesks | null {
  const terminal = readJson(`terminal-layout:${root}`)
  const editor = readJson(`editor-session:${root}`)
  if (!terminal && !editor) return null

  const oldTabs = Array.isArray(terminal?.tabs) ? terminal.tabs.filter(isDesk) : []
  const bases: Desk[] = oldTabs.length > 0 ? oldTabs : [makeDesk(1)]
  const activeId = bases.find((d) => d.id === terminal?.activeId)?.id ?? bases[0].id
  return normalize(
    terminal?.counter,
    activeId,
    bases.map(({ id, num, name }) => ({
      id,
      num,
      name,
      paths: id === activeId ? toPaths(editor?.paths) : [],
      active: id === activeId ? toActive(editor?.active) : null
    }))
  )
}

// 保存済みのデスク構成を読む。無い・壊れている場合は null。
export function loadDesks(root: string): SavedDesks | null {
  const saved = readJson(desksKey(root))
  if (!saved || !Array.isArray(saved.desks)) return loadLegacy(root)
  const desks = saved.desks.filter(isDesk).map((d) => ({
    id: d.id,
    num: d.num,
    name: d.name,
    paths: toPaths(d.paths),
    active: toActive(d.active)
  }))
  return normalize(saved.counter, saved.activeId, desks)
}

export function saveDesks(root: string, saved: SavedDesks): void {
  try {
    localStorage.setItem(desksKey(root), JSON.stringify(saved))
  } catch {
    // 保存できなくても動作には影響しない。
  }
}

import { create } from 'zustand'

// renderer 内の別コンポーネント（ファイルエクスプローラーの右クリックメニューやデスクバーなど）から
// 統合ターミナルを操作するためのブリッジ。
//
// これらは TerminalPane と直接は繋がらないため、TerminalPane がマウント時に操作関数をここへ登録し、
// 呼び出し側はそれを購読して使う。実体（端末の解決・エスケープ・改行を付けない等）は TerminalPane 側に置く。
// null のときはターミナル未初期化で、呼び出し側はボタンを無効化・no-op にする。
interface TerminalActions {
  // 指定パスを、表示中のターミナルの入力欄に `@パス ` として挿入する。
  // isDirectory=true のフォルダは claude の慣習に合わせ末尾に `/` を付ける。
  insertMention: (relPath: string, isDirectory: boolean) => void
  // 指定デスクのターミナルにフォーカスする。
  focusTerminal: (deskId: string) => void
}

interface TerminalBridge {
  actions: TerminalActions | null
  register: (actions: TerminalActions | null) => void
}

export const useTerminalBridge = create<TerminalBridge>((set) => ({
  actions: null,
  register: (actions) => set({ actions })
}))

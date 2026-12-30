/**
 * Any file opens in the same viewer over the page, wherever it is named: a desk's folder, a message, a
 * record, a result. `FileViewer`, mounted once, listens.
 */
export type FileTarget =
  | { space: string; file: string }
  /** Something sent in a conversation; `thread` lets the others in it open it. */
  | { upload: string; thread?: string; name: string; mime: string }
  /** Something Ebox made in a conversation. */
  | { asset: number; thread: string; name: string; mime?: string }

export const OPEN_FILE = 'ebox-open-file'
export const openFile = (target: FileTarget) => void window.dispatchEvent(new CustomEvent(OPEN_FILE, { detail: target }))

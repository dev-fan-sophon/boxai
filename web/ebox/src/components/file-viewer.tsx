import { DownloadSimple } from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, assetUrl, attachmentUrl, fileUrlTo, spaceApi } from '../api'
import type { Me, SpaceDetail, SpaceFile } from '../api'
import { OPEN_FILE } from '../open-file'
import type { FileTarget } from '../open-file'
import { message, SPACE_CHANGED } from './box'
import { fileType, TypeTile } from './file-kinds'
import { FilePreview, usePreview } from './file-preview'
import { FileSheet } from './file-sheet'
import { toast } from './liquid-glass/glass-toast'
import { Sheet } from './sheet'

type DeskTarget = Extract<FileTarget, { space: string }>

function DeskFile(props: { target: DeskTarget; me: Me; model: string; onShow: (id: string) => void; onClose: () => void; onOpenThread: (id: string) => void; onRules: () => void }) {
  const { t } = useTranslation()
  const { space: spaceId, file: fileId } = props.target
  const { onClose } = props
  const [state, setState] = useState<{ space: SpaceDetail; files: SpaceFile[]; file: SpaceFile; latest?: SpaceFile } | null>(null)
  const load = useCallback(async () => {
    try {
      const [space, files] = await Promise.all([spaceApi.get(spaceId), spaceApi.files(spaceId)])
      const current = files.find((file) => file.id === fileId)
      if (current) return setState({ space, files, file: current })
      // The folder lists each file's newest version; a task or an answer may name an earlier one.
      const versions = await spaceApi.versions(spaceId, fileId)
      const file = versions.find((item) => item.id === fileId)
      if (!file) throw new Error('file not found')
      setState({ space, files, file, latest: versions[0]!.id === file.id ? undefined : versions[0] })
    } catch (error) {
      toast.error(t(message(error)))
      onClose()
    }
  }, [spaceId, fileId, onClose, t])
  useEffect(() => void load(), [load])
  // Ebox reads a new file in the background: its summary shows as soon as it is there.
  const reading = state?.file.status === 'processing' || state?.file.summary_state === 'reading'
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(() => void load(), 4000)
    return () => clearInterval(timer)
  }, [reading, load])
  useEffect(() => {
    const reload = () => void load()
    window.addEventListener(SPACE_CHANGED, reload)
    return () => window.removeEventListener(SPACE_CHANGED, reload)
  }, [load])
  if (!state) return null
  return (
    <FileSheet
      space={state.space}
      file={state.file}
      files={state.files}
      latest={state.latest}
      model={props.model}
      owner={state.space.role !== 'viewer' && (state.file.uploaded_by === props.me.id || state.space.can_manage)}
      onClose={onClose}
      onChanged={(next) => next && props.onShow(next)}
      onOpenThread={props.onOpenThread}
      onRules={props.me.workspace?.role === 'admin' ? props.onRules : undefined}
    />
  )
}

/** A file in a conversation, not on a desk: only to look at and download. */
function SentFile(props: { target: Exclude<FileTarget, DeskTarget>; onClose: () => void }) {
  const { t } = useTranslation()
  const { target } = props
  const url = 'asset' in target ? assetUrl(target.thread, target.asset) : attachmentUrl(target.upload, target.thread)
  const preview = usePreview(url, () => ('asset' in target ? api.assetPreview(target.thread, target.asset) : api.uploadPreview(target.upload, target.thread)))
  return (
    <Sheet label={target.name} onClose={props.onClose} full>
      <div className='grid grid-cols-[minmax(0,1fr)] gap-4 px-5 pb-6'>
        <header className='flex items-center gap-3 pr-10'>
          <TypeTile name={target.name} picture={fileType(target.name) === 'image' ? url : undefined} />
          <h2 className='min-w-0 flex-1 text-[16px] font-semibold text-neutral-950 [overflow-wrap:anywhere]'>{target.name}</h2>
          <a href={fileUrlTo('download', url)} download={target.name} className='t-press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-ink/[0.1] px-3 text-[13px] font-medium text-neutral-800 hover:bg-ink/[0.03]'>
            <DownloadSimple size={14} />
            {t('Download')}
          </a>
        </header>
        <FilePreview name={target.name} url={url} preview={preview} />
      </div>
    </Sheet>
  )
}

/** Mounted once: shows whatever file `openFile` asks for, over any page. */
export function FileViewer(props: { me: Me; model: string; onOpenThread: (id: string) => void; onRules: () => void }) {
  const [target, setTarget] = useState<FileTarget | null>(null)
  const close = useCallback(() => setTarget(null), [])
  useEffect(() => {
    const open = (event: Event) => setTarget((event as CustomEvent<FileTarget>).detail)
    window.addEventListener(OPEN_FILE, open)
    return () => window.removeEventListener(OPEN_FILE, open)
  }, [])
  if (!target) return null
  // Another version of the same file replaces what is shown without closing the panel.
  return 'space' in target ? <DeskFile key={target.space} target={target} me={props.me} model={props.model} onShow={(file) => setTarget({ space: target.space, file })} onClose={close} onOpenThread={props.onOpenThread} onRules={props.onRules} /> : <SentFile target={target} onClose={close} />
}

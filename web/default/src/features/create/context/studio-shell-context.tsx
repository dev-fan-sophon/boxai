import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react'

export type StudioAudioTrack = {
  src: string
  title: string
  model?: string
  runId?: number
  playbackNonce: number
}

type StudioShellContextValue = {
  projectsOpen: boolean
  setProjectsOpen: (open: boolean) => void
  apiOpen: boolean
  setApiOpen: (open: boolean) => void
  shortcutsOpen: boolean
  setShortcutsOpen: (open: boolean) => void
  activeAudioTrack: StudioAudioTrack | null
  playAudioTrack: (track: Omit<StudioAudioTrack, 'playbackNonce'>) => void
  stopAudioTrack: () => void
}

const StudioShellContext = createContext<StudioShellContextValue | null>(null)

export function StudioShellProvider(props: { children: React.ReactNode }) {
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [apiOpen, setApiOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [activeAudioTrack, setActiveAudioTrack] =
    useState<StudioAudioTrack | null>(null)

  const playAudioTrack = useCallback(
    (track: Omit<StudioAudioTrack, 'playbackNonce'>) => {
      setActiveAudioTrack({
        ...track,
        playbackNonce: Date.now(),
      })
    },
    []
  )

  const stopAudioTrack = useCallback(() => {
    setActiveAudioTrack(null)
  }, [])

  const value = useMemo(
    () => ({
      projectsOpen,
      setProjectsOpen,
      apiOpen,
      setApiOpen,
      shortcutsOpen,
      setShortcutsOpen,
      activeAudioTrack,
      playAudioTrack,
      stopAudioTrack,
    }),
    [
      activeAudioTrack,
      apiOpen,
      playAudioTrack,
      projectsOpen,
      shortcutsOpen,
      stopAudioTrack,
    ]
  )

  return (
    <StudioShellContext.Provider value={value}>
      {props.children}
    </StudioShellContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useStudioShell() {
  return useContext(StudioShellContext)
}

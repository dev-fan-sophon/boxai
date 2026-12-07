import {
  AudioLines,
  FolderOpen,
  ImageIcon,
  Network,
  Video,
  type IconComponent,
} from '@/components/icons'

export type CreateTool = 'image' | 'video' | 'audio'

export const CREATE_TOOLS: CreateTool[] = ['image', 'video', 'audio']

export function isCreateTool(value: unknown): value is CreateTool {
  return value === 'image' || value === 'video' || value === 'audio'
}

/** Navigation entries of the studio; labels are English i18n keys. */
export const CREATE_NAV: Array<{
  id: CreateTool | 'canvas' | 'library'
  labelKey: string
  descriptionKey: string
  Icon: IconComponent
}> = [
  {
    id: 'image',
    labelKey: 'Image',
    descriptionKey: 'Generate and edit images',
    Icon: ImageIcon,
  },
  {
    id: 'video',
    labelKey: 'Video',
    descriptionKey: 'Text, frames and storyboards to video',
    Icon: Video,
  },
  {
    id: 'audio',
    labelKey: 'Audio',
    descriptionKey: 'Speech, sound effects, music, transcripts and voice tools',
    Icon: AudioLines,
  },
  {
    id: 'canvas',
    labelKey: 'Canvas',
    descriptionKey: 'Visual node workflows across models',
    Icon: Network,
  },
  {
    id: 'library',
    labelKey: 'Library',
    descriptionKey: 'Everything you have created',
    Icon: FolderOpen,
  },
]

/** Upper bound of scenes in one storyboard; each scene is one billed video. */
export const MAX_STORYBOARD_SCENES = 12

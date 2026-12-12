import { nameColor } from './name-color'

/** A person's initial on their own color, the same color their name has in conversations. */
export function Avatar(props: { id: number; name: string; size?: 'xs' | 'sm' | 'md'; ring?: boolean }) {
  const size = props.size === 'md' ? 'size-8 text-[13px]' : props.size === 'xs' ? 'size-5 text-[10px]' : 'size-6 text-[11px]'
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${size} ${props.ring === false ? '' : 'ring-2 ring-surface'}`}
      style={{ background: nameColor(props.id) }}
      title={props.name}
    >
      {Array.from(props.name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  )
}

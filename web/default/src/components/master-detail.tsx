import { useEffect, useRef, useState, type ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * The admin workspace layout shared by channels, model routing and models: a
 * searchable list on the left and the selected item's full controls on the
 * right. Below `lg` only one pane shows; `showDetail` picks which.
 */
export function MasterDetail(props: {
  list: ReactNode
  detail: ReactNode
  showDetail: boolean
}) {
  return (
    <div className='grid h-full min-h-0 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]'>
      <aside
        className={cn(
          'bg-card ring-border flex min-h-0 flex-col overflow-hidden rounded-2xl ring-1',
          props.showDetail && 'max-lg:hidden'
        )}
      >
        {props.list}
      </aside>
      <section
        className={cn(
          'min-h-0 min-w-0 overflow-hidden',
          !props.showDetail && 'max-lg:hidden'
        )}
      >
        {props.detail}
      </section>
    </div>
  )
}

/** The list pane: a fixed toolbar (search, filters) above scrolling items. */
export function MasterList(props: {
  toolbar: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <>
      <div className='flex shrink-0 flex-col gap-2 border-b p-3'>
        {props.toolbar}
      </div>
      <ul className='min-h-0 flex-1 overflow-y-auto p-1.5'>{props.children}</ul>
      {props.footer && (
        <div className='text-muted-foreground shrink-0 border-t px-3 py-2 text-xs'>
          {props.footer}
        </div>
      )}
    </>
  )
}

export function MasterListItem(props: {
  selected: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <li>
      <button
        type='button'
        aria-current={props.selected ? 'true' : undefined}
        onClick={props.onSelect}
        className={cn(
          'hover:bg-muted/60 focus-visible:ring-ring/50 flex w-full min-w-0 flex-col gap-1 rounded-xl px-3 py-2.5 text-start transition-colors focus-visible:ring-2 focus-visible:outline-none',
          props.selected && 'bg-muted hover:bg-muted'
        )}
      >
        {props.children}
      </button>
    </li>
  )
}

export type DetailSectionItem = { id: string; title: string; hidden?: boolean }

/**
 * The detail pane: a header, a sticky section nav, and every section stacked
 * in one scroll area. The nav follows the scroll position.
 */
export function DetailPane(props: {
  header: ReactNode
  sections: DetailSectionItem[]
  children: ReactNode
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const visible = props.sections.filter((section) => !section.hidden)
  const [active, setActive] = useState(visible[0]?.id)
  const sectionKey = visible.map((section) => section.id).join(',')

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const update = () => {
      // A section is current once its title passes under the sticky header.
      const top =
        root.getBoundingClientRect().top +
        (headerRef.current?.offsetHeight ?? 0) +
        48
      let current = visible[0]?.id
      for (const section of visible) {
        const element = root.querySelector<HTMLElement>(
          `[data-section="${section.id}"]`
        )
        if (element && element.getBoundingClientRect().top <= top) {
          current = section.id
        }
      }
      // The last sections may be too short to reach the header.
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) {
        current = visible.at(-1)?.id ?? current
      }
      setActive(current)
    }
    update()
    root.addEventListener('scroll', update, { passive: true })
    return () => root.removeEventListener('scroll', update)
    // The section list is compared by its IDs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKey])

  const jump = (id: string) => {
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-section="${id}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div
      ref={scrollRef}
      className='bg-card ring-border h-full overflow-y-auto rounded-2xl ring-1'
    >
      <div
        ref={headerRef}
        className='bg-card/95 sticky top-0 z-20 border-b backdrop-blur'
      >
        <div className='px-4 pt-4 pb-3 sm:px-5'>{props.header}</div>
        {visible.length > 1 && (
          <nav className='flex gap-1 overflow-x-auto px-3 pb-2 sm:px-4'>
            {visible.map((section) => (
              <button
                key={section.id}
                type='button'
                onClick={() => jump(section.id)}
                className={cn(
                  'text-muted-foreground hover:text-foreground shrink-0 rounded-lg px-2.5 py-1 text-sm font-medium transition-colors',
                  active === section.id && 'bg-muted text-foreground'
                )}
              >
                {section.title}
              </button>
            ))}
          </nav>
        )}
      </div>
      <div className='flex flex-col gap-6 p-4 sm:p-5'>{props.children}</div>
    </div>
  )
}

/** One titled block of the detail pane, addressed by the section nav. */
export function DetailSection(props: {
  id: string
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section data-section={props.id} className='scroll-mt-36'>
      <div className='mb-3 flex flex-wrap items-end justify-between gap-2'>
        <div className='min-w-0'>
          <h3 className='text-base font-semibold'>{props.title}</h3>
          {props.description && (
            <p className='text-muted-foreground text-xs'>{props.description}</p>
          )}
        </div>
        {props.actions && (
          <div className='flex flex-wrap items-center gap-2'>
            {props.actions}
          </div>
        )}
      </div>
      {props.children}
    </section>
  )
}

/** Shown in the detail pane when nothing is selected. */
export function DetailEmpty(props: { children: ReactNode }) {
  return (
    <div className='bg-card ring-border text-muted-foreground flex h-full items-center justify-center rounded-2xl p-8 text-center text-sm ring-1'>
      {props.children}
    </div>
  )
}

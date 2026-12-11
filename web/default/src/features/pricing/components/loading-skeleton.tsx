import { Skeleton } from '@/components/ui/skeleton'

const ROW_SKELETON_IDS = [
  'r1',
  'r2',
  'r3',
  'r4',
  'r5',
  'r6',
  'r7',
  'r8',
  'r9',
  'r10',
] as const

const PILL_SKELETON_IDS = ['p1', 'p2', 'p3', 'p4', 'p5'] as const

/** Placeholder for the toolbar and the comparison list while prices load. */
export function LoadingSkeleton() {
  return (
    <div className='space-y-5'>
      <div className='space-y-2'>
        <Skeleton className='h-8 w-56' />
        <Skeleton className='h-4 w-full max-w-md' />
      </div>
      <div className='flex flex-col gap-2 sm:flex-row'>
        <Skeleton className='h-8 flex-1' />
        <Skeleton className='h-8 w-60' />
      </div>
      <div className='flex gap-2 overflow-hidden'>
        {PILL_SKELETON_IDS.map((id) => (
          <Skeleton key={id} className='h-7 w-20 shrink-0 rounded-full' />
        ))}
      </div>
      <div className='ring-border divide-border/70 divide-y overflow-hidden rounded-2xl ring-1'>
        {ROW_SKELETON_IDS.map((id) => (
          <div key={id} className='flex items-center gap-3 px-4 py-3'>
            <Skeleton className='size-8 shrink-0 rounded-lg' />
            <div className='min-w-0 flex-1 space-y-1.5'>
              <Skeleton className='h-4 w-40 max-w-full' />
              <Skeleton className='h-3 w-56 max-w-full' />
            </div>
            <Skeleton className='hidden h-4 w-40 lg:block' />
            <Skeleton className='hidden h-4 w-24 sm:block' />
            <Skeleton className='hidden h-4 w-24 sm:block' />
            <Skeleton className='h-4 w-10' />
          </div>
        ))}
      </div>
    </div>
  )
}

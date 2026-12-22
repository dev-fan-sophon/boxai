import { useLayoutEffect, useRef, useState } from 'react'

import { formatAmount } from '../format'

type Slot = { char: string; old?: string; changed: boolean }

/**
 * A number that changes quietly (transitions.dev number subtle change): only
 * the digits that changed cross-fade, rising when the value grows and falling
 * when it shrinks. The first render and reduced motion show it at rest.
 */
export function SubtleNumber(props: { value: number; format?: (value: number) => string; className?: string }) {
  const format = props.format ?? formatAmount
  const text = format(props.value)
  const previous = useRef<{ value: number; text: string } | null>(null)
  const [state, setState] = useState<{ slots: Slot[]; dir: 1 | -1; key: number }>(() => ({
    slots: [...text].map((char) => ({ char, changed: false })),
    dir: 1,
    key: 0,
  }))

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { value: props.value, text }
    if (!before || before.text === text) {
      if (!before) setState((current) => ({ ...current, slots: [...text].map((char) => ({ char, changed: false })) }))
      return
    }
    const sameLength = before.text.length === text.length
    setState((current) => ({
      dir: props.value >= before.value ? 1 : -1,
      key: current.key + 1,
      slots: [...text].map((char, index) =>
        sameLength && before.text[index] === char ? { char, changed: false } : { char, old: sameLength ? before.text[index] : undefined, changed: true }
      ),
    }))
  }, [props.value, text])

  return (
    <span
      key={state.key}
      aria-label={text}
      className={`t-subtle-number ${state.key > 0 ? 'is-animating' : ''} ${props.className ?? ''}`}
      style={{ ['--subtle-dir' as string]: state.dir }}
    >
      {state.slots.map((slot, index) =>
        slot.changed ? (
          <span key={index} className='t-subtle-slot' aria-hidden>
            {slot.old !== undefined && <span className='t-subtle-old'>{slot.old}</span>}
            <span className='t-subtle-new'>{slot.char}</span>
          </span>
        ) : (
          <span key={index} aria-hidden>
            {slot.char}
          </span>
        )
      )}
    </span>
  )
}

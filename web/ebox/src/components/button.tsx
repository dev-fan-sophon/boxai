import type { ButtonHTMLAttributes } from 'react'

/**
 * A flat button for controls inside content, such as an artifact card's
 * answers. Liquid glass refracts what lies behind it, so it stays on the
 * floating chrome (composer, header); on a plain card it reads as a heavy
 * grey pill.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary'; size?: 'sm' | 'md' }) {
  const look =
    variant === 'primary'
      ? 'bg-[#0a7cff] text-white hover:bg-[#0068e0] active:bg-[#005ccc]'
      : 'border border-ink/[0.1] bg-surface text-neutral-800 hover:bg-ink/[0.03] active:bg-ink/[0.06]'
  const scale = size === 'sm' ? 'min-h-8 px-3 text-[13px]' : 'min-h-10 px-4 text-[14px]'
  return (
    <button
      type='button'
      {...props}
      className={`inline-flex items-center justify-center rounded-xl font-medium transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] disabled:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7cff] disabled:opacity-50 ${look} ${scale} ${className}`}
    />
  )
}

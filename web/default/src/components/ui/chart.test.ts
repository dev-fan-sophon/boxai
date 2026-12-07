import { describe, expect, it } from 'vitest'

import { buildChartStyleCss } from './chart'

describe('buildChartStyleCss', () => {
  it('emits custom properties for valid keys and CSS colors', () => {
    const css = buildChartStyleCss('chart-r1', {
      tokens: { label: 'Tokens', color: 'hsl(var(--chart-1))' },
      latency: { label: 'Latency', color: '#3b82f6' },
      cache: {
        label: 'Cache',
        theme: {
          light: 'oklch(0.6 0.2 240)',
          dark: 'oklch(0.75 0.18 240)',
        },
      },
    })

    expect(css).toContain('[data-chart=chart-r1]')
    expect(css).toContain('--color-tokens: hsl(var(--chart-1));')
    expect(css).toContain('--color-latency: #3b82f6;')
    expect(css).toContain('--color-cache: oklch(0.6 0.2 240);')
    expect(css).toContain('.dark [data-chart=chart-r1]')
    expect(css).toContain('--color-cache: oklch(0.75 0.18 240);')
  })

  it('rejects malicious style injection in id, keys, or colors', () => {
    expect(
      buildChartStyleCss('bad"</style><script>alert(1)</script>', {
        a: { color: '#000' },
      })
    ).toBe('')

    const css = buildChartStyleCss('chart-safe', {
      'bad}</style><img src=x onerror=alert(1)>': { color: '#000' },
      badColor: { color: 'red;</style><img src=x onerror=alert(1)>' },
      badUrl: { color: 'url(https://evil.test/track.svg)' },
      goodKey: { color: '#10b981' },
    })

    expect(css).not.toContain('</style>')
    expect(css).not.toContain('onerror')
    expect(css).not.toContain('evil.test')
    expect(css).toContain('--color-goodKey: #10b981;')

    expect(
      buildChartStyleCss('chart-only-bad', {
        'bad;key': { color: '#000' },
        x: { color: 'url(https://evil.test)' },
      })
    ).toBe('')
  })
})

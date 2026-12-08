import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Check, Code2, Copy, Terminal } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useApiInfo } from '@/features/dashboard/hooks/use-status-data'

async function copyTextToClipboard(value: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value)
      return true
    } catch {
      /* fall through to legacy fallback */
    }
  }
  if (typeof document === 'undefined') return false
  const textarea = document.createElement('textarea')
  textarea.value = value
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  document.body.removeChild(textarea)
  return copied
}

export function QuickConnectCard() {
  const { t } = useTranslation()
  const { items: apiInfoItems } = useApiInfo()
  const [open, setOpen] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const fallbackOrigin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'https://you-box.com'
  const baseUrl =
    apiInfoItems[0]?.url?.trim().replace(/\/+$/, '') || fallbackOrigin

  const handleCopy = async (id: string, value: string) => {
    const ok = await copyTextToClipboard(value)
    if (!ok) {
      toast.error(t('Failed to copy'))
      return
    }
    setCopiedId(id)
    toast.success(t('Copied to clipboard'))
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev))
    }, 1800)
  }

  const snippets = [
    {
      id: 'curl',
      label: 'cURL',
      code: [
        `curl ${baseUrl}/v1/chat/completions \\`,
        '  -H "Authorization: Bearer YOUR_API_KEY" \\',
        '  -H "Content-Type: application/json" \\',
        '  -d \'{"model":"gpt-4o","messages":[{"role":"user","content":"Hello"}]}\'',
      ].join('\n'),
    },
    {
      id: 'openai',
      label: 'OpenAI SDK',
      code: [
        "import OpenAI from 'openai'",
        '',
        'const client = new OpenAI({',
        '  apiKey: process.env.OPENAI_API_KEY,',
        `  baseURL: '${baseUrl}/v1',`,
        '})',
      ].join('\n'),
    },
    {
      id: 'claude',
      label: 'Claude',
      code: [
        "import Anthropic from '@anthropic-ai/sdk'",
        '',
        'const client = new Anthropic({',
        '  apiKey: process.env.ANTHROPIC_API_KEY,',
        `  baseURL: '${baseUrl}',`,
        '})',
      ].join('\n'),
    },
    {
      id: 'gemini',
      label: 'Gemini',
      code: [
        `curl "${baseUrl}/v1beta/models/gemini-2.5-flash:generateContent" \\`,
        '  -H "x-goog-api-key: YOUR_API_KEY" \\',
        '  -H "Content-Type: application/json" \\',
        '  -d \'{"contents":[{"parts":[{"text":"Hello"}]}]}\'',
      ].join('\n'),
    },
  ] as const

  return (
    <>
      <section className='bg-card ring-border flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2 ring-1 sm:px-4'>
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          <span className='bg-muted/60 text-foreground inline-flex size-7 shrink-0 items-center justify-center rounded-lg'>
            <Terminal className='size-3.5' aria-hidden='true' />
          </span>
          <span className='text-xs font-semibold sm:text-sm'>
            {t('Quick connect')}
          </span>
          <code
            className='bg-muted/60 text-muted-foreground max-w-full truncate rounded-md px-2 py-0.5 font-mono text-xs'
            title={baseUrl}
          >
            {baseUrl}
          </code>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-7 px-2 text-xs'
            onClick={() => void handleCopy('base-url', baseUrl)}
            aria-label={t('Copy endpoint URL')}
          >
            {copiedId === 'base-url' ? (
              <Check className='text-success size-3.5' />
            ) : (
              <Copy className='size-3.5' />
            )}
            <span>{t('Copy')}</span>
          </Button>
        </div>

        <Button
          type='button'
          variant='outline'
          size='sm'
          className='h-7 gap-1.5 px-2.5 text-xs'
          onClick={() => setOpen(true)}
        >
          <Code2 className='size-3.5' aria-hidden='true' />
          <span>{t('Code examples')}</span>
        </Button>
      </section>

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('Quick connect')}
        description={t('Use your API key with any OpenAI-compatible SDK.')}
        contentClassName='sm:max-w-2xl'
        contentHeight='auto'
      >
        <Tabs defaultValue='curl'>
          <TabsList className='w-max justify-start'>
            {snippets.map((snippet) => (
              <TabsTrigger key={snippet.id} value={snippet.id}>
                {snippet.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {snippets.map((snippet) => (
            <TabsContent key={snippet.id} value={snippet.id} className='mt-3'>
              <div className='relative'>
                <pre className='bg-muted/50 overflow-x-auto rounded-lg p-3 pe-16 font-mono text-xs leading-relaxed'>
                  <code>{snippet.code}</code>
                </pre>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='bg-background/90 absolute top-2 right-2 h-7 px-2 text-xs'
                  onClick={() => void handleCopy(snippet.id, snippet.code)}
                >
                  {copiedId === snippet.id ? (
                    <Check className='text-success size-3.5' />
                  ) : (
                    <Copy className='size-3.5' />
                  )}
                  <span>{t('Copy')}</span>
                </Button>
              </div>
            </TabsContent>
          ))}
        </Tabs>
      </Dialog>
    </>
  )
}

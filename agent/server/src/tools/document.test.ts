import assert from 'node:assert/strict'
import { test } from 'node:test'

import { extractDocumentCode } from './document.ts'

test('the last python block wins over earlier and untagged blocks', () => {
  const reply = [
    'Plan:',
    '```',
    'untagged',
    '```',
    '```python',
    'first = 1',
    '```',
    '```py',
    "open('/workspace/out/report.pdf', 'wb')",
    '```',
  ].join('\n')
  assert.equal(extractDocumentCode(reply), "open('/workspace/out/report.pdf', 'wb')")
})

test('an untagged block is used when no python block exists', () => {
  assert.equal(extractDocumentCode('```\nprint(1)\n```\n```bash\nls\n```'), 'print(1)')
})

test('bare text counts only when it looks like a build script', () => {
  assert.equal(extractDocumentCode('Here is your file.'), '')
  const bare = "import docx\ndoc.save('/workspace/out/a.docx')"
  assert.equal(extractDocumentCode(bare), bare)
})

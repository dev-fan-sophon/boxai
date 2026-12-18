import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('internal health reports only workspace counters and quota-bearing versions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ebox-health-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  Object.assign(process.env, {
    EBOX_DATA_DIR: dir, EBOX_HOST: '127.0.0.1', EBOX_DEMO_CODE: '', EBOX_DEV_USER_ID: '', INTERNAL_SERVICE_SECRET: 'test-only',
  })
  const { workspaceHealth } = await import('./workspace-health.ts')
  const { migrateSpaceIndex } = await import('./space-files.ts')
  const { db } = await import('./store.ts')
  migrateSpaceIndex()
  t.after(() => db().close())
  db().exec(`
    INSERT INTO spaces(id, workspace_id, name, created_by, created_at, updated_at, archived) VALUES
      ('a',7,'private',1,0,0,0), ('b',7,'archived',1,0,0,1), ('c',8,'other',1,0,0,0);
    INSERT INTO threads(id, user_id, title, model, status, space_id, created_at, updated_at, deleted) VALUES
      ('1',1,'private','m','running','a',0,0,0), ('2',1,'private','m','error','a',0,0,0),
      ('3',1,'private','m','running',NULL,0,0,0), ('4',1,'private','m','running','c',0,0,0),
      ('5',1,'private','m','running','a',0,0,1);
    INSERT INTO attachments(id,user_id,asset_id,name,mime,size,status,created_at) VALUES
      ('x',1,1,'private','text/plain',10,'failed',0), ('y',1,2,'private','text/plain',21,'processing',0);
    INSERT INTO space_files(id,space_id,workspace_id,path,attachment_id,uploaded_by,uploader_name,created_at,current,deleted) VALUES
      ('1','a',7,'secret','x',1,'private',0,0,0), ('2','a',7,'secret','y',1,'private',0,1,0),
      ('3','b',7,'secret','x',1,'private',0,1,0), ('4','c',8,'secret','x',1,'private',0,1,0),
      ('5','a',7,'deleted','x',1,'private',0,1,1);
  `)
  const path = '/internal/workspaces/7/health'
  const headers = { 'X-BoxAI-Internal-Secret': 'test-only' }
  assert.equal((await workspaceHealth.request(path)).status, 404)
  assert.equal((await workspaceHealth.request(path, { headers: { 'X-BoxAI-Internal-Secret': 'incorrect' } })).status, 404)
  assert.equal((await workspaceHealth.request(`/ebox-api${path}`, { headers })).status, 404)
  const response = await workspaceHealth.request(path, { headers })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    active_spaces: 1, archived_spaces: 1, threads: 2, running_threads: 1, error_threads: 1,
    current_files: 2, file_versions: 3, processing_files: 1, failed_files: 1,
    storage_used_bytes: 41, storage_limit_bytes: 5368709120,
  })
})

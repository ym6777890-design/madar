import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

// the app uses extensionless imports (bundler resolution)
register('data:text/javascript,export async function resolve(s,c,n){try{return await n(s,c)}catch(e){if(s.startsWith("."))return n(s+".ts",c);throw e}}')
const db = await import('../src/recorder/db.ts')
const sync = await import('../src/recorder/sync.ts')

const rec = (id, extra = {}) => ({
  id, ownerId: 'u1', groupId: null, subjectId: null, title: id, language: 'auto', recordedAt: new Date().toISOString(),
  durationMs: 0, sizeBytes: 0, mimeType: 'audio/webm', permissionAt: 'x', cloudConsentAt: 'y', state: 'saved',
  parts: [{ idx: 0, offsetMs: 0, durationMs: 5000, size: 3 }, { idx: 1, offsetMs: 5000, durationMs: 5000, size: 3 }], ...extra,
})
const seed = async (r) => {
  await db.saveRecording(r)
  for (const p of r.parts) await db.addChunk(r.id, p.idx, 0, 5000, new Uint8Array([1, 2, 3]).buffer)
}
const fake = (over = {}) => {
  const calls = { uploads: [], enqueue: 0 }
  return { calls, backend: {
    createRecording: async () => {}, uploadPart: async (path) => { calls.uploads.push(path) }, addPart: async () => {},
    enqueue: async () => { calls.enqueue++ }, process: async () => 'ok', status: async (ids) => ids.map((id) => ({ id, status: 'done' })), ...over,
  } }
}

test('a recording interrupted mid-way is rebuilt from the saved chunks', async () => {
  await db.saveRecording(rec('crash', { state: 'recording', parts: [] }))
  await db.addChunk('crash', 0, 0, 5000, new ArrayBuffer(4))
  await db.addChunk('crash', 0, 1, 9000, new ArrayBuffer(4))
  await db.addChunk('crash', 1, 0, 3000, new ArrayBuffer(2))
  await db.recoverRecording('crash')
  const r = await db.getRecording('crash')
  assert.equal(r.state, 'saved'); assert.equal(r.durationMs, 12000); assert.equal(r.sizeBytes, 10)
  assert.equal((await db.partBlob('crash', 0, 'audio/webm')).size, 8)
  await db.deleteLocal('crash')
  assert.equal(await db.partBlob('crash', 0, 'audio/webm'), null)
})

test('nothing is uploaded without cloud consent', async () => {
  await seed(rec('private', { cloudConsentAt: null }))
  const { calls, backend } = fake()
  await sync.syncAll(backend, 'u1')
  assert.deepEqual(calls.uploads, [])
  assert.equal((await db.getRecording('private')).state, 'saved')
})

test('a failed upload keeps the audio and resumes from the missing part', async () => {
  await seed(rec('flaky'))
  let n = 0
  const bad = fake({ uploadPart: async () => { if (++n === 2) throw new Error('network') } })
  await sync.syncRecording(bad.backend, 'flaky')
  let r = await db.getRecording('flaky')
  assert.equal(r.state, 'failed'); assert.equal(r.parts[0].uploaded, true)
  assert.ok(await db.partBlob('flaky', 1, 'audio/webm'))

  const good = fake()
  await sync.syncAll(good.backend, 'u1')
  assert.deepEqual(good.calls.uploads, ['u1/flaky/1.webm'])
  assert.equal((await db.getRecording('flaky')).state, 'done')
  assert.ok(await db.partBlob('flaky', 0, 'audio/webm'), 'local audio stays after success')
})

test('parallel sync calls do not duplicate the job', async () => {
  await seed(rec('twice'))
  const { calls, backend } = fake()
  await Promise.all([sync.syncRecording(backend, 'twice'), sync.syncRecording(backend, 'twice')])
  assert.equal(calls.uploads.length, 2); assert.equal(calls.enqueue, 1)
})

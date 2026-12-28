// Long lectures are split into standalone parts. MediaRecorder and the microphone are faked here.
import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
register('data:text/javascript,export async function resolve(s,c,n){try{return await n(s,c)}catch(e){if(s.startsWith("."))return n(s+".ts",c);throw e}}')

const track = { stop() {}, addEventListener() {} }
Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } })
globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' }
globalThis.MediaRecorder = class {
  static isTypeSupported = (m) => m.startsWith('audio/webm')
  state = 'inactive'
  start() { this.state = 'recording'; this.t = setInterval(() => this.emit(), 100) }
  stop() { clearInterval(this.t); this.state = 'inactive'; setTimeout(() => { this.emit(); this.onstop() }, 5) }
  emit() { this.ondataavailable({ data: new Blob(['abcd']) }) }
}
const { startRecording } = await import('../src/recorder/recorder.ts')
const { partBlob, listRecordings } = await import('../src/recorder/db.ts')

test('a long recording becomes ordered parts with continuous offsets and no lost chunks', async () => {
  const session = await startRecording({ ownerId: 'u', groupId: null, subjectId: null, title: 't', language: 'auto', permissionAt: 'x', cloudConsentAt: null }, () => assert.fail('problem'), 800)
  await new Promise((r) => setTimeout(r, 2800))
  const rec = await session.stop()
  assert.equal(rec.state, 'saved')
  assert.ok(rec.parts.length >= 2, `parts: ${rec.parts.length}`)
  let offset = 0
  for (const [i, p] of rec.parts.entries()) {
    assert.equal(p.idx, i); assert.equal(p.offsetMs, offset); offset += p.durationMs
    assert.equal((await partBlob(rec.id, i, rec.mimeType)).size, p.size)
  }
  assert.equal(rec.durationMs, offset)
  assert.equal((await listRecordings('u')).length, 1)
})

import { addChunk, getRecording, listRecordings, recoverRecording, saveRecording, type LocalPart, type LocalRecording } from './db'

export const PART_MS = 10 * 60_000 // each part is a standalone file, far below provider upload limits
const CHUNK_MS = 5_000            // at most this much audio is lost if the tab is killed

export const recordingSupported = () =>
  typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof indexedDB !== 'undefined'

const pickMime = () => ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m))
const lockName = (id: string) => `madar-rec-${id}`

export type Meta = Pick<LocalRecording, 'ownerId' | 'groupId' | 'subjectId' | 'title' | 'language' | 'permissionAt' | 'cloudConsentAt'>
export interface Session {
  id: string
  elapsed(): number
  level(): number
  stop(): Promise<LocalRecording>
  /** resolves when the session ends for any reason (user, full disk, lost microphone) */
  done: Promise<LocalRecording>
}

export async function startRecording(meta: Meta, onProblem: (kind: 'storage' | 'mic') => void, partMs = PART_MS): Promise<Session> {
  const mime = recordingSupported() ? pickMime() : undefined
  if (!mime) throw new Error('unsupported')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  void navigator.storage?.persist?.()

  const id = crypto.randomUUID()
  const rec: LocalRecording = {
    ...meta, id, recordedAt: new Date().toISOString(), durationMs: 0, sizeBytes: 0,
    mimeType: mime.split(';')[0], state: 'recording', parts: [],
  }

  // held for the whole session so another tab never "recovers" a live recording
  let release = () => {}
  if (navigator.locks) void navigator.locks.request(lockName(id), () => new Promise<void>((r) => { release = r }))

  let writes = Promise.resolve()
  let failed = false
  let stopped = false
  let media: MediaRecorder
  let partStart = 0
  let offset = 0
  const started = performance.now()
  let endedAt: number | null = null
  const parts: LocalPart[] = []

  let audio: AudioContext | null = null
  let analyser: AnalyserNode | null = null
  try {
    audio = new AudioContext()
    analyser = audio.createAnalyser()
    analyser.fftSize = 256
    audio.createMediaStreamSource(stream).connect(analyser)
  } catch { /* the level meter is optional */ }
  const samples = new Uint8Array(256)

  let wake: WakeLockSentinel | null = null
  const lockScreen = async () => { try { wake = (await navigator.wakeLock?.request('screen')) ?? null } catch { wake = null } }
  const onVisible = () => { if (document.visibilityState === 'visible') void lockScreen() }
  void lockScreen()
  document.addEventListener('visibilitychange', onVisible)

  const save = () => saveRecording({ ...rec, parts, durationMs: offset, sizeBytes: parts.reduce((n, p) => n + p.size, 0) })

  function runPart(idx: number): Promise<void> {
    const part: LocalPart = { idx, offsetMs: offset, durationMs: 0, size: 0 }
    let seq = 0
    const begin = (partStart = performance.now())
    media = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 })
    media.ondataavailable = (e) => {
      if (!e.data.size || failed) return
      const n = seq++
      const ms = Math.round(performance.now() - begin)
      writes = writes.then(async () => {
        if (failed) return
        await addChunk(id, idx, n, ms, await e.data.arrayBuffer())
        part.size += e.data.size
        part.durationMs = ms
      }).catch(() => { failed = true; onProblem('storage'); void finish() })
    }
    return new Promise((resolve) => {
      media.onstop = () => {
        writes = writes.then(() => { if (part.size) { parts.push(part); offset += part.durationMs } })
        resolve()
      }
      media.start(CHUNK_MS)
    })
  }

  await save()
  let current = runPart(0)
  let index = 0
  let rotating = false
  const rotate = setInterval(() => {
    if (stopped || rotating || performance.now() - partStart < partMs) return
    rotating = true
    const previous = current
    media.stop()
    void previous.then(() => writes).then(() => {
      if (!stopped) current = runPart(++index)
      rotating = false
    })
  }, 500)

  let resolveDone: (r: LocalRecording) => void
  const done = new Promise<LocalRecording>((r) => { resolveDone = r })
  let finishing = false
  function finish(): Promise<LocalRecording> {
    if (finishing) return done
    finishing = true
    void (async () => {
      stopped = true
      endedAt = performance.now()
      clearInterval(rotate)
      if (media.state !== 'inactive') media.stop()
      await current
      await writes
      stream.getTracks().forEach((t) => t.stop())
      void audio?.close()
      void wake?.release().catch(() => {})
      document.removeEventListener('visibilitychange', onVisible)
      rec.state = 'saved'
      try { await save() } catch { /* disk full: chunks are there, recovery rebuilds the record */ }
      release()
      resolveDone((await getRecording(id))!)
    })()
    return done
  }
  // the OS or another app took the microphone: keep what we have
  stream.getAudioTracks()[0].addEventListener('ended', () => { onProblem('mic'); void finish() })

  return {
    id,
    done,
    elapsed: () => (endedAt ?? performance.now()) - started,
    level() {
      if (!analyser) return 0
      analyser.getByteTimeDomainData(samples)
      return Math.min(1, Math.max(...samples.map((s) => Math.abs(s - 128))) / 80)
    },
    stop: finish,
  }
}

/** Turns recordings cut off by a crash or closed tab into normal saved ones. */
export async function recoverInterrupted(ownerId: string) {
  for (const r of await listRecordings(ownerId)) {
    if (r.state !== 'recording') continue
    if (navigator.locks) {
      await navigator.locks.request(lockName(r.id), { ifAvailable: true }, async (lock) => { if (lock) await recoverRecording(r.id) })
    } else await recoverRecording(r.id)
  }
}

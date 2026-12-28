// Runs the real migrations on an in-process Postgres (PGlite) and attacks them as different users.
// Supabase's auth/storage schemas are stubbed; the policies under test are the shipped ones.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const sql = (q, p) => db.query(q, p).then((r) => r.rows)

const STUB = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated, service_role;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id serial, bucket_id text, name text, unique (bucket_id, name));
create function storage.foldername(n text) returns text[] language sql immutable as
  $$ select (string_to_array(n, '/'))[1:array_length(string_to_array(n, '/'), 1) - 1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated, service_role;
grant select, insert, delete on storage.objects to authenticated;
grant usage on all sequences in schema storage to authenticated;
create publication supabase_realtime;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
`

const U = Object.fromEntries(
  ['admin', 'leader', 'member', 'member2', 'outsider', 'otherLeader'].map((n, i) =>
    [n, `00000000-0000-4000-8000-00000000000${i + 1}`]))
const REC = '00000000-0000-4000-8000-0000000000aa'
let G1, G2, MAT, MATPATH

async function as(user, q, p) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${U[user]}', false); set role authenticated;`)
  try { return await sql(q, p) } finally { await db.exec('reset role') }
}
const denied = (user, q, p) => assert.rejects(as(user, q, p), /permission denied|row-level security|forbidden|violates/i)
const service = async (q, p) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '', false); set role service_role`)
  try { return await sql(q, p) } finally { await db.exec('reset role') }
}

before(async () => {
  await db.exec(STUB)
  for (const f of ['0001_schema', '0002_security', '0003_storage'])
    await db.exec(readFileSync(new URL(`../supabase/migrations/${f}.sql`, import.meta.url), 'utf8'))
  for (const [n, id] of Object.entries(U)) {
    await sql('insert into auth.users values ($1)', [id])
    await sql('update profiles set display_name = $2 where id = $1', [id, n])
  }
  await sql('insert into platform_admins values ($1)', [U.admin])
  G1 = (await as('admin', `select create_group('Group One') id`))[0].id
  G2 = (await as('admin', `select create_group('Group Two') id`))[0].id
  await as('admin', 'select remove_member($1, $2)', [G1, U.admin])
  for (const [user, group] of [['leader', G1], ['member', G1], ['member2', G1], ['otherLeader', G2]]) {
    const token = (await as('admin', 'select create_invitation($1) t', [group]))[0].t
    assert.equal((await as(user, 'select accept_invitation($1) g', [token]))[0].g, group)
  }
  await as('admin', `select set_member_role($1, $2, 'leader')`, [G1, U.leader])
  await as('admin', `select set_member_role($1, $2, 'leader')`, [G2, U.otherLeader])
  MATPATH = `${G1}/${U.member}/x.pdf`
  await as('member', `insert into storage.objects (bucket_id, name) values ('materials', $1)`, [MATPATH])
  await as('member', `insert into materials (group_id, title, storage_path, file_name, mime_type, size_bytes)
    values ($1, 'Anatomy summary', $2, 'x.pdf', 'application/pdf', 10)`, [G1, MATPATH])
  MAT = (await sql('select id from materials'))[0].id
})

const seenFile = async (user) =>
  (await as(user, `select 1 from storage.objects where bucket_id = 'materials' and name = $1`, [MATPATH])).length

test('every public table has RLS enabled', async () => {
  assert.deepEqual(await sql(`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`), [])
})

test('non-member sees nothing and cannot self-join', async () => {
  for (const t of ['groups', 'materials', 'subjects', 'group_members', 'chat_messages'])
    assert.equal((await as('outsider', `select * from ${t}`)).length, 0, t)
  await denied('outsider', 'insert into group_members (group_id, user_id) values ($1, $2)', [G1, U.outsider])
  assert.equal((await as('outsider', `select accept_invitation('wrong') g`))[0].g, null)
})

test('nobody can promote themself', async () => {
  await denied('member', `update group_members set role = 'leader' where user_id = $1`, [U.member])
  await denied('member', `select set_member_role($1, $2, 'leader')`, [G1, U.member])
  await denied('member', 'insert into platform_admins values ($1)', [U.member])
  await denied('leader', `select set_member_role($1, $2, 'leader')`, [G1, U.member])
  await denied('member', `select create_group('mine')`)
})

test('pending content is hidden; only that group leader can approve', async () => {
  assert.equal((await as('member2', 'select * from materials')).length, 0)
  assert.equal(await seenFile('member2'), 0)
  await denied('member', `select review_material($1, 'approve')`, [MAT])
  await denied('otherLeader', `select review_material($1, 'approve')`, [MAT])
  await denied('member', `update materials set status = 'approved' where id = $1`, [MAT])
  await denied('member', `insert into materials (group_id, title, storage_path, file_name, mime_type, size_bytes, status)
    values ($1, 'sneaky', $2, 'y.pdf', 'application/pdf', 1, 'approved')`, [G1, `${G1}/${U.member}/y.pdf`])
  await as('leader', `select review_material($1, 'approve')`, [MAT])
  assert.equal((await as('member2', 'select * from materials')).length, 1)
  assert.equal(await seenFile('member2'), 1)
  assert.equal((await as('member', `select * from notifications where type = 'material_approved'`)).length, 1)
})

test('lock hides the file but keeps the listing; unlock restores it', async () => {
  await as('leader', `select review_material($1, 'lock')`, [MAT])
  assert.equal((await as('member2', 'select * from materials')).length, 1)
  assert.equal(await seenFile('member2'), 0)
  assert.equal(await seenFile('member'), 0)
  await as('leader', `select review_material($1, 'unlock')`, [MAT])
  assert.equal(await seenFile('member2'), 1)
})

test('rejection needs a reason', async () => {
  await assert.rejects(as('leader', `select review_material($1, 'reject')`, [MAT]), /invalid_transition|reason_required/)
})

test('other group content is unreachable', async () => {
  assert.equal((await as('otherLeader', 'select * from materials')).length, 0)
  assert.equal(await seenFile('otherLeader'), 0)
  await denied('otherLeader', `insert into storage.objects (bucket_id, name) values ('materials', $1)`,
    [`${G1}/${U.otherLeader}/z.pdf`])
  await denied('otherLeader', `insert into chat_messages (group_id, body) values ($1, 'hi')`, [G1])
})

test('recordings are private until the owner shares them; queue is idempotent', async () => {
  const path = `${U.member}/${REC}/0.webm`
  await as('member', `insert into lecture_recordings (id, group_id, title, recorded_at, duration_ms, size_bytes, mime_type, doctor_permission_at)
    values ($1, $2, 'Lecture 1', now(), 1000, 100, 'audio/webm', now())`, [REC, G1])
  await as('member', `insert into storage.objects (bucket_id, name) values ('recordings', $1)`, [path])
  await as('member', `insert into recording_parts values ($1, 0, $2, 0, 1000, 100)`, [REC, path])
  await assert.rejects(as('member', 'select enqueue_transcription($1)', [REC]), /consent_required/)
  await as('member', 'update lecture_recordings set cloud_consent_at = now() where id = $1', [REC])
  assert.equal((await as('member', 'select enqueue_transcription($1) n', [REC]))[0].n, 1)
  assert.equal((await as('member', 'select enqueue_transcription($1) n', [REC]))[0].n, 0)

  await denied('member', 'select * from claim_transcription_jobs()')
  const [job] = await service('select * from claim_transcription_jobs($1, 5)', [REC])
  assert.equal((await service('select * from claim_transcription_jobs($1, 5)', [REC])).length, 0)
  const segs = JSON.stringify([{ start_ms: 0, end_ms: 900, text: 'القلب مضخة', unclear: false }])
  await service(`select complete_transcription_job($1, 'ar', 'test', 'test', $2)`, [job.id, segs])
  await service(`select complete_transcription_job($1, 'ar', 'test', 'test', $2)`, [job.id, segs])
  assert.equal((await as('member', 'select * from transcript_segments')).length, 1)
  assert.equal((await as('member', 'select status from lecture_recordings'))[0].status, 'done')

  for (const who of ['leader', 'member2', 'admin', 'outsider']) {
    assert.equal((await as(who, 'select * from lecture_recordings')).length, 0, who)
    assert.equal((await as(who, 'select * from transcript_segments')).length, 0, who)
    assert.equal((await as(who, `select * from storage.objects where bucket_id = 'recordings'`)).length, 0, who)
  }
  await denied('leader', 'select set_recording_shared($1, true)', [REC])
  await denied('member', 'update lecture_recordings set shared_with_group = true where id = $1', [REC])
  assert.equal((await as('leader', `select * from search_all('القلب', $1)`, [G1])).length, 0)
  assert.equal((await as('member', `select * from search_all('القلب', $1)`, [G1])).length, 1)

  await as('member', 'select set_recording_shared($1, true)', [REC])
  assert.equal((await as('member2', 'select * from transcript_segments')).length, 1)
  assert.equal((await as('member2', `select * from storage.objects where bucket_id = 'recordings'`)).length, 1)
  assert.equal((await as('otherLeader', 'select * from lecture_recordings')).length, 0)
  await as('member2', `update transcript_segments set text = 'hacked'`)
  assert.equal((await as('member', 'select text from transcript_segments'))[0].text, 'القلب مضخة')

  await as('member', 'select remove_member($1, $2)', [G1, U.member])
  assert.equal((await as('member2', 'select * from lecture_recordings')).length, 0, 'leaving unshares')
})

test('failed jobs back off and then fail for good', async () => {
  const rec = '00000000-0000-4000-8000-0000000000bb'
  await as('member2', `insert into lecture_recordings (id, group_id, title, recorded_at, duration_ms, size_bytes, mime_type, doctor_permission_at, cloud_consent_at)
    values ($1, $2, 'L2', now(), 1, 1, 'audio/webm', now(), now())`, [rec, G1])
  await as('member2', `insert into recording_parts values ($1, 0, $2, 0, 1, 1)`, [rec, `${U.member2}/${rec}/0.webm`])
  await as('member2', 'select enqueue_transcription($1)', [rec])
  for (let i = 0; i < 5; i++) {
    await sql('update transcription_jobs set next_attempt_at = now() where recording_id = $1', [rec])
    const [job] = await service('select * from claim_transcription_jobs($1, 1)', [rec])
    await service(`select fail_transcription_job($1, 'network')`, [job.id])
  }
  assert.equal((await as('member2', 'select status from lecture_recordings where id = $1', [rec]))[0].status, 'failed')
  await as('member2', 'select retry_transcription($1)', [rec])
  assert.equal((await service('select * from claim_transcription_jobs($1, 1)', [rec])).length, 1)
})

test('chat: members only, sender cannot be spoofed, moderation and rate limit', async () => {
  await as('member2', `insert into chat_messages (group_id, body) values ($1, 'hello')`, [G1])
  await denied('member2', `insert into chat_messages (group_id, sender_id, body) values ($1, $2, 'x')`, [G1, U.leader])
  const [{ id }] = await sql('select id from chat_messages')
  await denied('otherLeader', 'select delete_chat_message($1)', [id])
  await as('leader', 'select delete_chat_message($1)', [id])
  await assert.rejects(async () => {
    for (let i = 0; i < 40; i++) await as('member2', `insert into chat_messages (group_id, body) values ($1, 'spam')`, [G1])
  }, /rate_limited/)
})

test('invitations: hashed, capped, revocable', async () => {
  const token = (await as('leader', 'select create_invitation($1, 7, 1) t', [G1]))[0].t
  assert.equal((await sql('select * from group_invitations where token_hash = $1', [token])).length, 0)
  await as('leader', 'update group_invitations set revoked_at = now() where group_id = $1', [G1])
  assert.equal((await as('outsider', 'select accept_invitation($1) g', [token]))[0].g, null)
  await denied('member2', 'select create_invitation($1)', [G1])
})

test('anonymous role can read nothing', async () => {
  await db.exec('set role anon')
  await assert.rejects(sql('select * from profiles'), /permission denied/)
  await db.exec('reset role')
})

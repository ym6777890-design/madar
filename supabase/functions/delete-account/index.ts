// Policy: recordings, transcripts, avatar, chat content, pending/rejected uploads and the account are deleted.
// Approved library files stay with the group, without the uploader's name.
import { admin, caller, json, serve } from '../_shared/http.ts'

serve(async (req) => {
  const user = await caller(req)
  if (!user) return json({ code: 'unauthorized' }, 401)
  if ((await req.json().catch(() => ({}))).confirm !== 'DELETE') return json({ code: 'bad_request' }, 400)
  const db = admin()

  const removeFolder = async (bucket: string, prefix: string) => {
    for (;;) {
      const { data, error } = await db.storage.from(bucket).list(prefix, { limit: 100 })
      if (error) throw error
      const files = data.filter((f) => f.id).map((f) => `${prefix}/${f.name}`)
      for (const folder of data.filter((f) => !f.id)) await removeFolder(bucket, `${prefix}/${folder.name}`)
      if (files.length) { const r = await db.storage.from(bucket).remove(files); if (r.error) throw r.error }
      if (data.length < 100) return
    }
  }

  await removeFolder('recordings', user.id)
  await removeFolder('avatars', user.id)

  const { data: groups } = await db.from('group_members').select('group_id').eq('user_id', user.id)
  for (const g of groups ?? []) await removeFolder('chat', `${g.group_id}/${user.id}`)
  await db.from('chat_messages').update({
    deleted_at: new Date().toISOString(), body: null, attachment_path: null, attachment_name: null, attachment_mime: null, attachment_size: null,
  }).eq('sender_id', user.id)

  const { data: drafts } = await db.from('materials').select('id, storage_path').eq('uploader_id', user.id).in('status', ['pending', 'rejected'])
  if (drafts?.length) {
    await db.storage.from('materials').remove(drafts.map((d) => d.storage_path))
    await db.from('materials').delete().in('id', drafts.map((d) => d.id))
  }

  const { error } = await db.auth.admin.deleteUser(user.id)
  if (error) throw error
  return json({ ok: true })
})

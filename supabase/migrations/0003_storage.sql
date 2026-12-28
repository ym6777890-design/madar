-- MADAR: private storage buckets. Access is only through RLS + short-lived signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('materials', 'materials', false, 20971520, array[
     'application/pdf',
     'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
     'application/vnd.openxmlformats-officedocument.presentationml.presentation',
     'image/png', 'image/jpeg', 'image/webp', 'text/plain']),
  ('chat', 'chat', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain']),
  ('recordings', 'recordings', false, 26214400, array['audio/webm', 'audio/mp4', 'audio/ogg']),
  ('avatars', 'avatars', false, 2097152, array['image/png', 'image/jpeg', 'image/webp']);

-- materials/{group}/{uploader}/{file}
create policy materials_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'materials' and (storage.foldername(name))[2] = auth.uid()::text
  and public.is_member(((storage.foldername(name))[1])::uuid));
create policy materials_read on storage.objects for select to authenticated using (
  bucket_id = 'materials' and (
    exists (
      select 1 from public.materials m where m.storage_path = storage.objects.name and (
        public.is_leader(m.group_id)
        or (public.is_member(m.group_id) and (m.status = 'approved'
            or (m.uploader_id = auth.uid() and m.status in ('pending', 'rejected'))))))
    -- an upload whose row was never created stays visible to its uploader so it can be cleaned up
    or ((storage.foldername(name))[2] = auth.uid()::text
        and not exists (select 1 from public.materials m where m.storage_path = storage.objects.name))));
create policy materials_delete on storage.objects for delete to authenticated using (
  bucket_id = 'materials' and (
    public.is_leader(((storage.foldername(name))[1])::uuid)
    or ((storage.foldername(name))[2] = auth.uid()::text and not exists (
          select 1 from public.materials m where m.storage_path = storage.objects.name
          and m.status not in ('pending', 'rejected')))));

-- chat/{group}/{sender}/{file}
create policy chat_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'chat' and (storage.foldername(name))[2] = auth.uid()::text
  and public.is_member(((storage.foldername(name))[1])::uuid));
create policy chat_read on storage.objects for select to authenticated using (
  bucket_id = 'chat' and public.is_member(((storage.foldername(name))[1])::uuid)
  and ((storage.foldername(name))[2] = auth.uid()::text or exists (
       select 1 from public.chat_messages c where c.attachment_path = storage.objects.name and c.deleted_at is null)));
create policy chat_delete on storage.objects for delete to authenticated using (
  bucket_id = 'chat' and ((storage.foldername(name))[2] = auth.uid()::text
  or public.is_leader(((storage.foldername(name))[1])::uuid)));

-- recordings/{owner}/{recording}/{part}
create policy recordings_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);
create policy recordings_read on storage.objects for select to authenticated using (
  bucket_id = 'recordings' and ((storage.foldername(name))[1] = auth.uid()::text or exists (
    select 1 from public.recording_parts p where p.storage_path = storage.objects.name
    and public.can_read_recording(p.recording_id))));
create policy recordings_delete on storage.objects for delete to authenticated using (
  bucket_id = 'recordings' and (storage.foldername(name))[1] = auth.uid()::text);

-- avatars/{user}/{file}
create policy avatars_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy avatars_read on storage.objects for select to authenticated using (
  bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text
  or public.shares_group(((storage.foldername(name))[1])::uuid)));
create policy avatars_delete on storage.objects for delete to authenticated using (
  bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

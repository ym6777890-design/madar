-- MADAR: functions, triggers, grants and Row Level Security

---------------------------------------------------------------- helpers
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

create function public.is_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = auth.uid());
$$;

create function public.is_leader(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members
                 where group_id = gid and user_id = auth.uid() and role = 'leader');
$$;

create function public.shares_group(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members a
                 join public.group_members b on a.group_id = b.group_id
                 where a.user_id = auth.uid() and b.user_id = other);
$$;

create function public.owns_recording(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lecture_recordings where id = rid and owner_id = auth.uid());
$$;

create function public.can_read_recording(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lecture_recordings r where r.id = rid
    and (r.owner_id = auth.uid()
         or (r.shared_with_group and r.group_id is not null and public.is_member(r.group_id))));
$$;

create function public.check_rate_limit(uid uuid, act text, max_count int, window_seconds int)
returns void language plpgsql security definer set search_path = '' as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / window_seconds) * window_seconds);
        c int;
begin
  insert into public.rate_limits as r (user_id, action, window_start) values (uid, act, w)
  on conflict (user_id, action, window_start) do update set count = r.count + 1
  returning r.count into c;
  if c > max_count then raise exception 'rate_limited' using errcode = 'P0001'; end if;
end $$;

create function public.audit(gid uuid, act text, ttype text, tid uuid, m jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs (group_id, actor_id, action, target_type, target_id, meta)
  values (gid, auth.uid(), act, ttype, tid, m);
$$;

create function public.notify_group(gid uuid, ntype text, ndata jsonb, nlink text, leaders_only boolean default false)
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, group_id, type, data, link)
  select user_id, gid, ntype, ndata, nlink from public.group_members
  where group_id = gid and user_id is distinct from auth.uid()
    and (not leaders_only or role = 'leader');
$$;

---------------------------------------------------------------- triggers
create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  for t in select table_name from information_schema.columns
           where table_schema = 'public' and column_name = 'updated_at' loop
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.on_material_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.check_rate_limit(new.uploader_id, 'upload', 30, 3600);
  insert into public.material_submissions (material_id, group_id, status, actor_id)
  values (new.id, new.group_id, new.status, new.uploader_id);
  perform public.notify_group(new.group_id, 'material_pending', jsonb_build_object('title', new.title), '/review', true);
  return new;
end $$;
create trigger material_created after insert on public.materials
  for each row execute function public.on_material_insert();

create function public.on_announcement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify_group(new.group_id, 'announcement', jsonb_build_object('title', new.title), '/announcements');
  perform public.audit(new.group_id, 'announcement.create', 'announcement', new.id);
  return new;
end $$;
create trigger announcement_created after insert on public.announcements
  for each row execute function public.on_announcement();

create function public.on_chat_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.check_rate_limit(new.sender_id, 'chat', 30, 60);
  -- one unread "new messages" notification per member, not one per message
  insert into public.notifications (user_id, group_id, type, link)
  select m.user_id, new.group_id, 'message', '/chat' from public.group_members m
  where m.group_id = new.group_id and m.user_id <> new.sender_id
    and not exists (select 1 from public.notifications n where n.user_id = m.user_id
                    and n.group_id = new.group_id and n.type = 'message' and n.read_at is null);
  return new;
end $$;
create trigger chat_message_created after insert on public.chat_messages
  for each row execute function public.on_chat_message();

create function public.on_report_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.check_rate_limit(new.reporter_id, 'report', 10, 3600);
  perform public.notify_group(new.group_id, 'report', '{}', '/manage', true);
  return new;
end $$;
create trigger report_created after insert on public.reports
  for each row execute function public.on_report_insert();

---------------------------------------------------------------- RPCs
create function public.create_group(p_name text, p_university text default null, p_college text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare gid uuid;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  insert into public.groups (name, university, college, created_by)
  values (p_name, p_university, p_college, auth.uid()) returning id into gid;
  insert into public.group_members (group_id, user_id, role) values (gid, auth.uid(), 'leader');
  perform public.audit(gid, 'group.create', 'group', gid);
  return gid;
end $$;

create function public.create_invitation(p_group uuid, p_days int default 7, p_max_uses int default 50)
returns text language plpgsql security definer set search_path = '' as $$
declare token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
        iid uuid;
begin
  if not (public.is_leader(p_group) or public.is_admin()) then raise exception 'forbidden'; end if;
  perform public.check_rate_limit(auth.uid(), 'invite', 20, 3600);
  insert into public.group_invitations (group_id, token_hash, created_by, expires_at, max_uses)
  values (p_group, encode(sha256(convert_to(token, 'UTF8')), 'hex'), auth.uid(),
          now() + make_interval(days => least(greatest(p_days, 1), 30)), p_max_uses)
  returning id into iid;
  perform public.audit(p_group, 'invite.create', 'invitation', iid);
  return token;  -- shown once; only the hash is stored
end $$;

create function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare inv public.group_invitations;
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  perform public.check_rate_limit(auth.uid(), 'join', 10, 600);
  select * into inv from public.group_invitations
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
  if inv.id is null then return null; end if;  -- return, don't raise: keeps the rate counter
  if public.is_member(inv.group_id) then return inv.group_id; end if;
  if inv.revoked_at is not null or inv.expires_at < now() or inv.uses >= inv.max_uses then return null; end if;
  insert into public.group_members (group_id, user_id) values (inv.group_id, auth.uid());
  update public.group_invitations set uses = uses + 1 where id = inv.id;
  perform public.notify_group(inv.group_id, 'member_joined',
    jsonb_build_object('name', (select display_name from public.profiles where id = auth.uid())), '/manage', true);
  perform public.audit(inv.group_id, 'member.join', 'user', auth.uid());
  return inv.group_id;
end $$;

create function public.set_member_role(p_group uuid, p_user uuid, p_role public.member_role)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  update public.group_members set role = p_role where group_id = p_group and user_id = p_user;
  perform public.audit(p_group, 'member.role', 'user', p_user, jsonb_build_object('role', p_role));
end $$;

create function public.remove_member(p_group uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_admin()
          or p_user = auth.uid()
          or (public.is_leader(p_group) and exists (select 1 from public.group_members
              where group_id = p_group and user_id = p_user and role = 'member'))) then
    raise exception 'forbidden';
  end if;
  delete from public.group_members where group_id = p_group and user_id = p_user;
  update public.lecture_recordings set shared_with_group = false, shared_at = null
  where owner_id = p_user and group_id = p_group;
  perform public.audit(p_group, 'member.remove', 'user', p_user);
end $$;

create function public.review_material(p_id uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.materials; next public.content_status;
begin
  select * into m from public.materials where id = p_id for update;
  if m.id is null or not public.is_leader(m.group_id) then raise exception 'forbidden'; end if;
  next := case
    when p_action = 'approve' and m.status in ('pending', 'rejected', 'archived') then 'approved'
    when p_action = 'reject' and m.status = 'pending' then 'rejected'
    when p_action = 'lock' and m.status = 'approved' then 'locked'
    when p_action = 'unlock' and m.status = 'locked' then 'approved'
    when p_action = 'archive' and m.status <> 'archived' then 'archived'
  end;
  if next is null then raise exception 'invalid_transition'; end if;
  if next = 'rejected' and coalesce(btrim(p_reason), '') = '' then raise exception 'reason_required'; end if;
  update public.materials set status = next, rejection_reason = case when next = 'rejected' then p_reason end,
    reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
  insert into public.material_submissions (material_id, group_id, status, reason, actor_id)
  values (p_id, m.group_id, next, p_reason, auth.uid());
  perform public.audit(m.group_id, 'material.' || p_action, 'material', p_id);
  if p_action in ('approve', 'reject') and m.uploader_id is not null and m.uploader_id <> auth.uid() then
    insert into public.notifications (user_id, group_id, type, data, link)
    values (m.uploader_id, m.group_id, 'material_' || next,
            jsonb_build_object('title', m.title, 'reason', p_reason), '/library');
  end if;
  if p_action = 'approve' then
    insert into public.notifications (user_id, group_id, type, data, link)
    select user_id, m.group_id, 'material_new', jsonb_build_object('title', m.title), '/library'
    from public.group_members where group_id = m.group_id
      and user_id <> auth.uid() and user_id is distinct from m.uploader_id;
  end if;
end $$;

create function public.delete_chat_message(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.chat_messages;
begin
  select * into m from public.chat_messages where id = p_id;
  if m.id is null or not public.is_member(m.group_id)
     or not (m.sender_id = auth.uid() or public.is_leader(m.group_id)) then raise exception 'forbidden'; end if;
  update public.chat_messages set deleted_at = now(), body = null, attachment_path = null,
    attachment_name = null, attachment_mime = null, attachment_size = null where id = p_id;
  if m.sender_id is distinct from auth.uid() then
    perform public.audit(m.group_id, 'message.moderate', 'message', p_id);
  end if;
end $$;

create function public.set_recording_shared(p_id uuid, p_shared boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.lecture_recordings;
begin
  select * into r from public.lecture_recordings where id = p_id;
  if r.id is null or r.owner_id is distinct from auth.uid() then raise exception 'forbidden'; end if;
  if p_shared and (r.group_id is null or not public.is_member(r.group_id)) then raise exception 'no_group'; end if;
  update public.lecture_recordings
  set shared_with_group = p_shared, shared_at = case when p_shared then now() end where id = p_id;
end $$;

create function public.enqueue_transcription(p_recording uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare r public.lecture_recordings; n int;
begin
  select * into r from public.lecture_recordings where id = p_recording;
  if r.id is null or r.owner_id is distinct from auth.uid() then raise exception 'forbidden'; end if;
  if r.cloud_consent_at is null then raise exception 'consent_required'; end if;
  insert into public.transcription_jobs (recording_id, part_idx)
  select recording_id, idx from public.recording_parts where recording_id = p_recording
  on conflict (recording_id, part_idx) do nothing;
  get diagnostics n = row_count;
  if n > 0 then
    perform public.check_rate_limit(auth.uid(), 'transcribe', 200, 3600);
    update public.lecture_recordings set status = 'queued' where id = p_recording;
  end if;
  return n;
end $$;

create function public.retry_transcription(p_recording uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.owns_recording(p_recording) then raise exception 'forbidden'; end if;
  perform public.check_rate_limit(auth.uid(), 'retry', 20, 3600);
  update public.transcription_jobs set status = 'queued', attempts = 0, next_attempt_at = now(), last_error = null
  where recording_id = p_recording and status = 'failed';
  if found then update public.lecture_recordings set status = 'queued' where id = p_recording; end if;
end $$;

create function public.delete_transcript(p_recording uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.owns_recording(p_recording) then raise exception 'forbidden'; end if;
  delete from public.transcripts where recording_id = p_recording;
  delete from public.ai_summaries where recording_id = p_recording;
  delete from public.transcription_jobs where recording_id = p_recording;
  update public.lecture_recordings set status = 'uploaded' where id = p_recording;
end $$;

-------------------------------------------------- queue (service role only)
create function public.claim_transcription_jobs(p_recording uuid default null, p_limit int default 1)
returns setof public.transcription_jobs language sql security definer set search_path = '' as $$
  update public.transcription_jobs j set status = 'processing', locked_at = now(), attempts = j.attempts + 1
  where j.id in (
    select id from public.transcription_jobs
    where (p_recording is null or recording_id = p_recording)
      and ((status = 'queued' and next_attempt_at <= now())
           or (status = 'processing' and locked_at < now() - interval '10 minutes'))
    order by created_at, part_idx for update skip locked limit p_limit)
  returning j.*;
$$;

create function public.refresh_recording_status(p_recording uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.lecture_recordings; next public.recording_status;
begin
  select * into r from public.lecture_recordings where id = p_recording for update;
  select case
    when bool_and(status = 'done') then 'done'
    when bool_or(status in ('queued', 'processing')) then 'transcribing'
    else 'failed' end::public.recording_status
  into next from public.transcription_jobs where recording_id = p_recording;
  if next is null or next = r.status then return; end if;
  update public.lecture_recordings set status = next where id = p_recording;
  if next in ('done', 'failed') then
    insert into public.notifications (user_id, group_id, type, data, link)
    values (r.owner_id, r.group_id, 'transcription_' || next,
            jsonb_build_object('title', r.title), '/recordings/' || r.id);
  end if;
end $$;

create function public.complete_transcription_job(
  p_job uuid, p_language text, p_provider text, p_model text, p_segments jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare j public.transcription_jobs; tid uuid;
begin
  select * into j from public.transcription_jobs where id = p_job for update;
  if j.id is null or j.status = 'done' then return; end if;  -- idempotent
  insert into public.transcripts (recording_id, language, provider, model)
  values (j.recording_id, p_language, p_provider, p_model)
  on conflict (recording_id) do update set language = coalesce(public.transcripts.language, excluded.language)
  returning id into tid;
  insert into public.transcript_segments
    (transcript_id, recording_id, part_idx, seq, start_ms, end_ms, original_text, text, unclear)
  select tid, j.recording_id, j.part_idx, (s.ord - 1)::int,
         (s.v->>'start_ms')::bigint, (s.v->>'end_ms')::bigint,
         s.v->>'text', s.v->>'text', coalesce((s.v->>'unclear')::boolean, false)
  from jsonb_array_elements(p_segments) with ordinality as s(v, ord)
  on conflict (transcript_id, part_idx, seq) do nothing;
  update public.transcription_jobs set status = 'done', locked_at = null, last_error = null where id = p_job;
  perform public.refresh_recording_status(j.recording_id);
end $$;

create function public.fail_transcription_job(
  p_job uuid, p_error text, p_permanent boolean default false, p_retry_after int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare j public.transcription_jobs;
begin
  update public.transcription_jobs set
    -- a provider rate limit (p_retry_after) is not the recording's fault: it costs no attempt
    attempts = case when p_retry_after is not null then greatest(attempts - 1, 0) else attempts end,
    status = case when p_permanent or (p_retry_after is null and attempts >= 5) then 'failed' else 'queued' end::public.job_status,
    next_attempt_at = now() + make_interval(secs => coalesce(p_retry_after, 30 * power(2, attempts)::int)),
    locked_at = null, last_error = left(p_error, 500)
  where id = p_job returning * into j;
  if j.id is not null then perform public.refresh_recording_status(j.recording_id); end if;
end $$;

---------------------------------------------------------------- search
create function public.madar_norm(t text) returns text language sql immutable set search_path = '' as $$
  select translate(lower(coalesce(t, '')), 'أإآىةًٌٍَُِّْـ', 'ااايه');
$$;

-- security invoker: every branch is filtered by the caller's own RLS policies
create function public.search_all(
  p_q text, p_group uuid, p_subject uuid default null, p_type text default null, p_from timestamptz default null)
returns table (type text, id uuid, title text, snippet text, subject_id uuid, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with q as (select '%' || replace(replace(replace(public.madar_norm(btrim(p_q)),
              '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat),
  r as (
    select 'subject' type, s.id, s.name title, s.description snippet, s.id subject_id, s.created_at
      from public.subjects s, q where s.group_id = p_group
      and public.madar_norm(s.name || ' ' || coalesce(s.description, '')) like q.pat
    union all
    select case when m.category = 'summary' then 'summary' else 'file' end, m.id, m.title, m.description,
           m.subject_id, m.created_at
      from public.materials m, q where m.group_id = p_group
      and public.madar_norm(m.title || ' ' || coalesce(m.description, '') || ' ' || m.file_name) like q.pat
    union all
    select 'lecture', l.id, l.title, l.notes, l.subject_id, l.held_at
      from public.lectures l, q where l.group_id = p_group
      and public.madar_norm(l.title || ' ' || coalesce(l.notes, '')) like q.pat
    union all
    select 'announcement', a.id, a.title, left(a.body, 160), null::uuid, a.created_at
      from public.announcements a, q where a.group_id = p_group
      and public.madar_norm(a.title || ' ' || a.body) like q.pat
    union all
    select 'recording', c.id, c.title,
           (select left(g.text, 160) from public.transcript_segments g
             where g.recording_id = c.id and public.madar_norm(g.text) like q.pat order by g.start_ms limit 1),
           c.subject_id, c.recorded_at
      from public.lecture_recordings c, q
      where public.madar_norm(c.title) like q.pat or exists (
        select 1 from public.transcript_segments g
        where g.recording_id = c.id and public.madar_norm(g.text) like q.pat)
  )
  select * from r
  where (p_subject is null or r.subject_id = p_subject)
    and (p_type is null or r.type = p_type)
    and (p_from is null or r.created_at >= p_from)
  order by r.created_at desc limit 60;
$$;

---------------------------------------------------------------- grants
-- Supabase grants everything to anon/authenticated by default: take it back and grant per column.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant usage on schema public to authenticated, service_role;
grant all on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;

grant select on
  public.profiles, public.platform_admins, public.groups, public.group_members, public.group_invitations,
  public.subjects, public.materials, public.material_submissions, public.lectures, public.lecture_recordings,
  public.recording_parts, public.transcription_jobs, public.transcripts, public.transcript_segments,
  public.ai_summaries, public.chat_messages, public.chat_reads, public.notifications, public.announcements,
  public.favorites, public.reports, public.audit_logs
  to authenticated;

grant update (display_name, university, college, avatar_path) on public.profiles to authenticated;
grant update (name, description, university, college) on public.groups to authenticated;
grant update (revoked_at) on public.group_invitations to authenticated;
grant insert (group_id, name, description, icon), update (name, description, icon), delete on public.subjects to authenticated;
grant insert (id, group_id, subject_id, title, description, category, storage_path, file_name, mime_type, size_bytes),
      update (title, description, category, subject_id), delete on public.materials to authenticated;
grant insert (group_id, subject_id, title, notes, held_at),
      update (subject_id, title, notes, held_at), delete on public.lectures to authenticated;
grant insert (id, group_id, subject_id, lecture_id, title, recorded_at, duration_ms, size_bytes, mime_type,
              language, doctor_permission_at, cloud_consent_at),
      update (title, subject_id, cloud_consent_at, audio_deleted_at), delete on public.lecture_recordings to authenticated;
grant insert (recording_id, idx, storage_path, offset_ms, duration_ms, size_bytes) on public.recording_parts to authenticated;
grant update (text) on public.transcript_segments to authenticated;
grant insert (group_id, body, attachment_path, attachment_name, attachment_mime, attachment_size) on public.chat_messages to authenticated;
grant insert (group_id, last_read_at), update (group_id, last_read_at) on public.chat_reads to authenticated;
grant update (read_at), delete on public.notifications to authenticated;
grant insert (group_id, title, body), update (title, body), delete on public.announcements to authenticated;
grant insert (material_id), delete on public.favorites to authenticated;
grant insert (group_id, target_type, target_id, reason), update (status) on public.reports to authenticated;

grant execute on function
  public.is_admin(), public.is_member(uuid), public.is_leader(uuid), public.shares_group(uuid),
  public.owns_recording(uuid), public.can_read_recording(uuid), public.madar_norm(text),
  public.create_group(text, text, text), public.create_invitation(uuid, int, int), public.accept_invitation(text),
  public.set_member_role(uuid, uuid, public.member_role), public.remove_member(uuid, uuid),
  public.review_material(uuid, text, text), public.delete_chat_message(uuid),
  public.set_recording_shared(uuid, boolean), public.enqueue_transcription(uuid),
  public.retry_transcription(uuid), public.delete_transcript(uuid),
  public.search_all(text, uuid, uuid, text, timestamptz)
  to authenticated;

---------------------------------------------------------------- RLS
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
-- rate_limits has RLS and no policy: unreachable from the client.

create policy read on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_group(id) or public.is_admin());
create policy edit_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and (avatar_path is null or avatar_path like auth.uid() || '/%'));

create policy read_self on public.platform_admins for select to authenticated using (user_id = auth.uid());

create policy read on public.groups for select to authenticated using (public.is_member(id) or public.is_admin());
create policy edit on public.groups for update to authenticated
  using (public.is_leader(id) or public.is_admin()) with check (public.is_leader(id) or public.is_admin());

create policy read on public.group_members for select to authenticated
  using (public.is_member(group_id) or public.is_admin());

create policy read on public.group_invitations for select to authenticated
  using (public.is_leader(group_id) or public.is_admin());
create policy revoke_invite on public.group_invitations for update to authenticated
  using (public.is_leader(group_id) or public.is_admin()) with check (public.is_leader(group_id) or public.is_admin());

create policy read on public.subjects for select to authenticated using (public.is_member(group_id));
create policy add on public.subjects for insert to authenticated with check (public.is_leader(group_id));
create policy edit on public.subjects for update to authenticated
  using (public.is_leader(group_id)) with check (public.is_leader(group_id));
create policy del on public.subjects for delete to authenticated using (public.is_leader(group_id));

create policy read on public.materials for select to authenticated using (
  public.is_member(group_id)
  and (status in ('approved', 'locked') or uploader_id = auth.uid() or public.is_leader(group_id)));
create policy submit on public.materials for insert to authenticated with check (
  public.is_member(group_id) and uploader_id = auth.uid() and status = 'pending'
  and storage_path like group_id || '/' || auth.uid() || '/%');
create policy edit on public.materials for update to authenticated
  using (public.is_leader(group_id) or (uploader_id = auth.uid() and status = 'pending' and public.is_member(group_id)))
  with check (public.is_leader(group_id) or (uploader_id = auth.uid() and status = 'pending'));
create policy del on public.materials for delete to authenticated using (
  public.is_leader(group_id)
  or (uploader_id = auth.uid() and status in ('pending', 'rejected') and public.is_member(group_id)));

create policy read on public.material_submissions for select to authenticated using (
  public.is_leader(group_id)
  or exists (select 1 from public.materials m where m.id = material_id and m.uploader_id = auth.uid()));

create policy read on public.lectures for select to authenticated using (public.is_member(group_id));
create policy add on public.lectures for insert to authenticated with check (public.is_leader(group_id));
create policy edit on public.lectures for update to authenticated
  using (public.is_leader(group_id)) with check (public.is_leader(group_id));
create policy del on public.lectures for delete to authenticated using (public.is_leader(group_id));

-- recordings: private to the owner unless the owner explicitly shared them
create policy read on public.lecture_recordings for select to authenticated using (
  owner_id = auth.uid() or (shared_with_group and public.is_member(group_id)));
create policy add on public.lecture_recordings for insert to authenticated with check (
  owner_id = auth.uid() and not shared_with_group and (group_id is null or public.is_member(group_id)));
create policy edit on public.lecture_recordings for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy del on public.lecture_recordings for delete to authenticated using (owner_id = auth.uid());

create policy read on public.recording_parts for select to authenticated using (public.can_read_recording(recording_id));
create policy add on public.recording_parts for insert to authenticated with check (
  public.owns_recording(recording_id) and storage_path like auth.uid() || '/' || recording_id || '/%');

create policy read on public.transcription_jobs for select to authenticated using (public.owns_recording(recording_id));
create policy read on public.transcripts for select to authenticated using (public.can_read_recording(recording_id));
create policy read on public.transcript_segments for select to authenticated using (public.can_read_recording(recording_id));
create policy edit on public.transcript_segments for update to authenticated
  using (public.owns_recording(recording_id)) with check (public.owns_recording(recording_id));
create policy read on public.ai_summaries for select to authenticated using (public.can_read_recording(recording_id));

create policy read on public.chat_messages for select to authenticated using (public.is_member(group_id));
create policy send on public.chat_messages for insert to authenticated with check (
  public.is_member(group_id) and sender_id = auth.uid() and deleted_at is null
  and (attachment_path is null or attachment_path like group_id || '/' || auth.uid() || '/%'));

create policy read on public.chat_reads for select to authenticated using (public.is_member(group_id));
create policy add on public.chat_reads for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(group_id));
create policy edit on public.chat_reads for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_member(group_id));

create policy read on public.notifications for select to authenticated using (user_id = auth.uid());
create policy edit on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy del on public.notifications for delete to authenticated using (user_id = auth.uid());

create policy read on public.announcements for select to authenticated using (public.is_member(group_id));
create policy add on public.announcements for insert to authenticated
  with check (public.is_leader(group_id) and author_id = auth.uid());
create policy edit on public.announcements for update to authenticated
  using (public.is_leader(group_id)) with check (public.is_leader(group_id));
create policy del on public.announcements for delete to authenticated using (public.is_leader(group_id));

create policy read on public.favorites for select to authenticated using (user_id = auth.uid());
create policy add on public.favorites for insert to authenticated with check (
  user_id = auth.uid() and exists (select 1 from public.materials m where m.id = material_id));
create policy del on public.favorites for delete to authenticated using (user_id = auth.uid());

create policy read on public.reports for select to authenticated using (
  reporter_id = auth.uid() or public.is_leader(group_id) or public.is_admin());
create policy add on public.reports for insert to authenticated
  with check (public.is_member(group_id) and reporter_id = auth.uid() and status = 'open');
create policy resolve on public.reports for update to authenticated
  using (public.is_leader(group_id) or public.is_admin()) with check (public.is_leader(group_id) or public.is_admin());

create policy read on public.audit_logs for select to authenticated using (public.is_leader(group_id) or public.is_admin());

---------------------------------------------------------------- realtime
alter publication supabase_realtime add table public.chat_messages, public.notifications;

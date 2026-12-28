-- MADAR: core schema
create type public.member_role as enum ('member', 'leader');
create type public.content_status as enum ('pending', 'approved', 'rejected', 'locked', 'archived');
create type public.material_category as enum ('summary', 'notes', 'review', 'lecture', 'other');
create type public.recording_status as enum ('uploaded', 'queued', 'transcribing', 'done', 'failed');
create type public.job_status as enum ('queued', 'processing', 'done', 'failed');
create type public.summary_kind as enum ('summary', 'key_points', 'terms', 'questions', 'mcq', 'chapters');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) between 2 and 60),
  university text check (char_length(university) <= 120),
  college text check (char_length(college) <= 120),
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  description text check (char_length(description) <= 500),
  university text,
  college text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.member_role not null default 'member',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index on public.group_members (user_id);

create table public.group_invitations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  token_hash text not null unique,
  created_by uuid references public.profiles (id) on delete set null,
  expires_at timestamptz not null,
  max_uses int not null check (max_uses between 1 and 500),
  uses int not null default 0,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.group_invitations (group_id);

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  description text check (char_length(description) <= 500),
  icon text not null default 'book',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, group_id)
);
create index on public.subjects (group_id);

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  subject_id uuid,
  uploader_id uuid default auth.uid() references public.profiles (id) on delete set null,
  title text not null check (char_length(title) between 2 and 160),
  description text check (char_length(description) <= 1000),
  category public.material_category not null default 'summary',
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) <= 200),
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'image/png', 'image/jpeg', 'image/webp', 'text/plain')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 20971520),
  status public.content_status not null default 'pending',
  rejection_reason text,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (subject_id, group_id) references public.subjects (id, group_id) on delete set null (subject_id)
);
create index on public.materials (group_id, status, created_at desc);
create index on public.materials (subject_id);
create index on public.materials (uploader_id);

-- history of every submission / review decision
create table public.material_submissions (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  status public.content_status not null,
  reason text,
  actor_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.material_submissions (material_id);

create table public.lectures (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  subject_id uuid,
  title text not null check (char_length(title) between 2 and 160),
  notes text check (char_length(notes) <= 2000),
  held_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (subject_id, group_id) references public.subjects (id, group_id) on delete set null (subject_id)
);
create index on public.lectures (group_id, held_at desc);

create table public.lecture_recordings (
  id uuid primary key,                       -- generated on the device: makes sync idempotent
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  group_id uuid references public.groups (id) on delete set null,
  subject_id uuid references public.subjects (id) on delete set null,
  lecture_id uuid references public.lectures (id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  recorded_at timestamptz not null,
  duration_ms bigint not null check (duration_ms >= 0),
  size_bytes bigint not null check (size_bytes >= 0),
  mime_type text not null,
  language text not null default 'auto' check (language in ('auto', 'ar', 'en')),
  doctor_permission_at timestamptz not null, -- user's own declaration, not verified by the app
  cloud_consent_at timestamptz,
  status public.recording_status not null default 'uploaded',
  shared_with_group boolean not null default false,
  shared_at timestamptz,
  audio_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.lecture_recordings (owner_id, recorded_at desc);
create index on public.lecture_recordings (group_id) where shared_with_group;

create table public.recording_parts (
  recording_id uuid not null references public.lecture_recordings (id) on delete cascade,
  idx int not null check (idx between 0 and 200),
  storage_path text not null unique,
  offset_ms bigint not null check (offset_ms >= 0),
  duration_ms bigint not null check (duration_ms >= 0),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 26214400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (recording_id, idx)
);

create table public.transcription_jobs (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null,
  part_idx int not null,
  status public.job_status not null default 'queued',
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recording_id, part_idx),           -- no duplicate transcription of the same part
  foreign key (recording_id, part_idx) references public.recording_parts (recording_id, idx) on delete cascade
);
create index on public.transcription_jobs (status, next_attempt_at);

create table public.transcripts (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null unique references public.lecture_recordings (id) on delete cascade,
  language text,
  provider text,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.transcript_segments (
  id uuid primary key default gen_random_uuid(),
  transcript_id uuid not null references public.transcripts (id) on delete cascade,
  recording_id uuid not null references public.lecture_recordings (id) on delete cascade,
  part_idx int not null,
  seq int not null,
  start_ms bigint not null,
  end_ms bigint not null,
  original_text text not null,               -- provider output, never edited
  text text not null check (char_length(text) <= 5000),
  unclear boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (transcript_id, part_idx, seq)
);
create index on public.transcript_segments (recording_id, start_ms);

create table public.ai_summaries (
  id uuid primary key default gen_random_uuid(),
  recording_id uuid not null references public.lecture_recordings (id) on delete cascade,
  kind public.summary_kind not null,
  content jsonb not null,
  provider text not null,
  model text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recording_id, kind)
);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  sender_id uuid default auth.uid() references public.profiles (id) on delete set null,
  body text check (char_length(body) <= 4000),
  attachment_path text,
  attachment_name text,
  attachment_mime text,
  attachment_size bigint check (attachment_size <= 10485760),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (deleted_at is not null or coalesce(char_length(btrim(body)), 0) > 0 or attachment_path is not null)
);
create index on public.chat_messages (group_id, created_at desc);

create table public.chat_reads (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  group_id uuid references public.groups (id) on delete cascade,
  type text not null,
  data jsonb not null default '{}',
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  author_id uuid default auth.uid() references public.profiles (id) on delete set null,
  title text not null check (char_length(title) between 2 and 160),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.announcements (group_id, created_at desc);

create table public.favorites (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  material_id uuid not null references public.materials (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, material_id)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  reporter_id uuid default auth.uid() references public.profiles (id) on delete set null,
  target_type text not null check (target_type in ('material', 'message')),
  target_id uuid not null,
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.reports (group_id, status);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references public.groups (id) on delete set null,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  target_type text,
  target_id uuid,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.audit_logs (group_id, created_at desc);

create table public.rate_limits (
  user_id uuid not null,
  action text not null,
  window_start timestamptz not null,
  count int not null default 1,
  primary key (user_id, action, window_start)
);

-- supabase/migrations/0001_init.sql

create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  youtube_id text not null unique,
  title text,
  channel_id text,
  channel_title text,
  watch_url text not null,
  published_at timestamptz,
  status text not null default 'new', -- new|queued|processing|transcribed|failed
  last_error text,
  created_at timestamptz default now()
);

create table if not exists public.transcriptions (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos(id) on delete cascade,
  assemblyai_id text unique,
  audio_path text,
  audio_signed_url text,
  language text,
  text text,
  status text not null default 'queued', -- queued|processing|completed|failed
  error text,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique(video_id)
);

create table if not exists public.insights (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos(id) on delete cascade,
  ordinal int not null check (ordinal between 1 and 5),
  insight text not null,
  evidence text,
  confidence numeric,
  created_at timestamptz default now(),
  unique (video_id, ordinal)
);

-- Create a private Storage bucket named 'yt-audio' in the Dashboard

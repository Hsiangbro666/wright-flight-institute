-- 萊特兄弟飛行研究所 — Supabase schema
-- Run this once in Supabase Dashboard → SQL Editor.
--
-- Security model: the browser NEVER talks to Supabase directly.
-- Only the Render backend connects, using the service_role key
-- (kept in Render environment variables, never in GitHub/frontend).
-- RLS is enabled with NO anon/authenticated policies, so direct
-- access with the public anon key is denied by default; the
-- service_role key bypasses RLS and the backend enforces
-- teacher/student ownership on every API request.

create extension if not exists pgcrypto;

create table if not exists public.teachers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null default '',
  password_hash text not null,          -- scrypt hash, created by backend
  created_at timestamptz not null default now()
);

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  name text not null,
  code text not null unique,            -- 6-char join code given to students
  created_at timestamptz not null default now()
);
create index if not exists classes_teacher_idx on public.classes(teacher_id);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  name text not null,                   -- name or nickname only
  seat text not null default '',
  pin_hash text not null,               -- scrypt hash of the student's 4-digit PIN
  created_at timestamptz not null default now(),
  unique (class_id, name, seat)
);
create index if not exists students_class_idx on public.students(class_id);

create table if not exists public.progress (
  student_id uuid primary key references public.students(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,  -- 5 levels: answers, flights, design, reflection
  completion int not null default 0,        -- 0..100, computed by backend
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_interactions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  question text not null,               -- truncated, no personal data
  answer_summary text not null,         -- truncated AI reply for teacher review
  created_at timestamptz not null default now()
);
create index if not exists ai_student_idx on public.ai_interactions(student_id, created_at);

-- Row Level Security: enabled, intentionally no policies.
-- anon/authenticated roles get no access; only service_role (backend) can read/write.
alter table public.teachers enable row level security;
alter table public.classes enable row level security;
alter table public.students enable row level security;
alter table public.progress enable row level security;
alter table public.ai_interactions enable row level security;

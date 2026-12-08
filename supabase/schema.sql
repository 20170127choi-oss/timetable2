-- Supabase 대시보드 > SQL Editor 에 통째로 붙여넣고 Run 하세요.
create extension if not exists pgcrypto;

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  date date not null,
  created_at timestamptz default now()
);

create table if not exists slots (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions(id) on delete cascade,
  period int not null,
  start_time time,
  end_time time,
  unique (session_id, period)
);

create table if not exists presentations (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null unique references slots(id) on delete cascade, -- 칸당 1건
  student_name text not null,
  topic text not null,
  password_hash text not null,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  file_path text,
  file_name text,
  file_uploaded_at timestamptz,
  feedback_status text not null default 'none', -- none | analyzing | done | failed
  feedback jsonb,
  feedback_error text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- RLS 켜기: 정책을 만들지 않으므로 anon 키로는 아무것도 접근할 수 없습니다.
-- 모든 접근은 Vercel 서버 함수가 service_role 키로만 수행합니다.
alter table sessions enable row level security;
alter table slots enable row level security;
alter table presentations enable row level security;

-- 비공개 파일 저장소
insert into storage.buckets (id, name, public)
values ('presentations', 'presentations', false)
on conflict (id) do nothing;

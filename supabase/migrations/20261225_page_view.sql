create table if not exists public.page_view (
  id uuid primary key default gen_random_uuid(),
  created_date timestamptz not null default now(),
  path text not null,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  session_id text,
  is_new_session boolean default false,
  screen_w int
);
alter table public.page_view enable row level security;
create policy page_view_insert on public.page_view for insert to anon, authenticated with check (true);
create policy page_view_read on public.page_view for select to authenticated using (coalesce((auth.jwt()->'user_metadata'->>'role'),'') = 'admin');
create index if not exists page_view_created_idx on public.page_view (created_date desc);

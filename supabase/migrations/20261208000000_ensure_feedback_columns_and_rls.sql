-- Ensure public.feedback has all required columns and RLS policies for private feedback persistence
do $$
begin
  if exists (
    select 1
    from information_schema.tables
    where table_schema = 'public'
      and table_name = 'feedback'
      and table_type = 'BASE TABLE'
  ) then
    alter table public.feedback add column if not exists user_id uuid;
    alter table public.feedback add column if not exists business_id uuid;
    alter table public.feedback add column if not exists customer_name text default 'Anonymous Customer';
    alter table public.feedback add column if not exists customer_email text;
    alter table public.feedback add column if not exists customer_phone text;
    alter table public.feedback add column if not exists rating integer default 3;
    alter table public.feedback add column if not exists feedback_text text default '';
    alter table public.feedback add column if not exists status text default 'unresolved';
    alter table public.feedback add column if not exists notes text default '';
    alter table public.feedback add column if not exists created_at timestamp with time zone default timezone('utc'::text, now());

    alter table public.feedback enable row level security;

    drop policy if exists "Allow public feedback inserts" on public.feedback;
    create policy "Allow public feedback inserts" on public.feedback
      for insert
      to anon, authenticated
      with check (true);

    drop policy if exists "Allow owner feedback select" on public.feedback;
    create policy "Allow owner feedback select" on public.feedback
      for select
      to authenticated
      using (auth.uid() = user_id or auth.uid() = business_id);

    drop policy if exists "Allow owner feedback update" on public.feedback;
    create policy "Allow owner feedback update" on public.feedback
      for update
      to authenticated
      using (auth.uid() = user_id or auth.uid() = business_id);
  end if;
end $$;

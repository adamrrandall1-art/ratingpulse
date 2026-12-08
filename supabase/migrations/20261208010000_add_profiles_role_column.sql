-- Add server-managed role column to profiles for admin RBAC
alter table public.profiles add column if not exists role text not null default 'user';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_role_check'
  ) then
    alter table public.profiles
      add constraint profiles_role_check check (role in ('user', 'admin'));
  end if;
end $$;

create index if not exists idx_profiles_role on public.profiles(role);

-- Backfill any existing profiles marked plan_status = 'admin' to role = 'admin'
update public.profiles
set role = 'admin'
where lower(coalesce(plan_status, '')) = 'admin'
  and role <> 'admin';

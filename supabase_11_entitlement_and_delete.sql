-- 11: server-side paywall inside RLS + complete tenant deletion.
--
-- Before this, the paywall lived only in getCustomerSession (it stops minting a data session once the
-- trial/subscription lapses). A lapsed user could keep refreshing the Supabase session they already
-- held and read/write through PostgREST, and an account created straight against Supabase Auth
-- (no customer row) had no paywall at all. Account deletion also removed only the customer row.

-- True when the caller's tenant may use the product. Mirrors hasAccess() in functions/_shared/security.ts.
-- Crew logins inherit their owner's entitlement; platform admins always pass.
create or replace function public.tenant_entitled() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.current_user_role(), '') = 'admin'
    or exists (
      select 1 from public.customer c
      where lower(c.email) = lower(coalesce(
              (select cm.owner_email from public.crew_member cm where cm.user_id = auth.uid() and cm.active limit 1),
              auth.jwt() ->> 'email'))
        and (c.subscription_status in ('active', 'trialing') or c.trial_ends_at > now())
    );
$$;
revoke all on function public.tenant_entitled() from public, anon;
grant execute on function public.tenant_entitled() to authenticated, service_role;

-- Restrictive policy on every tenant-data table: the existing ownership policies still decide WHICH rows,
-- this decides WHETHER the tenant gets any. (select ...) makes Postgres evaluate it once per statement.
do $$
declare t text;
begin
  foreach t in array array[
    'audit_log','change_order','co_template','cost_preset','crew_cost','daily_log','estimate','invoice','job',
    'job_attachment','job_expense','job_template','leakage_flag','lien_waiver','margin_history','material_item',
    'notification','pdf_record','proposal','selection','subcontractor_po','task','time_entry','warranty'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_entitled', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using ((select public.tenant_entitled())) with check ((select public.tenant_entitled()))',
      t || '_entitled', t);
  end loop;
end $$;

-- Deletes a customer and everything they own: tenant rows, crew members and their logins, the app_user
-- row and the Supabase auth user. Called by the deleteCustomerAccount edge function (service role only).
create or replace function public.delete_tenant(p_customer_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_email text; v_uid uuid; t text; n bigint; total bigint := 0; crew uuid[] := '{}'; ids uuid[]; files text[] := '{}';
begin
  select email into v_email from public.customer where id = p_customer_id;
  if v_email is null then return jsonb_build_object('deleted', false); end if;

  select id into v_uid from auth.users where lower(email) = lower(v_email) limit 1;
  -- Never take a crew login or a platform admin down with a customer that shares its email.
  if v_uid is not null and exists (select 1 from public.app_user where id = v_uid and role in ('admin', 'crew')) then
    v_uid := null;
  end if;

  if v_uid is not null then
    select coalesce(array_agg(user_id), '{}') into crew from public.crew_member where owner_id = v_uid and user_id is not null;
    ids := v_uid || crew;  -- rows and uploads made under crew logins belong to the tenant too
    -- Storage objects can only be removed through the Storage API, so hand the paths back to the edge function.
    select coalesce(array_agg(name), '{}') into files from storage.objects
      where bucket_id = 'attachments' and owner_id = any(ids::text[]);
    for t in
      select c.table_name from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
      where c.table_schema = 'public' and c.column_name = 'created_by_id' and tb.table_type = 'BASE TABLE'
        and c.table_name not in ('customer', 'app_user', 'seo_article', 'seo_topic', 'lead', 'calculator_usage')
    loop
      execute format('delete from public.%I where created_by_id = any($1)', t) using ids;
      get diagnostics n = row_count; total := total + n;
    end loop;
    delete from public.job where user_id = v_uid;            get diagnostics n = row_count; total := total + n;
    delete from public.notification where user_id = v_uid;
    delete from public.proposal where user_id = v_uid;
    delete from public.crew_member where owner_id = v_uid;
    delete from public.app_user where id = v_uid or id = any(crew);
    delete from auth.users where id = v_uid or id = any(crew);
  end if;

  delete from public.customer where id = p_customer_id;
  return jsonb_build_object('deleted', true, 'rows', total, 'auth_user', v_uid is not null, 'crew_logins', coalesce(array_length(crew, 1), 0), 'files', files);
end $$;
revoke all on function public.delete_tenant(uuid) from public, anon, authenticated;
grant execute on function public.delete_tenant(uuid) to service_role;

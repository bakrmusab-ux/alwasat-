-- برنامج الوسط — بيع وشراء الدولار. كل الوصول عن طريق دوال محمية بالرمز.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.members(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  username text unique,
  role text not null default 'user' check (role in ('user','manager')),
  pass_hash text,
  token uuid not null unique default gen_random_uuid(),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_in timestamptz, last_out timestamptz, last_seen timestamptz
);
create table if not exists public.settings(
  id int primary key default 1 check (id=1),
  invite_code text not null,
  channel text not null,
  buy_rate bigint not null default 0,   -- دينار لكل 100 دولار
  sell_rate bigint not null default 0,
  rates_at timestamptz,
  rates_by uuid
);
create table if not exists public.trades(
  id uuid primary key default gen_random_uuid(),
  d date not null,
  kind text not null check (kind in ('buy','sell')),
  name text not null check (length(name) between 1 and 120),
  usd bigint not null check (usd > 0),
  rate bigint not null check (rate > 0),
  iqd bigint not null,
  uid uuid references public.members(id) on delete set null,
  ts timestamptz not null default now()
);
create index if not exists trades_d on public.trades(d);
create table if not exists public.logs(
  id bigserial primary key,
  ts timestamptz not null default now(),
  uid uuid references public.members(id) on delete set null,
  act text not null,
  data jsonb not null default '{}'
);
create index if not exists logs_ts on public.logs(ts desc);
create table if not exists public.archives(
  id uuid primary key default gen_random_uuid(),
  d date not null, ts timestamptz not null default now(),
  uid uuid references public.members(id) on delete set null,
  rows jsonb not null, restored timestamptz
);

alter table public.members enable row level security;
alter table public.settings enable row level security;
alter table public.trades enable row level security;
alter table public.logs enable row level security;
alter table public.archives enable row level security;

create or replace function public._code8() returns text
language sql volatile set search_path=public as $$
  select lpad(((('x'||encode(extensions.gen_random_bytes(4),'hex'))::bit(32)::bigint % 100000000))::text,8,'0');
$$;
insert into public.settings(id,invite_code,channel)
values (1, public._code8(), encode(extensions.gen_random_bytes(12),'hex'))
on conflict (id) do nothing;

insert into public.members(name,username,role,pass_hash)
select 'مازن','مازن','manager',extensions.crypt('1998',extensions.gen_salt('bf'))
where not exists (select 1 from public.members where role='manager');

create or replace function public._auth(tok uuid) returns public.members
language plpgsql security definer set search_path=public as $$
declare m members;
begin
  select * into m from members where token=tok and active;
  if not found then raise exception 'AUTH' using errcode='28000'; end if;
  update members set last_seen=now() where id=m.id and (last_seen is null or last_seen < now()-interval '1 minute');
  return m;
end $$;

create or replace function public._mgr(tok uuid) returns public.members
language plpgsql security definer set search_path=public as $$
declare m members;
begin
  m := _auth(tok);
  if m.role<>'manager' then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  return m;
end $$;

create or replace function public._log(who uuid, a text, x jsonb) returns void
language sql security definer set search_path=public as $$
  insert into logs(uid,act,data) values (who,a,coalesce(x,'{}'::jsonb));
$$;

create or replace function public._session(m public.members) returns jsonb
language sql security definer set search_path=public as $$
  select jsonb_build_object('token',m.token,'id',m.id,'name',m.name,'role',m.role,
    'channel',(select channel from settings where id=1));
$$;

create or replace function public._iqd(u bigint, r bigint) returns bigint
language sql immutable as $$ select round(u::numeric*r/100)::bigint $$;

-- ---------- auth ----------
create or replace function public.manager_login(u text, p text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare m members; k text := lower(trim(u));
begin
  if k='mazen' then k:='مازن'; end if;
  select * into m from members where lower(username)=k and active and pass_hash is not null;
  if not found or m.pass_hash <> extensions.crypt(p, m.pass_hash) then
    perform pg_sleep(0.6); raise exception 'BADLOGIN';
  end if;
  return _session(m);
end $$;

create or replace function public.join_team(code text, nm text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare m members; n text := trim(nm);
begin
  if code is null or regexp_replace(translate(code,'٠١٢٣٤٥٦٧٨٩','0123456789'),'\D','','g') <> (select invite_code from settings where id=1) then
    perform pg_sleep(0.6); raise exception 'BADCODE';
  end if;
  if length(n)<2 or length(n)>40 then raise exception 'BADNAME'; end if;
  insert into members(name) values (n) returning * into m;
  perform _log(m.id,'join',jsonb_build_object('name',n));
  return _session(m);
end $$;

create or replace function public.whoami(tok uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare m members;
begin m := _auth(tok); return _session(m); end $$;

create or replace function public.change_pass(tok uuid, oldp text, newp text) returns void
language plpgsql security definer set search_path=public as $$
declare m members;
begin
  m := _mgr(tok);
  if m.pass_hash <> extensions.crypt(oldp,m.pass_hash) then raise exception 'BADLOGIN'; end if;
  if length(newp)<4 then raise exception 'SHORT'; end if;
  update members set pass_hash=extensions.crypt(newp,extensions.gen_salt('bf')) where id=m.id;
end $$;

create or replace function public.mark(tok uuid, st text) returns void
language plpgsql security definer set search_path=public as $$
declare m members; last timestamptz;
begin
  m := _auth(tok);
  if st='in' then
    update members set last_in=now() where id=m.id;
    select max(ts) into last from logs where uid=m.id and act='open';
    if last is null or last < now()-interval '3 minutes' then perform _log(m.id,'open','{}'); end if;
  else
    update members set last_out=now() where id=m.id;
    perform _log(m.id,'close','{}');
  end if;
end $$;

-- ---------- rates ----------
create or replace function public.get_rates(tok uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  perform _auth(tok);
  return (select jsonb_build_object('buy',s.buy_rate,'sell',s.sell_rate,'at',s.rates_at,'who',m.name)
          from settings s left join members m on m.id=s.rates_by where s.id=1);
end $$;

create or replace function public.set_rates(tok uuid, b bigint, s bigint) returns void
language plpgsql security definer set search_path=public as $$
declare m members; o settings;
begin
  m := _mgr(tok);
  if b<=0 or s<=0 then raise exception 'BADRATE'; end if;
  select * into o from settings where id=1;
  update settings set buy_rate=b, sell_rate=s, rates_at=now(), rates_by=m.id where id=1;
  perform _log(m.id,'rates',jsonb_build_object('buy',b,'sell',s,'old_buy',o.buy_rate,'old_sell',o.sell_rate));
end $$;

-- ---------- trades ----------
create or replace function public.get_day(tok uuid, day date) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  perform _auth(tok);
  return coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'kind',t.kind,'name',t.name,'usd',t.usd,'rate',t.rate,'iqd',t.iqd,
     'by',t.uid,'who',m.name,'ts',t.ts) order by t.ts)
   from trades t left join members m on m.id=t.uid where t.d=day),'[]'::jsonb);
end $$;

create or replace function public.recent_names(tok uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  perform _auth(tok);
  return coalesce((select jsonb_agg(name) from (select name from trades group by name order by max(ts) desc limit 400) s),'[]'::jsonb);
end $$;

create or replace function public.add_trade(tok uuid, day date, k text, nm text, u bigint, r bigint) returns uuid
language plpgsql security definer set search_path=public as $$
declare m members; nid uuid;
begin
  m := _auth(tok);
  if k not in ('buy','sell') or u<=0 or r<=0 then raise exception 'BADINPUT'; end if;
  insert into trades(d,kind,name,usd,rate,iqd,uid) values (day,k,trim(nm),u,r,_iqd(u,r),m.id) returning id into nid;
  perform _log(m.id,'add',jsonb_build_object('d',day,'kind',k,'name',trim(nm),'usd',u,'rate',r,'iqd',_iqd(u,r)));
  return nid;
end $$;

create or replace function public.update_trade(tok uuid, tid uuid, k text, nm text, u bigint, r bigint) returns void
language plpgsql security definer set search_path=public as $$
declare m members; t trades;
begin
  m := _auth(tok);
  select * into t from trades where id=tid;
  if not found then raise exception 'NOTFOUND'; end if;
  if m.role<>'manager' and t.uid is distinct from m.id then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if k not in ('buy','sell') or u<=0 or r<=0 then raise exception 'BADINPUT'; end if;
  update trades set kind=k, name=trim(nm), usd=u, rate=r, iqd=_iqd(u,r) where id=tid;
  perform _log(m.id,'edit',jsonb_build_object('d',t.d,'kind',k,'name',trim(nm),'usd',u,'rate',r,'from_usd',t.usd,'from_rate',t.rate));
end $$;

create or replace function public.delete_trade(tok uuid, tid uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare m members; t trades;
begin
  m := _auth(tok);
  select * into t from trades where id=tid;
  if not found then return null; end if;
  if m.role<>'manager' and t.uid is distinct from m.id then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  delete from trades where id=tid;
  perform _log(m.id,'del',jsonb_build_object('d',t.d,'kind',t.kind,'name',t.name,'usd',t.usd,'rate',t.rate,'iqd',t.iqd));
  return to_jsonb(t);
end $$;

create or replace function public.undo_delete(tok uuid, r jsonb) returns void
language plpgsql security definer set search_path=public as $$
declare m members; t trades;
begin
  m := _auth(tok);
  t := jsonb_populate_record(null::trades,r);
  if m.role<>'manager' and t.uid is distinct from m.id then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  insert into trades select t.* on conflict (id) do nothing;
  perform _log(m.id,'add',jsonb_build_object('d',t.d,'kind',t.kind,'name',t.name,'usd',t.usd,'rate',t.rate,'iqd',t.iqd));
end $$;

create or replace function public.reset_day(tok uuid, day date) returns int
language plpgsql security definer set search_path=public as $$
declare m members; n int; aid uuid;
begin
  m := _mgr(tok);
  select count(*) into n from trades where d=day;
  if n=0 then return 0; end if;
  insert into archives(d,uid,rows) select day,m.id,jsonb_agg(to_jsonb(t)) from trades t where t.d=day returning id into aid;
  delete from trades where d=day;
  perform _log(m.id,'reset',jsonb_build_object('d',day,'aid',aid,'count',n));
  return n;
end $$;

create or replace function public.restore_day(tok uuid, aid uuid) returns date
language plpgsql security definer set search_path=public as $$
declare m members; a archives; n int;
begin
  m := _mgr(tok);
  select * into a from archives where id=aid and restored is null;
  if not found then raise exception 'NOTFOUND'; end if;
  insert into trades select * from jsonb_populate_recordset(null::trades,a.rows) on conflict (id) do nothing;
  get diagnostics n = row_count;
  update archives set restored=now() where id=aid;
  perform _log(m.id,'restore',jsonb_build_object('d',a.d,'aid',aid,'count',n));
  return a.d;
end $$;

-- ---------- manager views ----------
create or replace function public.get_log(tok uuid, day date) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  perform _mgr(tok);
  delete from logs where ts < now()-interval '90 days';
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('id',l.id,'ts',l.ts,'act',l.act,'data',l.data,'by',l.uid,'who',m.name,
      'restored',(select a.restored is not null from archives a where a.id::text=l.data->>'aid')) x
    from logs l left join members m on m.id=l.uid where (l.ts at time zone 'Asia/Baghdad')::date=day order by l.ts desc limit 1000) s),'[]'::jsonb);
end $$;

create or replace function public.team(tok uuid, day date) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
  perform _mgr(tok);
  return jsonb_build_object(
    'invite',(select invite_code from settings where id=1),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'role',m.role,'active',m.active,
        'last_in',m.last_in,'last_out',m.last_out,'last_seen',m.last_seen,
        'n',(select count(*) from trades t where t.uid=m.id and t.d=day),
        'buy_usd',(select coalesce(sum(usd),0) from trades t where t.uid=m.id and t.d=day and kind='buy'),
        'buy_iqd',(select coalesce(sum(iqd),0) from trades t where t.uid=m.id and t.d=day and kind='buy'),
        'sell_usd',(select coalesce(sum(usd),0) from trades t where t.uid=m.id and t.d=day and kind='sell'),
        'sell_iqd',(select coalesce(sum(iqd),0) from trades t where t.uid=m.id and t.d=day and kind='sell'))
       order by m.role desc, m.active desc, m.last_seen desc nulls last) from members m),'[]'::jsonb));
end $$;

create or replace function public.set_active(tok uuid, mid uuid, on_ boolean) returns void
language plpgsql security definer set search_path=public as $$
declare m members; t members;
begin
  m := _mgr(tok);
  select * into t from members where id=mid;
  if not found or t.role='manager' then raise exception 'FORBIDDEN'; end if;
  update members set active=on_, token=case when on_ then token else gen_random_uuid() end where id=mid;
  perform _log(m.id,case when on_ then 'enable' else 'kick' end,jsonb_build_object('name',t.name));
end $$;

create or replace function public.new_invite(tok uuid) returns text
language plpgsql security definer set search_path=public as $$
declare m members; c text := _code8();
begin
  m := _mgr(tok);
  update settings set invite_code=c where id=1;
  perform _log(m.id,'invite','{}');
  return c;
end $$;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
grant execute on function public.manager_login(text,text), public.join_team(text,text), public.whoami(uuid),
  public.change_pass(uuid,text,text), public.mark(uuid,text), public.get_rates(uuid), public.set_rates(uuid,bigint,bigint),
  public.get_day(uuid,date), public.recent_names(uuid), public.add_trade(uuid,date,text,text,bigint,bigint),
  public.update_trade(uuid,uuid,text,text,bigint,bigint), public.delete_trade(uuid,uuid), public.undo_delete(uuid,jsonb),
  public.reset_day(uuid,date), public.restore_day(uuid,uuid), public.get_log(uuid,date), public.team(uuid,date),
  public.set_active(uuid,uuid,boolean), public.new_invite(uuid)
to anon, authenticated;

begin;

create table if not exists public.reading_consents (
  user_id uuid primary key references auth.users on delete cascade,
  version text not null check (version = '2026-12-02'),
  accepted_at timestamptz not null default now()
);
create table if not exists public.reading_questions (
  question_id bigint not null, version integer not null,
  article_id text not null, content jsonb not null,
  primary key (question_id, version)
);
create table if not exists public.reading_articles (
  id text primary key, content jsonb not null
);
create table if not exists public.reading_answers (
  user_id uuid not null references auth.users on delete cascade,
  report_id bigint not null, question_id bigint not null, version integer not null,
  answer jsonb not null, status text not null check(status in ('正确','答错','部分正确','未作答')),
  score numeric not null, imported_at timestamptz not null default now(),
  primary key(user_id,report_id,question_id)
);
create index if not exists reading_answers_lookup on public.reading_answers(user_id,question_id,version);
create schema if not exists reading_private;
revoke all on schema reading_private from public, anon, authenticated;
create table if not exists reading_private.tickets (
  user_id uuid primary key references auth.users on delete cascade,
  ticket uuid not null unique, digest text not null, expires_at timestamptz not null
);
create table if not exists public.reading_progress (
  user_id uuid primary key references auth.users on delete cascade,
  revision integer not null check(revision>0), snapshot jsonb not null
);
alter table public.reading_consents enable row level security;
alter table public.reading_questions enable row level security;
alter table public.reading_articles enable row level security;
alter table public.reading_answers enable row level security;
alter table public.reading_progress enable row level security;
alter table reading_private.tickets enable row level security;
revoke all on public.reading_consents,public.reading_questions,public.reading_articles,
 public.reading_answers,public.reading_progress from public,anon,authenticated;
grant select on public.reading_consents,public.reading_questions,public.reading_articles,
 public.reading_answers,public.reading_progress to authenticated;
grant insert(user_id,version) on public.reading_consents to authenticated;
drop policy if exists consent_self on public.reading_consents;
create policy consent_self on public.reading_consents for select to authenticated using(user_id=(select auth.uid()));
drop policy if exists accept_self on public.reading_consents;
create policy accept_self on public.reading_consents for insert to authenticated with check(user_id=(select auth.uid()));
create or replace function public.reading_allowed() returns boolean language sql stable
security invoker set search_path='' as $$
 select exists(select 1 from public.reading_consents where user_id=auth.uid() and version='2026-12-02')
$$;
drop policy if exists answers_self on public.reading_answers;
create policy answers_self on public.reading_answers for select to authenticated
 using(user_id=(select auth.uid()) and (select public.reading_allowed()));
drop policy if exists own_question on public.reading_questions;
create policy own_question on public.reading_questions for select to authenticated using(exists(
 select 1 from public.reading_answers a where a.question_id=reading_questions.question_id and a.version=reading_questions.version
 and a.user_id=(select auth.uid())));
drop policy if exists own_article on public.reading_articles;
create policy own_article on public.reading_articles for select to authenticated using(exists(
 select 1 from public.reading_questions q where q.article_id=reading_articles.id));
drop policy if exists progress_self on public.reading_progress;
create policy progress_self on public.reading_progress for select to authenticated using(user_id=(select auth.uid()) and (select public.reading_allowed()));

create or replace function public.reading_ticket(body_hash text) returns uuid language plpgsql
security definer set search_path='' as $$
declare t uuid:=gen_random_uuid();
begin
 if auth.uid() is null or not public.reading_allowed() or body_hash is null or body_hash !~ '^[0-9a-f]{64}$' then raise exception '请先同意协议或重新读取报告'; end if;
 insert into reading_private.tickets values(auth.uid(),t,body_hash,now()+interval '5 minutes')
 on conflict(user_id) do update set ticket=excluded.ticket,digest=excluded.digest,expires_at=excluded.expires_at;
 return t;
end $$;

create table if not exists reading_private.enrollments (
 claim_hash text primary key, body jsonb not null, expires_at timestamptz not null
);
alter table reading_private.enrollments enable row level security;
create index if not exists reading_enrollment_expiry on reading_private.enrollments(expires_at);
create or replace function reading_private.validate_report(doc jsonb) returns void
language plpgsql set search_path='' as $$
begin
 if jsonb_typeof(doc->'rows') is distinct from 'array' or jsonb_array_length(doc->'rows') not between 1 and 1000
 or coalesce(doc->>'report','') !~ '^[1-9][0-9]{0,14}$' then raise exception '报告格式不匹配'; end if;
 if (doc - 'rows' - 'report') <> '{}'::jsonb or exists(select 1 from jsonb_array_elements(doc->'rows') r
 where (r - 'id' - 'v' - 'answer' - 'score' - 'status') <> '{}'::jsonb) then raise exception '报告含有未支持的字段'; end if;
 if exists(select 1 from jsonb_to_recordset(doc->'rows') as r(id bigint,v integer,answer jsonb,status text,score numeric)
 where id is null or id<=0 or v is null or v<0 or score is null or score not between 0 and 100 or status is null or status not in ('正确','答错','部分正确','未作答')
 or jsonb_typeof(answer) is distinct from 'array' or jsonb_array_length(answer)>20
 or exists(select 1 from jsonb_array_elements(answer) el where jsonb_typeof(el)<>'string' or length(el#>>'{}')>512))
 then raise exception '题目格式不匹配'; end if;

 if (select count(distinct (r->>'id')::bigint) from jsonb_array_elements(doc->'rows') r)<>jsonb_array_length(doc->'rows')
 then raise exception '题号重复'; end if;
end $$;
create or replace function reading_private.store_report(owner_id uuid,doc jsonb) returns integer
language plpgsql set search_path='' as $$
declare n integer;
begin
 insert into public.reading_answers(user_id,report_id,question_id,version,answer,status,score)
 select owner_id,(doc->>'report')::bigint,id,v,answer,status,score from jsonb_to_recordset(doc->'rows') as r(id bigint,v integer,answer jsonb,status text,score numeric)
 on conflict(user_id,report_id,question_id) do update set version=excluded.version,answer=excluded.answer,status=excluded.status,score=excluded.score,imported_at=now();

 get diagnostics n=row_count;return n;
end $$;

-- A pending first import carries no permanent login credential.
create or replace function public.reading_stage(claim_hash text,body text) returns integer
language plpgsql security definer set search_path='' as $$
declare doc jsonb;
begin
 if claim_hash is null or claim_hash !~ '^[0-9a-f]{64}$' or body is null or octet_length(body)>500000 then raise exception '无效的首次导入'; end if;
 doc:=body::jsonb;
 perform reading_private.validate_report(doc);
 perform pg_advisory_xact_lock(19624031);
 delete from reading_private.enrollments where expires_at<=now();
 if (select count(*) from reading_private.enrollments)>=256 then raise exception '导入繁忙，请稍后重试'; end if;
 insert into reading_private.enrollments values(claim_hash,doc,now()+interval '10 minutes')
 on conflict do nothing;
 if not exists(select 1 from reading_private.enrollments e where e.claim_hash=reading_stage.claim_hash and e.body=doc)
 then raise exception '请重新读取报告'; end if;
 return jsonb_array_length(doc->'rows');
end $$;
revoke all on function public.reading_stage(text,text) from public,anon,authenticated;
grant execute on function public.reading_stage(text,text) to anon;

-- Dedicated project. Reject public Auth signups without an imported report.
create or replace function reading_private.claim_first_report() returns trigger language plpgsql
security definer set search_path='' as $$
declare secret text:=new.raw_user_meta_data->>'reading_claim'; doc jsonb;
begin
 if coalesce(new.email,'') !~ '^[a-f0-9]{64}@reading[.]invalid$' or secret is null or secret !~ '^[a-f0-9-]{36}$'
 then raise exception '请先导入本人报告'; end if;
 delete from reading_private.enrollments where claim_hash=encode(sha256(convert_to(secret,'UTF8')),'hex') and expires_at>now() returning body into doc;
 if doc is null then raise exception '导入已过期或已使用'; end if;
 perform reading_private.store_report(new.id,doc);
 return new;
end $$;
drop trigger if exists reading_claim_first_import on auth.users;
create trigger reading_claim_first_import after insert on auth.users for each row execute function reading_private.claim_first_report();
revoke all on all functions in schema reading_private from public,anon,authenticated;

create or replace function public.reading_import(pass uuid, body text) returns integer language plpgsql
security definer set search_path='' as $$
declare owner_id uuid; doc jsonb; n int;
begin
 if body is null or octet_length(body)>500000 then raise exception '报告过大或为空'; end if;
 delete from reading_private.tickets where ticket=pass and expires_at>now()
 and digest=encode(sha256(convert_to(body,'UTF8')),'hex') returning user_id into owner_id;
 if owner_id is null or not exists(select 1 from public.reading_consents where user_id=owner_id and version='2026-12-02') then raise exception '采集许可已失效，请重新导入'; end if;
 doc:=body::jsonb;
 perform reading_private.validate_report(doc); return reading_private.store_report(owner_id,doc);
end $$;

create or replace function public.reading_save(expected integer, value jsonb) returns integer language plpgsql
security definer set search_path='' as $$
declare rev integer;
begin
 if auth.uid() is null or not public.reading_allowed() or expected is null or expected<0 or jsonb_typeof(value) is distinct from 'object' or octet_length(value::text)>8000000 then raise exception '无法保存此进度'; end if;
 if expected=0 then
 insert into public.reading_progress values(auth.uid(),1,value) on conflict do nothing returning revision into rev;
 else
 update public.reading_progress set revision=revision+1,snapshot=value where user_id=auth.uid() and revision=expected returning revision into rev;
 end if;
 if rev is null then raise exception '另一台设备已更新进度，请先导出本机备份，再重新加载云端记录'; end if;
 return rev;
end $$;
revoke all on function public.reading_allowed(),public.reading_ticket(text),public.reading_import(uuid,text),public.reading_save(integer,jsonb) from public,anon,authenticated;
grant execute on function public.reading_allowed(),public.reading_ticket(text),public.reading_save(integer,jsonb) to authenticated;
grant execute on function public.reading_import(uuid,text) to anon,authenticated;
commit;

begin;
do $test$
declare cfo uuid:=gen_random_uuid(); svp uuid:=gen_random_uuid(); asset uuid:=gen_random_uuid(); pm uuid:=gen_random_uuid(); red uuid:=gen_random_uuid(); peer uuid:=gen_random_uuid(); result jsonb; actor uuid; target uuid; pos text; wk date:='2026-12-07';
begin
 insert into auth.users(id,email) values(cfo,'qa-score-cfo@example.invalid'),(svp,'qa-score-svp@example.invalid'),(asset,'qa-score-asset@example.invalid'),(pm,'qa-score-pm@example.invalid'),(red,'qa-score-red@example.invalid'),(peer,'qa-score-peer@example.invalid');
 insert into compass_private.positions(id,title,department,departments,roles) values
 ('qa-score-red','QA secondary RED staff','Operations',array['Operations','Real Estate Development','Finance'],array['olt']),
 ('qa-score-peer','QA unrelated peer','Human Resources',array['Human Resources'],array['olt']);
 for actor,pos in select * from (values
 (cfo,(select id from compass_private.positions where title='Chief Financial Officer' and active limit 1)),
 (svp,(select id from compass_private.positions where title='Sr. VP of Real Estate Development' and active limit 1)),
 (asset,(select id from compass_private.positions where title='Asset Manager' and active limit 1)),
 (pm,(select id from compass_private.positions where title='Property Manager' and active limit 1)),
 (red,'qa-score-red'),(peer,'qa-score-peer')) x(uid,pid)
 loop
  if pos is null then raise exception 'Missing test position';end if;
  insert into compass_private.members(user_id,position_title,roles,departments,primary_position_id,write_metrics)
   select actor,title,'{}',departments,id,false from compass_private.positions where id=pos;
  insert into compass_private.position_assignments values(actor,pos);
 end loop;
 foreach target in array array[asset,pm,red] loop
  insert into compass_private.person_weekly_reports(user_id,week,draft,submitted,expected) values(target,wk,'{}','{}',false);
  insert into compass_private.person_weekly_points(user_id,week,points,outcome) values(target,wk,3,'on_time');
 end loop;
 perform set_config('request.jwt.claim.sub',cfo::text,true);
 result:=public.compass_weekly_context(wk);
 if not (result->'headDepartments' ? 'Property Management') then raise exception 'CFO missing PM head scope';end if;
 foreach target in array array[asset,pm] loop
  if not exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=target::text and (p->>'points')::int=103) then raise exception 'CFO missing manager balance';end if;
  if not exists(select 1 from jsonb_array_elements(result->'events') e where e->>'userId'=target::text and (e->>'points')::int=3) then raise exception 'CFO missing manager events';end if;
 end loop;
 if exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=red::text and p->>'points' is not null) or exists(select 1 from jsonb_array_elements(result->'events') e where e->>'userId'=red::text) then raise exception 'CFO saw secondary-only Finance scores';end if;
 perform set_config('request.jwt.claim.sub',svp::text,true);
 result:=public.compass_weekly_context(wk);
 if exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=red::text and p->>'points' is not null) or exists(select 1 from jsonb_array_elements(result->'events') e where e->>'userId'=red::text) then raise exception 'SVP saw secondary-only RED scores';end if;
 -- A second RED position is not the primary position and must not grant score access.
 insert into compass_private.position_assignments select red,id from compass_private.positions where title='Director of Project Management' and active limit 1;
 result:=public.compass_weekly_context(wk);
 if exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=red::text and p->>'points' is not null) then raise exception 'Secondary position granted score access';end if;
 update compass_private.positions set department='Real Estate Development' where id='qa-score-red';
 result:=public.compass_weekly_context(wk);
 if not exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=red::text and (p->>'points')::int=103) then raise exception 'SVP missing primary RED balance';end if;
 if not exists(select 1 from jsonb_array_elements(result->'events') e where e->>'userId'=red::text) then raise exception 'SVP missing RED events';end if;
 if exists(select 1 from jsonb_array_elements(result->'events') e where e->>'userId'=pm::text) then raise exception 'SVP saw unrelated PM events';end if;
 if not exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=red::text and p->'departments'='["Real Estate Development"]'::jsonb) then raise exception 'Scoreboard grouping retained secondary departments';end if;
 update compass_private.members set primary_position_id=null where user_id=red;
 result:=public.compass_weekly_context(wk);
 if exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'=red::text and p->>'points' is not null) or exists(select 1 from jsonb_array_elements(result->'events') e where e->>'userId'=red::text) then raise exception 'Missing primary position granted score access';end if;
 perform set_config('request.jwt.claim.sub',peer::text,true);
 result:=public.compass_weekly_context(wk);
 if exists(select 1 from jsonb_array_elements(result->'people') p where p->>'id'<>peer::text and p->>'points' is not null) then raise exception 'Peer saw another balance';end if;
 if exists(select 1 from jsonb_array_elements(result->'events') e where e->>'userId'<>peer::text) then raise exception 'Peer saw another event';end if;
 perform set_config('request.jwt.claim.sub',svp::text,true);
 delete from compass_private.position_assignments where user_id=svp;
 if cardinality(compass_private.submission_head_departments())<>0 then raise exception 'Revoked head retained scope';end if;
end;$test$;
rollback;

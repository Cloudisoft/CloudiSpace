-- HR and Marketing get tasks too. Only a manager or the global admin gives a
-- task to someone; everyone else hands over their own, with a reason.
delete from public.role_permissions rp using public.roles r, public.permissions p
where rp.role_id = r.id and rp.permission_id = p.id and r.is_system_role and r.name = 'ADMIN' and p.key = 'tasks.assign';

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.key in ('tasks.view', 'tasks.transfer')
where r.is_system_role and r.name in ('HR', 'MARKETING')
on conflict do nothing;

-- Having tasks of one's own is no reason to see the whole company.
create or replace function public.current_user_sees_colleagues() returns boolean language sql stable security definer set search_path = public as $$
  select person_may(auth.uid(), array['users.manage', 'employees.view_all', 'employees.view_team', 'crm.view', 'crm.view_team', 'crm.view_all',
    'projects.view', 'projects.view_team', 'projects.view_all', 'tasks.view_team', 'tasks.view_all', 'finance.view']);
$$;

-- Those people do see the names of whoever works with them on a task.
create or replace function public.colleagues() returns table (id uuid, full_name text, takes_tasks boolean)
language sql stable security definer set search_path = public as $$
  select u.id, coalesce(nullif(u.full_name, ''), u.email), person_may(u.id, array['tasks.view', 'tasks.view_team', 'tasks.view_all'])
  from users u
  where u.organization_id = current_user_organization_id() and u.status = 'active'
    and (current_user_sees_colleagues() or u.id = auth.uid()
      or u.id = (select e.manager_id from employees e where e.user_id = auth.uid() and e.organization_id = u.organization_id limit 1)
      or exists (select 1 from tasks t where t.organization_id = u.organization_id and t.assignee_id = auth.uid() and (
        u.id in (t.created_by, t.reviewer_id)
        or exists (select 1 from task_comments c where c.task_id = t.id and c.created_by = u.id)
        or exists (select 1 from task_events e where e.task_id = t.id and u.id in (e.created_by, e.from_user)))))
  order by 2;
$$;

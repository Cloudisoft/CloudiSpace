# Checklist

"Verified" means it ran against a real Postgres database, by an automated test or in a browser.

## Done and verified

- [x] All 84 migrations on the owner's Supabase project: 99 tables, all with row level security, none readable without signing in
- [x] Sign-up, sign-in, invitations, roles; separation of organizations
- [x] CRM Today list, follow-up plans, web forms, CSV import, duplicate warning, forecast and results per source and person
- [x] Tasks for every role; only managers and the global admin assign them
- [x] Task updates with notes, files and status; hand over with a reason, assign and take back; full history
- [x] HR and Marketing roles that see their own area only
- [x] CloudiSpace logo and its colors
- [x] Access to single clients for managers and employees: view, edit or full
- [x] Command center with filters by period, department, person, client and project
- [x] CRM: board, list, timeline, follow-ups, assignment, lost reasons, won lead to client and project
- [x] Projects with team; tasks with checklist, dependencies, review, hours, comments
- [x] HR: employees, departments, attendance, leave with allowances, salaries, payroll, payslips, private documents
- [x] Finance: invoices, payments, refunds, expenses, revenue targets
- [x] Search, notifications, access check on every page
- [x] Cloudi: chat, agents with versions and rollback, approvals, activity, costs, budget, growth plan (tested with a stand-in for the AI provider)
- [x] AI dialer data: lists, contacts, agents, calls; finished calls appear on the CRM lead

## Built, not yet tried with a real account

- [ ] Email to a lead from the CRM (tested with a stand-in mail server)
- [ ] A live call through Vapi
- [ ] A live call in India through Plivo and pipecat-service
- [ ] A live answer from the AI provider

## Next

- [ ] Official Cloudisoft logo and Cloudi mascot (files needed from the owner)
- [ ] Marketing: campaigns, content calendar, publishing after approval
- [ ] Email: connected mailboxes, templates, sending after approval
- [ ] Skills registry with review before use
- [ ] Market research from outside sources
- [ ] Development agent, limited to pull requests
- [ ] Workflow automation

Not included: payroll does not calculate taxes, and marking it as paid sends no money.

## Log

- **Signing in**: a failed sign-in now offers an account, the invitation or a new password. Fixed: signing up twice before confirming deleted the account and left an empty company behind.
- **Table access**: migration 84. Newer Supabase projects do not open tables to signed-in users by themselves; 64 older tables relied on it. Tests now use the stricter defaults.
- **CRM selling tools**: migrations 82 and 83. Found and fixed: a lead that an employee added belonged to nobody.
- **Dialer** imported; India routed through Plivo, other countries through Vapi.
- **Business core, HR, finance, Cloudi**: schema, API and real-database tests.
- **App**: all pages for the above; renamed to CloudiSpace, powered by Cloudisoft; new look.
- **Fixed**: export history listed call record exports to everyone who may see contacts.
- **Client access**: levels per client and person. Seeing a record no longer allows adding notes, comments or tasks to it.
- **Fixed**: two companies with the same name signing up at the same moment.
- **Fixed**: the request limit counted per address, so people in one office could lock each other out. It now counts per person.

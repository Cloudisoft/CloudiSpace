import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Building2, Plus } from 'lucide-react';
import type { Client } from '@cloudios/shared';
import { choices, Empty, Loaded, Modal, PageHeader, RecordForm, Status, Table } from '../../components/kit';
import { Button, Input } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useBusiness, usePeople, useSave } from '../../hooks/useBusiness';

export function ClientsPage(): JSX.Element {
  const { hasPermission } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [editing, setEditing] = useState<Client | 'new' | null>(null);
  const { options, nameOf } = usePeople();
  const clients = useBusiness<Client[]>('/business/clients', { q, page_size: 500 });
  const save = useSave();
  const current = editing === 'new' ? null : editing;
  const canEdit = hasPermission('crm.edit');
  return (
    <div>
      <PageHeader title="Clients" note="A won lead becomes a client by itself. You can also add one here.">
        {hasPermission('crm.create') && <Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> New client</Button>}
      </PageHeader>
      <Input type="search" aria-label="Search clients" placeholder="Search" className="mb-4 max-w-xs" value={q} onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })} />
      <Loaded query={clients} empty={<Empty icon={Building2} title={q ? 'No client matches' : 'No clients yet'} text={q ? 'Try another name.' : 'Win a lead or add a client.'} />}>
        {(rows) => (
          <Table rows={rows} onRow={canEdit ? setEditing : undefined} columns={[
            { label: 'Client', cell: (c) => c.name }, { label: 'Contact', cell: (c) => c.contact_name }, { label: 'Email', cell: (c) => c.email }, { label: 'Phone', cell: (c) => c.phone },
            { label: 'Owner', cell: (c) => nameOf(c.owner_id) }, { label: 'Status', cell: (c) => <Status value={c.status} /> },
          ]} />
        )}
      </Loaded>
      {editing && (
        <Modal title={current ? 'Edit client' : 'New client'} onClose={() => setEditing(null)}>
          <RecordForm submit="Save" onCancel={() => setEditing(null)}
            fields={[
              { name: 'name', label: 'Name', required: true, value: current?.name }, { name: 'contact_name', label: 'Contact', value: current?.contact_name },
              { name: 'email', label: 'Email', type: 'email', half: true, value: current?.email }, { name: 'phone', label: 'Phone', type: 'tel', half: true, value: current?.phone },
              { name: 'owner_id', label: 'Owner', type: 'select', options, half: true, value: current?.owner_id },
              { name: 'status', label: 'Status', type: 'select', required: true, options: choices(['active', 'inactive']), half: true, value: current?.status ?? 'active' },
            ]}
            onSubmit={async (body) => { await save.mutateAsync(current ? { method: 'patch', path: `/business/clients/${current.id}`, body } : { path: '/business/clients', body }); setEditing(null); }} />
        </Modal>
      )}
    </div>
  );
}

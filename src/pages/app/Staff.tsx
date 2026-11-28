import { useEffect, useState } from 'react';
import { Field, Modal, PageTitle, useAction } from '../../components/ui';
import { ROLE_LABEL } from '../../lib/session';
import type { Role, User } from '../../lib/types';
import { createStaff, resetStaffPassword } from '../../services/auth';
import { db } from '../../services/db';
import { useApp } from './ctx';

const ROLE_HELP: Record<Exclude<Role, 'owner'>, string> = {
  manager: 'Everything except staff logins and settings',
  waiter: 'Dashboard, tables, kitchen and guests',
  kitchen: 'Kitchen display (KOTs) only',
};

export default function Staff() {
  const { restaurant, user } = useApp();
  const run = useAction();
  const [users, setUsers] = useState<User[]>([]);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: '', email: '', phone: '', role: 'waiter' as Role });
  const [inviteUrl, setInviteUrl] = useState('');

  const load = () => db.listUsers(restaurant.id).then((u) => setUsers(u.sort((a, b) => a.createdAt - b.createdAt)));
  useEffect(() => { load(); return db.subscribe(restaurant.id, load); }, [restaurant.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <PageTitle title="Staff" sub="Only people you add here can log in to your restaurant." actions={<button className="btn-primary" onClick={() => setAdding(true)}>+ Add staff login</button>} />
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {users.map((u) => (
          <div key={u.id} className={`card p-4 ${u.active ? '' : 'opacity-60'}`}>
            <div className="flex justify-between gap-2">
              <p className="font-black truncate">{u.name} {u.id === user.id && <span className="text-xs text-slate-400">(you)</span>}</p>
              <span className={`chip ${u.role === 'owner' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100'}`}>{ROLE_LABEL[u.role]}</span>
            </div>
            <p className="text-xs text-slate-500 truncate">{u.email}{u.phone ? ` • ${u.phone}` : ''}</p>
            {!u.active && <p className="text-xs font-black text-red-500 mt-1">Login disabled</p>}
            {u.role !== 'owner' && (
              <div className="flex flex-wrap gap-2 mt-3">
                <select className="input py-1.5 text-xs w-auto" value={u.role} onChange={(e) => run(() => db.saveUser({ ...u, role: e.target.value as Role }), 'Role updated')}>
                  {(['manager', 'waiter', 'kitchen'] as const).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </select>
                <button className="btn-ghost py-1.5 px-3 text-xs" onClick={() => {
                  if (confirm('Email a password reset link to ' + u.email + '?')) {
                    run(() => resetStaffPassword(u.id), 'Reset email sent to ' + u.email);
                  }
                }}>Send reset email</button>
                <button className="btn-ghost py-1.5 px-3 text-xs" onClick={() => run(() => db.saveUser({ ...u, active: !u.active }), u.active ? 'Login disabled' : 'Login enabled')}>{u.active ? 'Disable' : 'Enable'}</button>
                <button className="btn py-1.5 px-3 text-xs bg-red-50 text-red-600" onClick={() => confirm(`Remove ${u.name}'s access to ${restaurant.name}?`) && run(() => db.deleteUser(u.id), 'Staff removed')}>Remove</button>
              </div>
            )}
          </div>
        ))}
      </div>

      <Modal open={adding} onClose={() => { setAdding(false); setInviteUrl(''); }} title="Invite staff member">
        <div className="space-y-3">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Email (used to log in)"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Role">
            <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
              {(['manager', 'waiter', 'kitchen'] as const).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]} — {ROLE_HELP[r]}</option>)}
            </select>
          </Field>
          <p className="text-xs text-slate-500">AirQR creates a secure invitation link. The staff member signs in with Neon Auth and sets their own password.</p>
          <button className="btn-primary w-full" onClick={async () => {
            const invite = await run(() => createStaff(restaurant.id, f), 'Invitation created ✓');
            if (invite) {
              setInviteUrl(invite.inviteUrl);
              setF({ name: '', email: '', phone: '', role: 'waiter' });
            }
          }}>Create invitation</button>
          {inviteUrl && <div className="rounded-2xl bg-green-50 border border-green-200 p-3">
            <p className="font-black text-sm">Invitation link ready</p>
            <p className="text-xs break-all mt-1">{inviteUrl}</p>
            <button className="btn-dark w-full mt-2" onClick={() => navigator.clipboard.writeText(inviteUrl)}>Copy invitation link</button>
          </div>}
        </div>
      </Modal>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Empty, PageTitle, useAction } from '../../components/ui';
import { dateTime, daysSince, uid, waLink } from '../../lib/format';
import type { Guest } from '../../lib/types';
import { tierOf } from '../../services/ops';
import { isBirthdayWeek } from './Guests';
import { useApp } from './ctx';

const AUDIENCES = ['Lapsed', 'VIP', 'Birthday this week', 'New guests', 'All guests'] as const;

export default function Campaigns() {
  const { data, restaurant: r, mutate } = useApp();
  const run = useAction();
  const TEMPLATES: Record<string, string> = {
    'We miss you': `Namaste {name}, bahut din ho gaye! Aapka favourite {fav} wait kar raha hai. Is hafte aaiye — ${r.name}`,
    'Free dessert': `Hi {name}! Show this message on your next visit and get a free dessert 🍨 — ${r.name}`,
    Birthday: `Happy Birthday {name}! 🎂 ${r.loyalty.birthdayBonus} bonus points are waiting for you at ${r.name}.`,
    'Points reminder': `Hi {name}, you have {points} points at ${r.name}. Use them on your next visit!`,
    Festival: `Namaste {name}, festival special at ${r.name} this week! Aaiye aur celebrate kijiye 🪔`,
  };
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number]>('Lapsed');
  const [tpl, setTpl] = useState('We miss you');
  const [text, setText] = useState(TEMPLATES['We miss you']);
  const [sent, setSent] = useState<string[]>([]);
  const [logId, setLogId] = useState<string | null>(null);

  const people = useMemo(() => data.guests.filter((g) => {
    if (audience === 'Lapsed') return g.visits > 0 && daysSince(g.lastVisitAt) >= r.loyalty.lapsedAfterDays;
    if (audience === 'VIP') return tierOf(g) === 'VIP';
    if (audience === 'Birthday this week') return isBirthdayWeek(g);
    if (audience === 'New guests') return tierOf(g) === 'New';
    return true;
  }), [data.guests, audience, r]);

  const fill = (g: Guest) => text.replace(/\{name\}/g, g.name).replace(/\{fav\}/g, g.favourite || 'khana').replace(/\{points\}/g, String(g.points));

  const start = () => run(async () => {
    if (!people.length) throw new Error('No guests in this audience');
    const id = uid('c_');
    await mutate((d) => {
      d.campaigns.unshift({ id, name: tpl, audience, template: text, createdAt: Date.now(), recipients: people.map((g) => ({ guestId: g.id, name: g.name, phone: g.phone })) });
    });
    setLogId(id);
    setSent([]);
  }, `Campaign ready for ${people.length} guests — tap Send on each`);

  const log = logId ? data.campaigns.find((c) => c.id === logId) : null;

  return (
    <div>
      <PageTitle title="Campaigns" sub="WhatsApp messages from your own number. Tap Send for each guest — WhatsApp opens with the message ready." />
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="card p-5 space-y-3">
          <label className="label">Audience</label>
          <div className="flex flex-wrap gap-1">
            {AUDIENCES.map((a) => (
              <button key={a} onClick={() => setAudience(a)} className={`px-3 py-2 rounded-full text-xs font-black border ${audience === a ? 'bg-brand text-white border-brand' : 'bg-white'}`}>{a}</button>
            ))}
          </div>
          <label className="label block">Template</label>
          <select className="input" value={tpl} onChange={(e) => { setTpl(e.target.value); setText(TEMPLATES[e.target.value]); }}>
            {Object.keys(TEMPLATES).map((k) => <option key={k}>{k}</option>)}
          </select>
          <textarea className="input rounded-2xl" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          <p className="text-xs text-slate-500">Placeholders: {'{name}'}, {'{fav}'}, {'{points}'}</p>
          <p className="text-sm">Audience size: <b>{people.length} guests</b></p>
          <button className="btn-green w-full py-3.5" onClick={start}>💬 Start campaign</button>
        </div>
        <div className="bg-green-50 border border-green-200 rounded-[28px] p-5">
          <p className="font-black">Preview</p>
          <div className="bg-white rounded-2xl p-4 mt-3 text-sm whitespace-pre-wrap shadow-sm">{people[0] ? fill(people[0]) : text}</div>
          {log && (
            <div className="mt-4">
              <p className="font-black">Send ({sent.length}/{log.recipients.length})</p>
              <div className="space-y-2 mt-2 max-h-80 overflow-y-auto">
                {people.filter((g) => log.recipients.some((x) => x.guestId === g.id)).map((g) => (
                  <div key={g.id} className="flex justify-between items-center gap-2 bg-white rounded-2xl p-3 text-sm">
                    <span className="truncate">{g.name} • {g.phone}</span>
                    <a target="_blank" rel="noreferrer" href={waLink(g.phone, fill(g))} onClick={() => setSent((s) => [...new Set([...s, g.id])])}
                      className={`btn py-1.5 px-3 text-xs shrink-0 ${sent.includes(g.id) ? 'bg-slate-200' : 'bg-green-500 text-white'}`}>{sent.includes(g.id) ? '✓ Sent' : 'Send'}</a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <h2 className="font-black text-lg mt-6 mb-2">Campaign history</h2>
      {!data.campaigns.length ? <Empty icon="💬" title="No campaigns yet" /> : (
        <div className="space-y-2">
          {data.campaigns.slice(0, 20).map((c) => (
            <div key={c.id} className="card p-4 flex justify-between gap-2 text-sm">
              <span><b>{c.name}</b> → {c.audience} • {c.recipients.length} guests</span>
              <span className="text-slate-500">{dateTime(c.createdAt)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

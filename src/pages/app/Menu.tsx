import { useState } from 'react';
import { Empty, Field, Modal, PageTitle, VegDot, useAction } from '../../components/ui';
import { inr, uid } from '../../lib/format';
import type { MenuItem } from '../../lib/types';
import { useApp } from './ctx';
import { uploadMenuImage } from '../../services/r2-storage';

const blank = (category: string): MenuItem => ({ id: '', name: '', description: '', price: 100, category, veg: true, inStock: true, emoji: '🍽️', popular: false });

export default function Menu() {
  const { data, mutate, user } = useApp();
  const run = useAction();
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [cat, setCat] = useState('All');
  const [newCat, setNewCat] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const cats = data.categories.length ? data.categories : [...new Set(data.menu.map((m) => m.category))];
  const items = data.menu.filter((m) => cat === 'All' || m.category === cat);

  const save = async () => {
    if (!editing) return;
    if (!editing.name.trim()) {
      await run(async () => { throw new Error('Dish name is required'); });
      return;
    }
    if (!(editing.price > 0)) {
      await run(async () => { throw new Error('Price must be more than ₹0'); });
      return;
    }
    const itemId = editing.id || uid('m_');
    const item = {
      ...editing,
      id: itemId,
      name: editing.name.trim(),
      category: editing.category || 'Other',
    };
    const file = imageFile;
    const ok = await run(async () => {
      // Persist the dish before requesting an upload URL. The API independently
      // verifies that the authenticated user manages this restaurant and item.
      await mutate((d) => {
        if (!d.categories.includes(item.category)) d.categories.push(item.category);
        const index = d.menu.findIndex((m) => m.id === itemId);
        if (index >= 0) d.menu[index] = item;
        else d.menu.push(item);
      });
      setEditing(item);
      if (file) {
        const imageKey = await uploadMenuImage(user.restaurantId, itemId, file);
        await mutate((d) => {
          const target = d.menu.find((m) => m.id === itemId);
          if (!target) throw new Error('Menu item disappeared before its image was attached');
          target.imageKey = imageKey;
        });
        setEditing((current) => current ? { ...current, imageKey } : current);
        setImageFile(null);
      }
      return true;
    }, file ? 'Menu and photo saved ✓' : 'Menu saved ✓');
    if (ok) setEditing(null);
  };

  return (
    <div>
      <PageTitle title="Menu" sub="Out-of-stock dishes are hidden from guests instantly."
        actions={<button className="btn-primary" onClick={() => { setImageFile(null); setEditing(blank(cat === 'All' ? cats[0] ?? 'Other' : cat)); }}>+ Add dish</button>} />
      <div className="flex flex-wrap gap-2 items-center mb-4">
        {['All', ...cats].map((c) => (
          <button key={c} onClick={() => setCat(c)} className={`px-3 py-2 rounded-full text-xs font-black border ${cat === c ? 'bg-slate-900 text-white border-slate-900' : 'bg-white'}`}>
            {c} ({c === 'All' ? data.menu.length : data.menu.filter((m) => m.category === c).length})
          </button>
        ))}
        <div className="flex gap-1">
          <input className="input py-2 w-40 text-sm" placeholder="New category" value={newCat} onChange={(e) => setNewCat(e.target.value)} />
          <button className="btn-ghost py-2" onClick={() => run(() => mutate((d) => {
            const c = newCat.trim();
            if (!c) throw new Error('Type a category name');
            if (d.categories.includes(c)) throw new Error('Category exists');
            d.categories.push(c);
          }), 'Category added').then(() => setNewCat(''))}>Add</button>
        </div>
        {cat !== 'All' && !data.menu.some((m) => m.category === cat) && (
          <button className="text-xs font-black text-red-600" onClick={() => run(() => mutate((d) => { d.categories = d.categories.filter((c) => c !== cat); }), 'Category removed').then(() => setCat('All'))}>Delete empty category</button>
        )}
      </div>
      {!items.length ? <Empty icon="📋" title="No dishes yet" action={<button className="btn-primary" onClick={() => { setImageFile(null); setEditing(blank(cats[0] ?? 'Other')); }}>Add your first dish</button>} /> : (
        <div className="space-y-2">
          {items.map((m) => (
            <div key={m.id} className="card p-4 flex justify-between items-center gap-3">
              <button className="text-left min-w-0" onClick={() => { setImageFile(null); setEditing(m); }}>
                <p className="font-black truncate"><VegDot veg={m.veg} /> {m.emoji} {m.name} {m.popular && <span className="chip bg-orange-100 text-brand">Bestseller</span>} <span className="text-xs text-slate-400 font-bold">{m.category}</span></p>
                {m.description && <p className="text-xs text-slate-500 truncate">{m.description}</p>}
                <p className="font-black text-brand">{inr(m.price)}</p>
              </button>
              <button onClick={() => run(() => mutate((d) => { const x = d.menu.find((y) => y.id === m.id)!; x.inStock = !x.inStock; }), `${m.name} ${m.inStock ? 'marked out of stock' : 'back in stock ✓'}`)}
                className={`px-3 py-2 rounded-full text-xs font-black shrink-0 ${m.inStock ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                {m.inStock ? 'In stock' : 'Out of stock'}
              </button>
            </div>
          ))}
        </div>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit dish' : 'Add dish'}>
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-[80px_1fr] gap-2">
              <Field label="Emoji"><input className="input text-center" value={editing.emoji} onChange={(e) => setEditing({ ...editing, emoji: e.target.value })} /></Field>
              <Field label="Name"><input className="input" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus /></Field>
            </div>
            <Field label="Description"><input className="input" value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></Field>
            <Field label="Dish photo (JPEG, PNG or WebP · max 10 MB)">
              <input
                className="input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
              />
              <p className="text-xs text-slate-500 mt-1">
                {imageFile ? imageFile.name : editing.imageKey ? 'A private R2 photo is attached. Choose a new file to replace it.' : 'Optional. Uploaded to your private Cloudflare R2 bucket.'}
              </p>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Price (₹)"><input className="input" type="number" min={1} value={editing.price} onChange={(e) => setEditing({ ...editing, price: Number(e.target.value) })} /></Field>
              <Field label="Category">
                <input className="input" list="cats" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value })} />
                <datalist id="cats">{cats.map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
            </div>
            <div className="flex flex-wrap gap-4 text-sm font-bold">
              <label className="flex items-center gap-2"><input type="checkbox" checked={editing.veg} onChange={(e) => setEditing({ ...editing, veg: e.target.checked })} /> Veg</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={editing.inStock} onChange={(e) => setEditing({ ...editing, inStock: e.target.checked })} /> In stock</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={!!editing.popular} onChange={(e) => setEditing({ ...editing, popular: e.target.checked })} /> Bestseller</label>
            </div>
            <div className="flex gap-2">
              <button className="btn-primary flex-1" onClick={save}>Save</button>
              {editing.id && (
                <button className="btn bg-red-50 text-red-600" onClick={() => {
                  if (!confirm(`Delete ${editing.name}?`)) return;
                  run(() => mutate((d) => { d.menu = d.menu.filter((m) => m.id !== editing.id); }), 'Dish deleted').then(() => setEditing(null));
                }}>Delete</button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

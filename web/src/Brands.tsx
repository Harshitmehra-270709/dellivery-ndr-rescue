import { useEffect, useState } from 'react';
import { api, LANGS } from './api';

const ALLOWED: Record<string, string> = { reattempt: 'Book a re-attempt', address: 'Change the address', prepaid: 'Switch to online payment', rto: 'Confirm a return' };

export function Brands() {
  const [brands, setBrands] = useState<any[]>();
  const [error, setError] = useState('');
  useEffect(() => { api('/api/ops/brands').then(setBrands, (e) => setError(e.message)); }, []);
  if (!brands) return <div className="center">{error || 'Loading…'}</div>;
  return (
    <main className="brands">
      <h1>Brand rules</h1>
      <p className="define">The agent follows these from the next message. If an action is off, the agent passes that request to your team.</p>
      {brands.length ? brands.map((b) => <Brand key={b.brand} initial={b} />) : <p className="empty">Brands appear here once their first failed delivery arrives.</p>}
    </main>
  );
}

function Brand({ initial }: { initial: any }) {
  const [b, setB] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [note, setNote] = useState('');
  const dirty = JSON.stringify(b) !== JSON.stringify(saved);
  const toggle = (k: string, v: string) => setB({ ...b, [k]: b[k].includes(v) ? b[k].filter((x: string) => x !== v) : [...b[k], v] });
  const save = async () => {
    const { brand, ...config } = b;
    try { const r = await api(`/api/ops/brands/${encodeURIComponent(brand)}`, { method: 'PUT', body: config }); setB(r); setSaved(r); setNote('Saved'); } catch (e) { setNote((e as Error).message); }
  };
  const Group = ({ k, options, legend }: { k: string; options: Record<string, string>; legend: string }) => (
    <fieldset><legend>{legend}</legend>{Object.entries(options).map(([v, label]) => <label key={v}><input type="checkbox" checked={b[k].includes(v)} onChange={() => toggle(k, v)} />{label}</label>)}</fieldset>
  );
  return (
    <section className="brand">
      <h2>{b.brand}</h2>
      <fieldset><legend>Tone</legend>{['friendly', 'formal'].map((t) => <label key={t}><input type="radio" name={`tone-${b.brand}`} checked={b.tone === t} onChange={() => setB({ ...b, tone: t })} />{t === 'friendly' ? 'Friendly' : 'Formal'}</label>)}</fieldset>
      {Group({ k: 'allowedActions', options: ALLOWED, legend: 'The agent may' })}
      {Group({ k: 'languages', options: LANGS, legend: 'Languages' })}
      <fieldset><legend>If nobody replies</legend><label><input type="checkbox" checked={b.voiceCall} onChange={(e) => setB({ ...b, voiceCall: e.target.checked })} />Call after one reminder</label></fieldset>
      <label className="contact">Team contact<input value={b.opsContact} onChange={(e) => setB({ ...b, opsContact: e.target.value })} /></label>
      <div className="brand-save"><button className="primary" disabled={!dirty || !b.languages.length} onClick={() => void save()}>Save</button><span role="status">{dirty ? '' : note}</span></div>
    </section>
  );
}

import { useEffect, useState } from 'react';
import { api, duration, inr, LANGS, REASONS } from './api';

const pct = (n: number | null) => (n == null ? '–' : `${n.toFixed(0)}%`);

export function Numbers({ tick }: { tick: number }) {
  const [mode, setMode] = useState('');
  const [m, setM] = useState<any>();
  const [error, setError] = useState('');
  useEffect(() => { api(`/api/ops/metrics${mode ? `?mode=${mode}` : ''}`).then(setM, (e) => setError(e.message)); }, [tick, mode]);
  if (!m) return <div className="center">{error || 'Loading…'}</div>;
  return (
    <main className="numbers">
      <div className="numbers-head">
        <h1>How the rescue is going</h1>
        <select aria-label="Source" value={mode} onChange={(e) => setMode(e.target.value)}><option value="">Live and test shipments</option><option value="live">Live only</option><option value="demo">Test shipments only</option><option value="eval">Automated tests only</option></select>
      </div>
      <div className="kpis">
        <Kpi label="Contacted" value={m.contacted} note={`${m.replied} replied`} />
        <Kpi label="Resolved" value={m.resolved} note={`${pct(m.resolved_pct)} of contacted, any clear outcome`} />
        <Kpi label="Rescued" value={pct(m.rescued_pct)} note={`${m.rescued} ${m.rescued === 1 ? 'delivery' : 'deliveries'} booked again in the TMS`} />
        <Kpi label="Time to resolve" value={duration(m.median_resolve_s)} note="Median, from our first message" />
        <Kpi label="Cost per rescue" value={inr(m.cost_per_rescue_inr)} note={`Target under ₹10. Model ${inr(m.model_cost_inr)}, WhatsApp estimate ${inr(m.messaging_cost_inr)}`} />
      </div>
      <div className="kpis small">
        <Kpi label="Contacted within 30 min" value={m.within_30m} note={`Median wait ${duration(m.median_contact_s)}`} />
        <Kpi label="Need a person" value={m.needs_ops} note={`${m.with_person} being handled now`} />
        <Kpi label="Returns confirmed" value={m.rto} note="The customer said yes to the return" />
        <Kpi label="Opted out" value={m.opted_out} note="Never messaged again" />
        <Kpi label="TMS changes saved" value={m.writes.confirmed} note={`${m.writes.pending} pending, ${m.writes.retried} retries, ${m.writes.saved_duplicates} duplicates prevented`} />
      </div>
      <p className="define">Rescued means a new delivery is booked. Whether that delivery succeeds is only known after the courier goes, so compare it with the TMS each week.</p>
      <div className="splits">
        <Split title="Rescued by failure reason" rows={m.by_reason} names={REASONS} />
        <Split title="Rescued by language" rows={m.by_language} names={LANGS} />
        <Split title="Rescued by brand" rows={m.by_brand} names={{}} />
      </div>
    </main>
  );
}

const Kpi = ({ label, value, note }: { label: string; value: string | number; note: string }) => <div className="kpi"><h2>{label}</h2><b>{value}</b><p>{note}</p></div>;

function Split({ title, rows, names }: { title: string; rows: { key: string; total: number; rescued: number }[]; names: Record<string, string> }) {
  return (
    <section className="split">
      <h2>{title}</h2>
      {rows.length ? (
        <table>
          <thead className="sr"><tr><th>Group</th><th>Share</th><th>Rescued of contacted</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const p = r.total ? (100 * r.rescued) / r.total : 0;
              return <tr key={r.key} title={`${r.rescued} of ${r.total} rescued, ${p.toFixed(0)}%`}><th scope="row">{names[r.key] ?? r.key}</th><td className="track">{p > 0 && <i style={{ width: `${p}%` }} />}</td><td>{r.rescued} of {r.total}</td></tr>;
            })}
          </tbody>
        </table>
      ) : <p className="empty">Nothing yet.</p>}
    </section>
  );
}

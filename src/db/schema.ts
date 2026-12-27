export const SCHEMA = `
create table if not exists tenants (
  id text primary key,
  mode text not null check (mode in ('live','eval')),
  key_enc text not null,
  created_at timestamptz not null default now()
);
create table if not exists shipments (
  id text primary key,
  tenant_id text not null references tenants(id),
  awb text not null,
  ndr_id text not null,
  brand text not null,
  reason_code text not null,
  courier_remark text,
  attempt_no int,
  attempted_at timestamptz,
  cod_amount int,
  item text,
  customer_name text,
  phone text,
  phone_hash text,
  preferred_language text,
  address jsonb not null default '{}',
  tms_status text not null default 'NDR',
  payment_mode text not null default 'COD',
  next_attempt jsonb,
  opted_out boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, awb)
);
create table if not exists conversations (
  id text primary key,
  shipment_id text not null references shipments(id),
  token text not null unique,
  mode text not null check (mode in ('live','eval','demo')),
  status text not null,
  language text not null,
  state jsonb not null,
  outcome text,
  handler text not null default 'agent' check (handler in ('agent','human')),
  assigned_to text,
  escalation_reason text,
  first_contact_at timestamptz,
  last_agent_at timestamptz,
  last_customer_at timestamptz,
  reminded_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists conversations_status on conversations (status, updated_at desc);
create index if not exists conversations_shipment on conversations (shipment_id);
create table if not exists messages (
  id bigserial primary key,
  conversation_id text not null references conversations(id),
  role text not null check (role in ('customer','agent','human')),
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation on messages (conversation_id, id);
create table if not exists events (
  id bigserial primary key,
  shipment_id text not null references shipments(id),
  conversation_id text,
  type text not null,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index if not exists events_shipment on events (shipment_id, id);
create table if not exists write_intents (
  key text primary key,
  tenant_id text not null references tenants(id),
  shipment_id text not null references shipments(id),
  conversation_id text,
  action text not null,
  payload jsonb not null,
  decision_no int not null,
  actor text not null,
  status text not null check (status in ('pending','confirmed','rejected')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists intents_pending on write_intents (status, updated_at);
create table if not exists llm_calls (
  id bigserial primary key,
  conversation_id text,
  model text not null,
  masked_input text not null,
  output text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_inr double precision not null default 0,
  ms int not null,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists llm_conversation on llm_calls (conversation_id);
create index if not exists llm_at on llm_calls (at);
create table if not exists revoked_sessions (
  id text primary key,
  expires_at timestamptz not null
);
create table if not exists opt_outs (
  tenant_id text not null,
  phone_hash text not null,
  at timestamptz not null default now(),
  primary key (tenant_id, phone_hash)
);
create table if not exists brand_overrides (
  brand text primary key,
  config jsonb not null,
  updated_at timestamptz not null default now()
);
`;

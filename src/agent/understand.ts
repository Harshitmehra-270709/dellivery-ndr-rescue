import type { LlmUsage, ModelCall } from './llm.js';
import { maskForModel, type PersonalData } from './mask.js';
import { isUnclear, understandByRules } from './rules.js';
import type { AgentState, Understanding } from './types.js';

export interface UnderstandDeps {
  model?: ModelCall;
  onUsage?: (u: LlmUsage) => void | Promise<void>;
}

/**
 * Rules first: they are free, instant and work when the model is down. The model is asked only
 * when the rules found nothing to act on, or when a longer message mixes signals.
 */
export async function understand(text: string, ctx: { state: AgentState; reason: string; known: PersonalData }, deps: UnderstandDeps): Promise<Understanding> {
  const rules = understandByRules(text, { ask: ctx.state.ask, stage: ctx.state.stage });
  if (rules.intents.has('stop') || !deps.model) return rules;
  const count = text.trim().split(/\s+/).length;
  const onlyYesNo = !rules.date && !rules.slot && !rules.address && [...rules.intents].every((i) => i === 'yes' || i === 'no' || i === 'want');
  const mixed =
    count > 14 || // long messages often tell a story around the request
    (count >= 5 && !!rules.date && !rules.slot && !rules.intents.size) || // a day is named, but nothing says it is for delivery
    (count >= 5 && onlyYesNo) ||
    (rules.intents.has('refuse') && (!!rules.date || rules.intents.has('want')));
  if (!isUnclear(rules) && !mixed) return rules;
  const words = text.replace(/[^\p{L}]/gu, '');
  if (!words) return rules;
  const masked = maskForModel(text, ctx.known);
  if (masked === undefined) return rules;
  const { understanding: m, usage } = await deps.model(masked.slice(0, 1000), { ask: ctx.state.ask, stage: ctx.state.stage, reason: ctx.reason });
  await deps.onUsage?.(usage);
  if (!m) return rules;
  // Rules read dates and slots literally, so they win when both found one, unless the message was mixed.
  // An opt-out cannot be undone. When the model reads anger as "stop" and no stop word was there, treat it as anger.
  if (m.intents.has('stop') && m.intents.has('abuse')) m.intents.delete('stop');
  const literal = rules.date?.kind === 'date' || rules.date?.kind === 'weekday';
  return {
    ...m,
    date: mixed && !literal ? (m.date ?? rules.date) : (rules.date ?? m.date),
    slot: mixed ? (m.slot ?? rules.slot) : (rules.slot ?? m.slot),
    anySlot: m.anySlot ?? rules.anySlot,
    address: rules.address,
    language: rules.language ?? m.language,
  };
}

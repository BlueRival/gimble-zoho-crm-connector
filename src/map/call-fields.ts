// Which fields a call can hold. The call layout has a section for outgoing calls, one for their outcome and one for
// incoming calls, and a custom field can be in no other. Zoho answers a write of a field in a section of the other
// direction with success and drops the value, and a missed call keeps none. Seen in an account on 2026-12-27.
import type { CustomFieldWrite } from '@gimble/server';
import type { Layouts } from '../vendor/layout.js';
import { invalid, type Part } from './record.js';

export type CallKind = 'outbound' | 'inbound' | 'missed';

/** The kind of call each of these sections is for. Any other section is for every call. */
const sectionFor = new Map<string, CallKind>([
  ['Purpose_Of_Outgoing_Call__s', 'outbound'],
  ['Outcome_Of_Outgoing_Call__s', 'outbound'],
  ['Reason_For_Incoming_Call__s', 'inbound'],
]);
const messages = {
  outbound: 'This CRM keeps this field on inbound calls only. Leave it out.',
  inbound: 'This CRM keeps this field on outbound calls only. Leave it out.',
  missed: 'This CRM does not keep this field on a missed call, which is an inbound call of no length. Leave it out.',
} as const satisfies Record<CallKind, string>;

/** The keys of the custom fields that a write gives a value. Emptying a field the call cannot hold does no harm. */
export const filledKeys = (customFields: CustomFieldWrite | undefined): readonly string[] =>
  Object.entries(customFields ?? {}).flatMap(([key, { type }]) => (type === 'clear' ? [] : [key]));

/** Refuses the first field that a call of this kind would lose. A field that is in no layout is let through. */
export function checkCallFields(keys: readonly string[], kind: CallKind, { layouts }: Layouts): Part {
  const places = layouts
    .flatMap(({ sections }) => sections ?? [])
    .flatMap(({ api_name: section, fields }) =>
      (fields ?? []).map(({ api_name: key }) => ({ key, only: sectionFor.get(section) })),
    );
  const lost = keys.find((key) => {
    const own = places.filter((place) => place.key === key);
    return own.length > 0 && own.every(({ only }) => only !== undefined && only !== kind);
  });
  return lost === undefined ? { ok: true, value: {} } : invalid(`customFields.${lost}`, messages[kind]);
}

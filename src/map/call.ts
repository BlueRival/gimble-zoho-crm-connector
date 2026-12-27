// How Zoho CRM calls become unified calls and back, written from:
// https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html (Call_Type: Inbound, Outbound or Missed;
// Call_Start_Time)
// https://github.com/zoho/zohocrm-typescript-sdk-8.0, core/com/zoho/crm/api/record/field.ts (Call_Duration_in_seconds,
// Call_Result)
// The developer pages give Call_Duration as HH:mm, but an account keeps it as minutes and seconds: `06:30` is 390
// seconds and `90:00` is 5,400. It wants a length for every past call but a
// missed one, less than 24 hours and for an inbound call more than none, and drops the result of a call that is not
// outbound without saying so.
import { Call, type CallUpdate, type JsonObject } from '@gimble/server';
import type { Outcome } from '@gimble/server/connector';
import type { Row } from '../vendor/record.js';
import { activityUnified, baseOf, baseSent, linksSent } from './activity.js';
import { type CallKind, filledKeys } from './call-fields.js';
import type { UnifiedFields } from './fields.js';
import {
  choice,
  clearedSent,
  currencySent,
  customSent,
  entry,
  invalid,
  joinParts,
  numberAt,
  type Part,
  readCustom,
  text,
  type View,
} from './record.js';
import { instantOf, zohoTime } from './time.js';

export const callUnified: UnifiedFields = {
  ...activityUnified,
  Subject: 'subject',
  Call_Type: 'direction',
  Call_Start_Time: 'at',
  Call_Duration: 'durationSeconds',
  Call_Duration_in_seconds: 'durationSeconds',
  Call_Result: 'outcome',
};

/** The columns a query needs for the length: not every account lists the field in seconds. */
export const callColumns = ['Call_Duration_in_seconds'];

const types = { inbound: 'Inbound', outbound: 'Outbound' } as const;
const directions = new Map([
  ['Inbound', 'inbound'],
  ['Outbound', 'outbound'],
  // A missed call is one that came in.
  ['Missed', 'inbound'],
]);

function secondsOf(record: Row): number | undefined {
  const seconds = numberAt(record, 'Call_Duration_in_seconds');
  return seconds !== undefined && Number.isInteger(seconds) && seconds >= 0 ? seconds : undefined;
}

/** The unified call of a call. */
export function callOf(record: Row, view: View): Call {
  return Call.parse({
    ...baseOf(record),
    customFields: readCustom(record, view),
    ...entry('subject', text(record, 'Subject')),
    ...entry('at', instantOf(text(record, 'Call_Start_Time')) ?? instantOf(text(record, 'Created_Time'))),
    ...entry('direction', directions.get(text(record, 'Call_Type') ?? '')),
    ...entry('durationSeconds', secondsOf(record)),
    ...entry('outcome', choice(record, 'Call_Result', view)),
  });
}

const daySeconds = 86_400;

const twoDigits = (value: number) => String(value).padStart(2, '0');

/** A write of a call, with the call as it is when the write changes its length or its outcome. */
export type CallWrite = CallUpdate & { readonly current?: Call };

/** Whether a write needs the call as it is: what can be written depends on its direction. */
export const needsCurrent = ({ durationSeconds, outcome, customFields }: CallUpdate) =>
  durationSeconds !== undefined || outcome !== undefined || filledKeys(customFields).length > 0;

/** The kind of the call that a write makes or changes. */
export function kindOf({ direction, durationSeconds, current }: CallWrite): CallKind {
  if ((direction ?? current?.direction) !== 'inbound') return 'outbound';
  return (durationSeconds ?? current?.durationSeconds) === 0 ? 'missed' : 'inbound';
}

const lengthOf = (seconds: number) => `${twoDigits(Math.floor(seconds / 60))}:${twoDigits(seconds % 60)}`;

/** Whether the write turns an answered call into a missed one or back, which no update can do. */
const changesAnswered = (seconds: number, current: Call | undefined) =>
  current?.direction === 'inbound' && (seconds === 0) !== ((current.durationSeconds ?? 0) === 0);

function durationSent({ durationSeconds: seconds, current }: CallWrite): Part {
  if (seconds === undefined) return { ok: true, value: {} };
  if (seconds >= daySeconds) {
    return invalid('durationSeconds', 'This CRM keeps calls of less than 24 hours. Send a shorter one.');
  }
  if (changesAnswered(seconds, current)) {
    return invalid(
      'durationSeconds',
      'An inbound call of no length is a missed one, and an update cannot change that.',
    );
  }
  return { ok: true, value: { Call_Duration: lengthOf(seconds) } };
}

function outcomeSent({ outcome, direction, current }: CallWrite): Part {
  if (outcome === undefined) return { ok: true, value: {} };
  if ((direction ?? current?.direction) !== 'inbound') return { ok: true, value: { Call_Result: outcome } };
  return invalid('outcome', 'This CRM keeps the outcome of outbound calls only. Leave it out, or put it in the body.');
}

/** An inbound call of no length is a missed one: the vendor refuses it as an answered one. */
function typeSent({ direction, durationSeconds }: CallWrite) {
  if (direction === undefined) return undefined;
  return direction === 'inbound' && durationSeconds === 0 ? 'Missed' : types[direction];
}

/** The call fields to send for a create or an update of a call. The fields to clear are emptied first. */
export function callSent(changes: CallWrite, view: View, clear: readonly string[]): Outcome<JsonObject> {
  const { subject, at } = changes;
  const plain = {
    ...entry('Subject', subject),
    ...baseSent(changes),
    ...entry('Call_Type', typeSent(changes)),
    ...entry('Call_Start_Time', at === undefined ? undefined : zohoTime(at)),
  };
  return joinParts([
    { ok: true, value: clearedSent(callUnified, clear, view) },
    { ok: true, value: plain },
    durationSent(changes),
    outcomeSent(changes),
    linksSent(changes.links),
    customSent(changes.customFields, view),
    currencySent(view, [], changes.customFields),
  ]);
}

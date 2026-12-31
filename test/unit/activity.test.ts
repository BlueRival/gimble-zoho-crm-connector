import {
  CallCreate,
  CallUpdate,
  type FieldDefinition,
  MeetingCreate,
  MeetingUpdate,
  type ObjectType,
  RemoteId,
  TaskCreate,
  TaskUpdate,
} from '@gimble/core';
import { type FieldCache, type Outcome, TenantSettings } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { calls } from '../../src/call.js';
import { callUnified } from '../../src/map/call.js';
import { definitionOf } from '../../src/map/fields.js';
import { taskUnified } from '../../src/map/task.js';
import { meetings } from '../../src/meeting.js';
import { tasks } from '../../src/task.js';
import { Field } from '../../src/vendor/field.js';
import { callContext, fakeHttp } from './http.js';

const picklist = (api_name: string, values: readonly string[]) => ({
  api_name,
  field_label: api_name,
  data_type: 'picklist',
  pick_list_values: values.map((value) => ({ display_value: value, actual_value: value, type: 'used' })),
});
const definitions = new Map<ObjectType, readonly FieldDefinition[]>([
  [
    'task',
    [definitionOf('task', Field.parse(picklist('Status', ['-None-', 'Not Started', 'Completed'])), taskUnified)],
  ],
  ['call', [definitionOf('call', Field.parse(picklist('Call_Result', ['-None-', 'Interested'])), callUnified)]],
]);
const cache: FieldCache = {
  definitions: async (objectType) => ({ ok: true, value: definitions.get(objectType) ?? [] }),
  settings: async () => ({ ok: true, value: TenantSettings.parse({ timeZone: 'Asia/Kolkata' }) }),
};
const id = RemoteId.parse('3652397000000649013');
const contact = { objectType: 'contact', id: '3652397000000649020' };
const organization = { objectType: 'organization', id: '3652397000000649001' };
const deal = { objectType: 'deal', id: '3652397000000649030' };
const lead = { objectType: 'lead', id: '3652397000000649040' };
const saved = { data: [{ details: { id } }] };
const task = {
  id,
  Subject: 'Follow up',
  Status: 'Completed',
  Priority: 'Highest',
  Due_Date: '2026-03-02',
  Closed_Time: '2026-03-01T10:00:00+01:00',
  Who_Id: { id: contact.id, name: 'Ada Example' },
  What_Id: { id: deal.id, name: 'First order' },
  $se_module: 'Deals',
};
const call = {
  id,
  Subject: 'Intro',
  Call_Type: 'Inbound',
  Call_Start_Time: '2026-03-02T10:00:00+01:00',
  Call_Duration: '00:05',
  Call_Duration_in_seconds: 300,
  Call_Result: 'Interested',
};
const meeting = {
  id,
  Event_Title: 'Demo',
  Start_DateTime: '2026-03-02T10:00:00+05:30',
  End_DateTime: '2026-03-02T11:00:00+05:30',
  All_day: false,
  Venue: 'Berlin',
  Participants: [
    { type: 'contact', participant: contact.id, name: 'Ada Example', Email: 'ada@example.test', status: 'accepted' },
    { type: 'email', participant: null, Email: 'bo@example.test', name: null, status: 'not_known' },
  ],
};
const codeOf = <T>(got: Outcome<T>) => (got.ok ? 'ok' : got.error.code);

describe('tasks', () => {
  it('reads a finished task with its links', async () => {
    const { http } = fakeHttp([{ data: [task] }]);
    const got = await tasks.get(callContext(http, cache), id, {});
    expect(got).toMatchObject({
      ok: true,
      value: {
        subject: 'Follow up',
        due: { kind: 'date', date: '2026-03-02' },
        done: true,
        completedAt: '2026-03-01T09:00:00.000Z',
        priority: 'high',
        taskStatus: 'Completed',
        links: [contact, deal],
      },
    });
  });

  it('asks a list for the record each task is about, by its module', async () => {
    const row = { id, Status: 'Not Started', 'What_Id->Leads.id': lead.id, 'What_Id->Accounts.id': null };
    const { http, sent } = fakeHttp([{ data: [row] }]);
    const got = await tasks.list(callContext(http, cache), {});
    expect(JSON.stringify(sent[0]?.body)).toContain("'What_Id->Accounts.id'");
    expect(got.ok && got.value.items[0]?.links).toEqual([lead]);
  });

  it('gives a finished task the closed status, and names the module of its deal', async () => {
    const { http, sent } = fakeHttp([saved, { data: [task] }]);
    const input = TaskCreate.parse({ subject: 'Follow up', done: true, priority: 'low', links: [contact, deal] });
    await tasks.create(callContext(http, cache), input);
    expect(sent[0]?.body).toEqual({
      kind: 'json',
      value: {
        data: [
          {
            Subject: 'Follow up',
            Priority: 'Low',
            Status: 'Completed',
            Who_Id: { id: contact.id },
            What_Id: { id: deal.id },
            $se_module: 'Deals',
          },
        ],
      },
    });
  });

  it('keeps the status of an open task that stays open, and reopens a finished one', async () => {
    const open = fakeHttp([{ data: [{ ...task, Status: 'In Progress' }] }, saved, { data: [task] }]);
    const changes = TaskUpdate.parse({ done: false, subject: 'Later' });
    await tasks.update(callContext(open.http, cache), id, { changes, options: {} });
    expect(open.sent[1]?.body).toEqual({ kind: 'json', value: { data: [{ Subject: 'Later' }] } });
    const finished = fakeHttp([{ data: [task] }, saved, { data: [task] }]);
    await tasks.update(callContext(finished.http, cache), id, { changes, options: {} });
    expect(finished.sent[1]?.body).toMatchObject({ value: { data: [{ Status: 'Not Started' }] } });
  });

  it.each([
    ['a status that disagrees with done', { done: false, taskStatus: 'Completed', links: [contact] }],
    ['an organization and a deal together', { done: false, links: [organization, deal] }],
    [
      'a moment as the due date',
      { done: false, links: [contact], due: { kind: 'instant', at: '2026-03-02T10:00:00Z' } },
    ],
  ])('refuses %s before any request', async (_, input) => {
    const { http, sent } = fakeHttp([]);
    expect(codeOf(await tasks.create(callContext(http, cache), TaskCreate.parse(input)))).toBe('validation_failed');
    expect(sent).toEqual([]);
  });
});

describe('calls', () => {
  const at = '2026-03-02T09:00:00Z';

  it('reads the length in seconds, and a missed call as inbound', async () => {
    const { http } = fakeHttp([{ data: [{ ...call, Call_Type: 'Missed' }] }]);
    const got = await calls.get(callContext(http, cache), id, {});
    expect(got).toMatchObject({
      ok: true,
      value: { direction: 'inbound', durationSeconds: 300, at: '2026-03-02T09:00:00.000Z', outcome: 'Interested' },
    });
  });

  it('sends the length as minutes and seconds', async () => {
    const { http, sent } = fakeHttp([saved, { data: [call] }]);
    const input = CallCreate.parse({
      at,
      direction: 'outbound',
      durationSeconds: 3907,
      outcome: 'Interested',
      links: [lead],
    });
    await calls.create(callContext(http, cache), input);
    expect(sent[0]?.body).toMatchObject({
      value: {
        data: [
          {
            Call_Type: 'Outbound',
            Call_Start_Time: '2026-03-02T09:00:00+00:00',
            Call_Duration: '65:07',
            Call_Result: 'Interested',
            What_Id: { id: lead.id },
            $se_module: 'Leads',
          },
        ],
      },
    });
  });

  it('sends an inbound call of no length as a missed one', async () => {
    const { http, sent } = fakeHttp([saved, { data: [call] }]);
    const input = CallCreate.parse({ at, direction: 'inbound', durationSeconds: 0, links: [lead] });
    await calls.create(callContext(http, cache), input);
    expect(sent[0]?.body).toMatchObject({ value: { data: [{ Call_Type: 'Missed', Call_Duration: '00:00' }] } });
  });

  it.each([
    ['a length of a day', { durationSeconds: 86_400 }, 'durationSeconds'],
    ['the outcome of an inbound call, which the CRM drops', { direction: 'inbound', outcome: 'Interested' }, 'outcome'],
  ])('refuses %s', async (_, changes, path) => {
    const { http, sent } = fakeHttp([]);
    const got = await calls.create(callContext(http, cache), CallCreate.parse({ at, links: [lead], ...changes }));
    expect(got.ok ? 'ok' : got.error.issues?.[0]?.path).toBe(path);
    expect(sent).toEqual([]);
  });

  describe('custom fields', () => {
    const area = (name: string) =>
      definitionOf('call', Field.parse({ api_name: name, field_label: name, data_type: 'text' }), callUnified);
    const own = {
      ...cache,
      definitions: async () => ({ ok: true as const, value: ['Out', 'In', 'Any', 'Loose'].map(area) }),
    };
    const section = (api_name: string, ...keys: string[]) => ({
      api_name,
      fields: keys.map((key) => ({ api_name: key })),
    });
    const sections = [
      section('Call_Information__s', 'Any'),
      section('Purpose_Of_Outgoing_Call__s', 'Out', 'Any'),
      section('Reason_For_Incoming_Call__s', 'In'),
    ];
    const layouts = { layouts: [{ sections }, {}, { sections: [{ api_name: 'Empty' }] }] };
    const given = (key: string) => ({ customFields: { [key]: { type: 'text', value: 'x' } } });
    const made = { at, links: [lead], durationSeconds: 60 };

    it.each([
      ['outbound', 60, 'Out'],
      ['inbound', 60, 'In'],
      ['inbound', 0, 'Any'],
      ['inbound', 60, 'Loose'],
    ])('sends a field that an %s call of %i seconds keeps: %s', async (direction, durationSeconds, key) => {
      const { http, sent } = fakeHttp([layouts, saved, { data: [call] }]);
      const input = CallCreate.parse({ ...made, direction, durationSeconds, ...given(key) });
      expect(await calls.create(callContext(http, own), input)).toMatchObject({ ok: true });
      expect(sent[0]).toMatchObject({ query: { module: 'Calls' } });
      expect(sent[1]?.body).toMatchObject({ value: { data: [{ [key]: 'x' }] } });
    });

    it.each([
      ['outbound', 60, 'In'],
      ['inbound', 60, 'Out'],
      ['inbound', 0, 'In'],
    ])('refuses a field that the CRM would drop from an %s call of %i seconds: %s', async (direction, length, key) => {
      const { http, sent } = fakeHttp([layouts]);
      const input = CallCreate.parse({ ...made, direction, durationSeconds: length, ...given(key) });
      const got = await calls.create(callContext(http, own), input);
      expect(got.ok ? 'ok' : got.error.issues?.[0]?.path).toBe(`customFields.${key}`);
      expect(sent).toHaveLength(1);
    });

    it('writes nothing when the layouts or the call cannot be read', async () => {
      const made = CallCreate.parse({ at, links: [lead], durationSeconds: 60, direction: 'inbound', ...given('In') });
      const odd = fakeHttp([{ layouts: 'odd' }]);
      expect(codeOf(await calls.create(callContext(odd.http, own), made))).toBe('response_invalid');
      const gone = fakeHttp([null]);
      const changes = CallUpdate.parse(given('In'));
      expect(codeOf(await calls.update(callContext(gone.http, own), id, { changes, options: {} }))).toBe('not_found');
      expect([odd.sent.length, gone.sent.length]).toEqual([1, 1]);
    });

    it('checks an update against the direction of the call, and lets a clear through unchecked', async () => {
      const { http, sent } = fakeHttp([{ data: [call] }, layouts]);
      const got = await calls.update(callContext(http, own), id, {
        changes: CallUpdate.parse(given('Out')),
        options: {},
      });
      expect(got.ok ? 'ok' : got.error.issues?.[0]?.path).toBe('customFields.Out');
      expect(sent).toHaveLength(2);
      const open = fakeHttp([saved, { data: [call] }]);
      const changes = CallUpdate.parse({ customFields: { Out: { type: 'clear' } } });
      await calls.update(callContext(open.http, own), id, { changes, options: {} });
      expect(open.sent[0]?.body).toEqual({ kind: 'json', value: { data: [{ Out: null }] } });
    });
  });

  it.each([
    ['the outcome of an outbound call', { held: 'Outbound', changes: { outcome: 'Interested' } }, 'Call_Result'],
    ['the length of an inbound call', { held: 'Inbound', changes: { durationSeconds: 90 } }, 'Call_Duration'],
  ])('writes %s after reading its direction', async (_, { held, changes }, field) => {
    const answer = { data: [{ ...call, Call_Type: held }] };
    const { http, sent } = fakeHttp([answer, saved, answer]);
    await calls.update(callContext(http, cache), id, { changes: CallUpdate.parse(changes), options: {} });
    const value = field === 'Call_Result' ? 'Interested' : '01:30';
    expect(sent[1]?.body).toEqual({ kind: 'json', value: { data: [{ [field]: value }] } });
  });

  it.each([
    ['the outcome of an inbound call', { outcome: 'Interested' }, 'outcome'],
    ['no length for an answered call', { durationSeconds: 0 }, 'durationSeconds'],
  ])('refuses an update with %s', async (_, changes, path) => {
    const { http, sent } = fakeHttp([{ data: [call] }]);
    const got = await calls.update(callContext(http, cache), id, { changes: CallUpdate.parse(changes), options: {} });
    expect(got.ok ? 'ok' : got.error.issues?.[0]?.path).toBe(path);
    expect(sent).toHaveLength(1);
  });

  it('gives the key of an option for its label, and a text that is no option as it is', async () => {
    const field = { api_name: 'Call_Result', field_label: 'Result', data_type: 'picklist' };
    const values = [{ display_value: 'Online Store', actual_value: 'OnlineStore', type: 'used' }];
    const listed = [definitionOf('call', Field.parse({ ...field, pick_list_values: values }), callUnified)];
    const labels: FieldCache = { ...cache, definitions: async () => ({ ok: true, value: listed }) };
    const read = async (Call_Result: string) => {
      const { http } = fakeHttp([{ data: [{ ...call, Call_Result }] }]);
      const got = await calls.get(callContext(http, labels), id, {});
      return got.ok ? got.value.outcome : got.error.code;
    };
    expect(await Promise.all(['OnlineStore', 'Online Store', 'Other'].map(read))).toEqual([
      'OnlineStore',
      'OnlineStore',
      'Other',
    ]);
  });
});

describe('meetings', () => {
  it('reads the participants, with an answer only when they gave one', async () => {
    const { http } = fakeHttp([{ data: [meeting] }]);
    const got = await meetings.get(callContext(http, cache), id, {});
    expect(got.ok && got.value.attendees).toEqual([
      { email: 'ada@example.test', name: 'Ada Example', ref: contact, response: 'accepted' },
      { email: 'bo@example.test' },
    ]);
  });

  it('reads the participants of a list with a second request, which queries do not give', async () => {
    const { Participants, ...row } = meeting;
    const { http, sent } = fakeHttp([{ data: [row] }, { data: [{ id, Participants }] }]);
    const got = await meetings.list(callContext(http, cache), {});
    expect(sent[1]).toMatchObject({
      url: 'https://www.zohoapis.eu/crm/v8/Events',
      query: { ids: id, fields: 'Participants', per_page: '200' },
    });
    expect(got.ok && got.value.items[0]?.attendees).toHaveLength(2);
  });

  it('sends an all-day meeting as days of the time zone of the account, and no invitations', async () => {
    const { http, sent } = fakeHttp([saved, { data: [meeting] }]);
    const input = MeetingCreate.parse({
      subject: 'Fair',
      startAt: '2026-03-02T00:00:00Z',
      endAt: '2026-03-04T00:00:00Z',
      allDay: true,
      links: [organization],
      attendees: [{ ref: contact }, { email: 'bo@example.test' }],
    });
    await meetings.create(callContext(http, cache), input);
    expect(sent[0]?.body).toMatchObject({
      value: {
        data: [
          {
            All_day: true,
            Start_DateTime: '2026-03-02T00:00:00+05:30',
            End_DateTime: '2026-03-03T23:59:00+05:30',
            Participants: [
              { type: 'contact', participant: contact.id },
              { type: 'email', Email: 'bo@example.test' },
            ],
            $send_notification: false,
          },
        ],
      },
    });
  });

  it('takes away the attendees an update leaves out, which the CRM would keep', async () => {
    const { http, sent } = fakeHttp([{ data: [meeting] }, saved, { data: [meeting] }]);
    const changes = MeetingUpdate.parse({ attendees: [{ ref: contact }, { email: 'cy@example.test' }] });
    await meetings.update(callContext(http, cache), id, { changes, options: {} });
    const Participants = [
      { type: 'contact', participant: contact.id },
      { type: 'email', Email: 'cy@example.test' },
      { type: 'email', Email: 'bo@example.test', _delete: null },
    ];
    expect(sent[1]?.body).toMatchObject({ value: { data: [{ Participants, $send_notification: false }] } });
  });

  it('reads an all-day meeting as whole days', async () => {
    const days = {
      ...meeting,
      All_day: true,
      Start_DateTime: '2026-03-02T00:00:00+05:30',
      End_DateTime: '2026-03-03T23:59:00+05:30',
    };
    const { http } = fakeHttp([{ data: [days] }]);
    const got = await meetings.get(callContext(http, cache), id, {});
    expect(got).toMatchObject({
      ok: true,
      value: { allDay: true, startAt: '2026-03-02T00:00:00.000Z', endAt: '2026-03-04T00:00:00.000Z' },
    });
  });

  it('keeps the length of a meeting that only starts at another time', async () => {
    const { http, sent } = fakeHttp([{ data: [meeting] }, saved, { data: [meeting] }]);
    const changes = MeetingUpdate.parse({ startAt: '2026-03-05T09:00:00Z' });
    await meetings.update(callContext(http, cache), id, { changes, options: {} });
    expect(sent[1]?.body).toEqual({
      kind: 'json',
      value: {
        data: [
          {
            All_day: false,
            Start_DateTime: '2026-03-05T09:00:00+00:00',
            End_DateTime: '2026-03-05T10:00:00+00:00',
          },
        ],
      },
    });
  });

  it('refuses an attendee with neither a record nor an address', async () => {
    const { http } = fakeHttp([]);
    const input = MeetingCreate.parse({
      startAt: '2026-03-02T09:00:00Z',
      endAt: '2026-03-02T10:00:00Z',
      allDay: false,
      links: [contact],
      attendees: [{ name: 'Ada' }],
    });
    expect(codeOf(await meetings.create(callContext(http, cache), input))).toBe('validation_failed');
  });
});

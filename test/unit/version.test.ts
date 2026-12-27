import { NoteUpdate, RemoteId, TaskUpdate } from '@gimble/server';
import { describe, expect, it } from 'vitest';
import { leads } from '../../src/lead.js';
import { notes } from '../../src/note.js';
import { tasks } from '../../src/task.js';
import { callContext, fakeHttp } from './http.js';

const id = RemoteId.parse('3652397000000649013');
const expectedVersion = '2026-02-01T10:00:00+01:00';
const inUtc = { 'if-unmodified-since': '2026-02-01T09:00:00+00:00' };
const saved = { data: [{ code: 'SUCCESS', details: { id } }] };
const at = (Modified_Time: string) => ({ data: [{ id, Modified_Time }] });
const task = { data: [{ id, Subject: 'Call back', Status: 'Waiting', Modified_Time: expectedVersion }] };
const note = { data: [{ id, Note_Content: 'Asked for a quote', Modified_Time: expectedVersion }] };
type Result = { readonly ok: true } | { readonly ok: false; readonly error: { readonly code: string } };
const codeOf = (got: Result) => (got.ok ? 'ok' : got.error.code);

describe('the version of a record', () => {
  it('is the time of its last change', async () => {
    const { http } = fakeHttp([task, note]);
    const ctx = callContext(http);
    const got = [await tasks.get(ctx, id, {}), await notes.get(ctx, id)];
    expect(got.map((one) => one.ok && one.value.version)).toEqual([expectedVersion, expectedVersion]);
  });

  it('goes with an update as a condition, which is not sent twice', async () => {
    const { http, sent } = fakeHttp([saved, task, saved, note]);
    const ctx = callContext(http);
    const options = { expectedVersion };
    await tasks.update(ctx, id, { changes: TaskUpdate.parse({ subject: 'x' }), options });
    await notes.update(ctx, id, { changes: NoteUpdate.parse({ body: 'x' }), options });
    for (const request of [sent[0], sent[2]])
      expect(request).toMatchObject({ method: 'PUT', headers: inUtc, retrySafe: false });
  });

  it('is still checked when an update reads the record first', async () => {
    const { http, sent } = fakeHttp([task, saved, task]);
    const changes = TaskUpdate.parse({ done: false });
    await tasks.update(callContext(http), id, { changes, options: { expectedVersion } });
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'PUT', 'GET']);
    expect(sent[1]?.headers).toEqual(inUtc);
  });

  it('lets a delete go on when it is the same time, however it is written', async () => {
    const { http, sent } = fakeHttp([at('2026-02-01T04:00:00-05:00'), {}]);
    expect(codeOf(await tasks.delete(callContext(http), id, { expectedVersion }))).toBe('ok');
    expect(sent[0]).toMatchObject({ method: 'GET', operation: 'task.delete', query: { fields: 'Modified_Time' } });
    expect(sent[1]).toMatchObject({ method: 'DELETE' });
  });

  it('stops a delete of a record that changed, or that is gone', async () => {
    const { http, sent } = fakeHttp([at('2026-02-01T10:00:01+01:00'), at('2026-02-01T10:00:01+01:00'), null]);
    const ctx = callContext(http);
    const got = [
      await tasks.delete(ctx, id, { expectedVersion }),
      await notes.delete(ctx, id, { expectedVersion }),
      await tasks.delete(ctx, id, { expectedVersion }),
    ];
    expect(got.map(codeOf)).toEqual(['conflict', 'conflict', 'not_found']);
    expect(sent.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET']);
  });

  it('is read for a converted lead too', async () => {
    const { http, sent } = fakeHttp([at(expectedVersion), {}]);
    await leads.delete?.(callContext(http), id, { expectedVersion });
    expect(sent[0]?.query).toEqual({ converted: 'both', fields: 'Modified_Time' });
  });

  it('is refused without a request when it is not a time', async () => {
    const { http, sent } = fakeHttp([]);
    const ctx = callContext(http);
    const options = { expectedVersion: 'x' };
    const got = [
      await tasks.update(ctx, id, { changes: {}, options }),
      await notes.update(ctx, id, { changes: NoteUpdate.parse({ body: 'x' }), options }),
      await tasks.delete(ctx, id, options),
    ];
    expect(got.map(codeOf)).toEqual(got.map(() => 'validation_failed'));
    expect(sent).toEqual([]);
  });
});

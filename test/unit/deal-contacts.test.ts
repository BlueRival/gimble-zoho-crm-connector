import { DealCreate, DealUpdate, RemoteId } from '@gimble/core';
import { type Classifier, fail, type HttpClient, type HttpRequest, parseJson } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { messages } from '../../src/classify.js';
import { deals } from '../../src/deal.js';
import { callContext } from './http.js';

const id = RemoteId.parse('100');
const [ada, bo, cy, di] = ['1', '2', '3', '4'];
const stages = { fields: [{ api_name: 'Stage', pick_list_values: [] }] };
const layouts = { layouts: [{ id: '11', name: 'Standard', status: 'active', generated_type: 'system' }] };
const Sent = z.object({ data: z.tuple([z.looseObject({ Contact_Name: z.object({ id: z.string() }).nullish() })]) });

interface Answer {
  readonly status: number;
  readonly body?: object;
}
const found = (body: object): Answer => ({ status: 200, body });
const invalid: Answer = { status: 400, body: { code: 'INVALID_DATA', message: 'relation not found' } };

/** A mock of one deal, which keeps its main contact and its contact roles as Zoho CRM does. */
function mockDeal(held: { main?: string | undefined; roles?: readonly string[] }) {
  let main = held.main;
  const roles = new Set(held.roles);
  const write = (request: HttpRequest): Answer => {
    const value = request.body?.kind === 'json' ? request.body.value : {};
    const { Contact_Name: contact } = Sent.parse(value).data[0];
    if (contact !== undefined) main = contact?.id;
    if (main !== undefined && contact !== undefined) roles.add(main);
    return found({ data: [{ details: { id } }] });
  };
  const page = (request: HttpRequest): Answer => {
    const [at, size] = [Number(request.query?.['page']), 200];
    const data = [...roles].slice((at - 1) * size, at * size).map((each) => ({ id: each }));
    if (data.length === 0) return { status: 204 };
    return found({ data, info: { page: at, more_records: roles.size > at * size } });
  };
  const record = () => ({
    id,
    Deal_Name: 'First order',
    Stage: 'Any',
    ...(main === undefined ? {} : { Contact_Name: { id: main } }),
  });
  const reads = (request: HttpRequest): Answer => {
    if (request.url.endsWith('/Contact_Roles')) return page(request);
    if (request.url.endsWith('/settings/fields')) return found(stages);
    if (request.url.endsWith('/settings/layouts')) return found(layouts);
    return request.url.endsWith('/settings/pipeline') ? { status: 204 } : found({ data: [record()] });
  };
  const takeOff = ({ url }: HttpRequest) => (roles.delete(url.split('/').at(-1) ?? '') ? found({}) : invalid);
  const answer = (request: HttpRequest): Answer => {
    if (request.method === 'DELETE') return takeOff(request);
    return request.method === 'GET' || request.url.endsWith('/coql') ? reads(request) : write(request);
  };
  return { answer, state: () => ({ main, roles: [...roles].toSorted() }) };
}

/** An HTTP client that asks `answer`, and keeps what was written and every request for contact roles. */
function httpOf(answer: (request: HttpRequest) => Answer) {
  const writes: string[] = [];
  const pages: (string | undefined)[] = [];
  const keep = ({ method, url, query }: HttpRequest) => {
    const path = url.split('/v8/').at(-1) ?? '';
    if (method !== 'GET' && path !== 'coql') writes.push(`${method} ${path}`);
    if (method === 'GET' && path.endsWith('/Contact_Roles')) pages.push(query?.['page']);
  };
  const text = async (request: HttpRequest, classify: Classifier) => {
    keep(request);
    const { status, body } = answer(request);
    const value = { status, headers: {}, bodyText: body === undefined ? '' : JSON.stringify(body) };
    const meaning = classify(value);
    if (meaning.kind === 'ok') return { ok: true, value } as const;
    return meaning.kind === 'error' ? ({ ok: false, error: meaning.error } as const) : fail(meaning.reason, 'retry');
  };
  const http: HttpClient = {
    text,
    json: async (request, schema, classify) => {
      const got = await text(request, classify);
      if (!got.ok) return got;
      const parsed = parseJson(got.value.bodyText, schema);
      return parsed.ok ? { ok: true, value: { value: parsed.value, response: got.value } } : fail('internal', 'bad');
    },
  };
  return { ctx: callContext(http), writes, pages };
}

const changing = (changes: object, clear: readonly 'contactIds'[] = []) => ({
  changes: DealUpdate.parse(changes),
  options: { clear },
});

describe('reading the contacts of a deal', () => {
  const read = async (held: Parameters<typeof mockDeal>[0]) => {
    const { ctx } = httpOf(mockDeal(held).answer);
    const got = [await deals.get(ctx, id, {}), await deals.list(ctx, {})];
    const one = got[0];
    expect(got[1]).toMatchObject({ ok: true, value: { items: [one?.ok === true ? one.value : undefined] } });
    return one?.ok === true && 'contactIds' in one.value ? one.value.contactIds : undefined;
  };

  it('gives every contact once, the main one first, on a get and a list', async () => {
    expect(await read({ main: bo, roles: ['1', '2', '3'] })).toEqual([bo, ada, cy]);
  });

  it('gives a main contact that has no role, and the others of a deal without a main one', async () => {
    expect(await read({ main: bo })).toEqual([bo]);
    expect(await read({ roles: ['1', '3'] })).toEqual([ada, cy]);
    expect(await read({})).toEqual([]);
  });

  it('reads every page of them, and stops at an account that gives the same page again', async () => {
    const many = Array.from({ length: 401 }, (_, at) => String(at + 1));
    const { ctx, pages } = httpOf(mockDeal({ main: ada, roles: many }).answer);
    const got = await deals.get(ctx, id, {});
    expect(got.ok && got.value.contactIds).toHaveLength(401);
    expect(pages).toEqual(['1', '2', '3']);
    const same = { data: [{ id: '9' }], info: { page: 1, more_records: true } };
    const mock = mockDeal({ main: ada });
    const stuck = httpOf((request) => (request.url.endsWith('_Roles') ? found(same) : mock.answer(request)));
    const ended = await deals.get(stuck.ctx, id, {});
    expect(ended.ok && ended.value.contactIds).toEqual([ada, '9']);
  });

  it('keeps a deal that is deleted meanwhile, and gives any other failure', async () => {
    const listed = async (answer: Answer) => {
      const mock = mockDeal({ main: ada });
      const { ctx } = httpOf((request) => (request.url.endsWith('_Roles') ? answer : mock.answer(request)));
      return deals.list(ctx, {});
    };
    expect(await listed(invalid)).toMatchObject({ ok: true, value: { items: [{ contactIds: [ada] }] } });
    expect(await listed({ status: 403, body: {} })).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
  });
});

describe('writing the contacts of a deal', () => {
  const updated = async (held: Parameters<typeof mockDeal>[0], edit: ReturnType<typeof changing>) => {
    const mock = mockDeal(held);
    const { ctx, writes } = httpOf(mock.answer);
    const got = await deals.update(ctx, id, edit);
    return { contactIds: got.ok && got.value.contactIds, writes, ...mock.state() };
  };

  it('makes each contact of a new deal the main one in turn, the first one last', async () => {
    const mock = mockDeal({});
    const { ctx, writes } = httpOf(mock.answer);
    const input = DealCreate.parse({ name: 'First order', stageId: 'Any', contactIds: [ada, bo, cy, bo] });
    const got = await deals.create(ctx, input);
    expect(got.ok && got.value.contactIds).toEqual([ada, bo, cy]);
    expect(mock.state().main).toBe(ada);
    expect(writes).toEqual(['POST Deals', 'PUT Deals/100', 'PUT Deals/100']);
  });

  it('adds what is missing and takes off what is not wanted', async () => {
    const got = await updated({ main: ada, roles: ['1', '2'] }, changing({ contactIds: [cy, di, bo] }));
    expect(got).toMatchObject({ contactIds: [cy, bo, di], main: cy, roles: [bo, cy, di] });
    expect(got.writes).toEqual(['PUT Deals/100', 'PUT Deals/100', 'DELETE Deals/100/Contact_Roles/1']);
  });

  it('keeps a main contact that has no role when another becomes the main one', async () => {
    const got = await updated({ main: ada }, changing({ contactIds: [bo, ada] }));
    expect(got).toMatchObject({ contactIds: [bo, ada], main: bo });
  });

  it('takes every contact off when the list is empty or cleared, and none when it is not given', async () => {
    const held = { main: ada, roles: ['1', '2'] };
    expect(await updated(held, changing({ contactIds: [] }))).toMatchObject({ contactIds: [], roles: [] });
    expect(await updated(held, changing({}, ['contactIds']))).toMatchObject({ contactIds: [], roles: [] });
    const other = await updated(held, changing({ name: 'Second order' }));
    expect(other).toMatchObject({ contactIds: [ada, bo], writes: ['PUT Deals/100'] });
  });
});

const refused = { code: 'permission_denied', message: messages.permission, retryable: false };

describe('a write of contacts that fails', () => {
  /** The answers of a mock deal, but for the request after `before` others that `matches`. */
  const failing = (
    matches: (request: HttpRequest) => boolean,
    before = 0,
    answer: Answer = { status: 403, body: {} },
  ) => {
    const mock = mockDeal({ main: ada, roles: ['1', '2'] });
    let seen = 0;
    return httpOf((request) => (matches(request) && seen++ === before ? answer : mock.answer(request)));
  };
  const roles = ({ url, method }: HttpRequest) => method === 'GET' && url.endsWith('_Roles');
  const put = ({ method }: HttpRequest) => method === 'PUT';
  const off = ({ method }: HttpRequest) => method === 'DELETE';
  const codeOf = async ({ ctx }: ReturnType<typeof httpOf>) => {
    const got = await deals.update(ctx, id, changing({ contactIds: [cy, di] }));
    return got.ok ? 'ok' : got.error.code;
  };

  it('gives the failure of each request', async () => {
    const each = [failing(roles), failing(put), failing(put, 1), failing(roles, 1), failing(off)];
    expect(await Promise.all(each.map(codeOf))).toEqual(each.map(() => 'permission_denied'));
  });

  it('gives the failure of a read of the deals or of their contacts', async () => {
    const reads = [
      ({ ctx }: ReturnType<typeof httpOf>) => deals.get(ctx, id, {}),
      ({ ctx }: ReturnType<typeof httpOf>) => deals.list(ctx, {}),
      ({ ctx }: ReturnType<typeof httpOf>) =>
        deals.search?.(ctx, { field: 'name', value: 'First order' }) ?? Promise.reject(new Error('there is no search')),
    ];
    const settings = ({ url }: HttpRequest) => url.endsWith('/settings/fields');
    const record = ({ url }: HttpRequest) => url.endsWith('/coql') || url.endsWith('/Deals/100');
    const got = await Promise.all(
      [settings, record, roles].flatMap((each) => reads.map((read) => read(failing(each)))),
    );
    expect(got.map((each) => !each.ok && each.error.code)).toEqual(got.map(() => 'permission_denied'));
  });

  it('takes a contact that is off already as taken off, and a deal that is gone as not found', async () => {
    expect(await codeOf(failing(off, 0, invalid))).toBe('ok');
    const gone = failing(roles, 0, invalid);
    expect([await codeOf(gone), gone.writes]).toEqual(['not_found', []]);
  });

  it('names no deal when none was made', async () => {
    const { ctx } = failing(({ method, url }) => method === 'POST' && url.endsWith('/Deals'));
    const got = await deals.create(
      ctx,
      DealCreate.parse({ name: 'First order', stageId: 'Any', contactIds: [ada, bo] }),
    );
    expect(got.ok ? undefined : got.error).toEqual(refused);
  });

  it('names the deal that was made when a contact cannot be added to it', async () => {
    const { ctx } = failing(put);
    const got = await deals.create(
      ctx,
      DealCreate.parse({ name: 'First order', stageId: 'Any', contactIds: [ada, bo] }),
    );
    expect(got).toMatchObject({ ok: false, error: { partial: [{ objectType: 'deal', id }] } });
  });
});

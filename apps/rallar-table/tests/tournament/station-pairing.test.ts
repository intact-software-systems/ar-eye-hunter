import { expect, test } from 'vitest';

import { startTable, type RoundTable } from '../game-night/round-table.ts';

const host = 'organizer';
const create = { type: 'create', title: 'Friday cup' };

async function requestStation(table: RoundTable, station: number) {
    const screen = { kind: 'station', key: crypto.randomUUID() };
    const pending = await table.station(screen);
    expect(pending).toEqual({ status: 'pending', code: expect.stringMatching(/^\d{6}$/), expiresAt: expect.any(Number) });
    return { screen, pair: { kind: 'pair', station, code: pending.code } };
}

test('station grants require the current tournament host and reveal no roster or organizer credentials', async () => {
    const table = await startTable();
    const { screen, pair } = await requestStation(table, 1);
    expect(await table.station(pair, host)).toEqual({ ok: false });
    await table.tournament(host, 0, create);
    await table.tournament(host, 1, { type: 'add', name: 'Private name', publicName: false });
    expect(await table.station(pair, 'visitor')).toEqual({ ok: false });
    expect(await table.station({ ...pair, station: 3 }, host)).toEqual({ ok: false });
    expect(await table.station(pair, host)).toEqual({ ok: true });
    expect(await table.station({ ...pair, station: 2 }, host)).toEqual({ ok: false });
    expect(await table.station({ kind: 'revoke', station: 1 }, 'visitor')).toEqual({ ok: false });
    expect(await table.station(screen)).toEqual({ status: 'live', station: 1, title: create.title, assignment: null, labels: [], error: null });
    table.event.admitted.delete(host);
    expect(await table.station(screen)).toEqual({ status: 'revoked' });
});

test('a TV code, grant or revocation cannot be used as a station or vice versa', async () => {
    const table = await startTable();
    await table.tournament(host, 0, create);
    const { screen, pair } = await requestStation(table, 1);
    const tv = { kind: 'display', key: crypto.randomUUID() };
    const pending = await table.display(tv);
    expect(await table.station({ ...pair, code: pending.code }, host)).toEqual({ ok: false });
    expect(await table.display({ kind: 'pair', code: pair.code }, host)).toEqual({ ok: false });
    expect(await table.station(pair, host)).toEqual({ ok: true });
    expect(await table.display({ kind: 'pair', code: pending.code }, host)).toEqual({ ok: true });
    expect(await table.display({ ...tv, key: screen.key })).toEqual({ status: 'revoked' });
    expect(await table.station({ ...screen, key: tv.key })).toEqual({ status: 'revoked' });
    expect(await table.station({ kind: 'exit', key: tv.key })).toEqual({ ok: false });
    expect(await table.display({ kind: 'exit', key: screen.key })).toEqual({ ok: false });
    expect(await table.display(tv)).toMatchObject({ status: 'live' });
    expect(await table.display({ kind: 'revoke' }, host)).toEqual({ ok: true });
    expect(await table.station(screen)).toMatchObject({ status: 'live', station: 1 });
});

test('only the exiting tablet loses its grant and a repeated exit cannot revoke its replacement', async () => {
    const table = await startTable();
    await table.tournament(host, 0, create);
    const pending = await requestStation(table, 1);
    expect(await table.station({ kind: 'exit', key: pending.screen.key })).toEqual({ ok: true });
    expect(await table.station(pending.pair, host)).toEqual({ ok: false });
    const first = await requestStation(table, 1);
    const second = await requestStation(table, 2);
    await table.station(first.pair, host);
    await table.station(second.pair, host);
    const exit = { kind: 'exit', key: first.screen.key };
    expect(await table.station({ ...exit, station: 2 })).toEqual({ ok: false });
    expect(await table.station(exit)).toEqual({ ok: true });
    expect(await table.station(first.screen)).toEqual({ status: 'revoked' });
    const replacement = await requestStation(table, 1);
    expect(await table.station(replacement.pair, host)).toEqual({ ok: true });
    await table.station(exit);
    expect(await table.station(replacement.screen)).toMatchObject({ status: 'live', station: 1 });
    expect(await table.station(second.screen)).toMatchObject({ status: 'live', station: 2 });
});

test('concurrent station claims only take one slot and revocation frees that slot without disturbing the other', async () => {
    const table = await startTable();
    await table.tournament(host, 0, create);
    const contenders = await Promise.all([requestStation(table, 1), requestStation(table, 1)]);
    const claims = await Promise.all(contenders.map(({ pair }) => table.station(pair, host)));
    expect(claims).toEqual(expect.arrayContaining([{ ok: true }, { ok: false }]));
    const first = contenders[claims[0].ok ? 0 : 1];
    const second = contenders[claims[0].ok ? 1 : 0];
    expect(await table.station({ ...second.pair, station: 2 }, host)).toEqual({ ok: true });
    expect(await table.station({ kind: 'revoke', station: 1 }, host)).toEqual({ ok: true });
    const replacement = await requestStation(table, 1);
    expect(await table.station(replacement.pair, host)).toEqual({ ok: true });
    expect(await table.station(first.screen)).toEqual({ status: 'revoked' });
    expect(await table.station(second.screen)).toMatchObject({ status: 'live', station: 2 });
    expect(await table.station(replacement.screen)).toMatchObject({ status: 'live', station: 1 });
});

test('handover keeps the station and TV live but transfers control of both grants', async () => {
    const table = await startTable();
    await table.tournament(host, 0, create);
    const { screen, pair } = await requestStation(table, 1);
    const tv = { kind: 'display', key: crypto.randomUUID() };
    const { code } = await table.display(tv);
    expect(await table.station(pair, host)).toEqual({ ok: true });
    expect(await table.display({ kind: 'pair', code }, host)).toEqual({ ok: true });

    table.event.organizerId = 'visitor';
    const revokeStation = { kind: 'revoke', station: 1 };
    const revokeDisplay = { kind: 'revoke' };
    expect(await table.station(revokeStation, host)).toEqual({ ok: false });
    expect(await table.display(revokeDisplay, host)).toEqual({ ok: false });
    expect(await table.station(screen)).toMatchObject({ status: 'live', station: 1 });
    expect(await table.display(tv)).toMatchObject({ status: 'live' });

    expect(await table.station(revokeStation, 'visitor')).toEqual({ ok: true });
    expect(await table.display(revokeDisplay, 'visitor')).toEqual({ ok: true });
    expect(await table.station(screen)).toEqual({ status: 'revoked' });
    expect(await table.display(tv)).toEqual({ status: 'revoked' });
});

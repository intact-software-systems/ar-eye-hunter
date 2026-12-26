import { assert, expect, test, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { startTable, type RoundTable } from '../game-night/round-table.ts';

const host = 'organizer';
const lock = { type: 'lock' };
const call = { type: 'call', slot: 1, attempt: 1, station: 1 };

async function fullRoster() {
    const table = await startTable('four-in-a-row');
    const { tournament } = table;
    await tournament(host, 0, { type: 'create', title: 'Evening' });
    for (const [i, name] of ['Ari', 'Bo', 'Cal', 'Dee'].entries()) {
        await tournament(host, i + 1, { type: 'add', name, publicName: false });
    }
    return table;
}

test('the current host locks a checked draw and only the assigned station can confirm shared seats', async () => {
    const { tournament, station } = await fullRoster();
    expect(await tournament('visitor', 5, lock)).toMatchObject({ error: expect.any(String) });
    expect(await tournament(host, 5, lock)).toMatchObject({ error: null, view: { cup: { draw: { champion: null } } } });
    expect(await tournament(host, 6, { type: 'withdraw', id: 2 })).toMatchObject({ error: expect.any(String) });
    expect(await tournament(host, 6, call)).toMatchObject({ error: expect.any(String) });
    const tablet = await pairTablet(station);
    expect(await tournament(host, 6, call)).toMatchObject({ error: null });
    const ready = { type: 'ready', slot: 1, attempt: 1, seat: 0 };
    expect(await tournament(host, 7, ready)).toMatchObject({ error: expect.any(String) });
    const result = await station({ ...tablet, command: ready });
    expect(result).toMatchObject({ assignment: { ready: [0] }, labels: ['Player 1', 'Player 2'] });
    expect(JSON.stringify(result)).not.toContain('Ari');
    await station({ kind: 'revoke', station: 1 }, host);
    expect(await station({ ...tablet, command: { ...ready, seat: 1 } })).toEqual({ status: 'revoked' });
    const updated = await tournament(host, 0, { type: 'read' });
    expect(updated).toMatchObject({
        view: { cup: { assignments: [], draw: { matches: expect.arrayContaining([expect.objectContaining({ slot: 1, attempt: 2 })]) } } }
    });
});

test('rapid consecutive games keep station access while excess polls receive a retryable disconnect', async () => {
    const { tournament, station } = await fullRoster();
    await tournament(host, 5, lock);
    const tablet = await pairTablet(station);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
        for (const slot of [1, 2]) {
            const state = await tournament(host, 0, { type: 'read' });
            assert(isApiJsonObject(state.view) && typeof state.view.revision === 'number');
            expect(await tournament(host, state.view.revision, { ...call, slot })).toMatchObject({ error: null });
            expect(await station(tablet)).toMatchObject({ assignment: { slot } });
            const ready = { type: 'ready', slot, attempt: 1 };
            await station({ ...tablet, command: { ...ready, seat: 0 } });
            const { assignment } = await station({ ...tablet, command: { ...ready, seat: 1 } });
            assert(isApiJsonObject(assignment) && isApiJsonObject(assignment.view) && isApiJsonObject(assignment.view.match));
            const { id } = assignment.view.match;
            for (const [revision, action] of [0, 4, 1, 4, 2, 4, 3].entries()) {
                const command = { type: 'turn', slot, attempt: 1, id, revision, seat: revision % 2, action };
                expect(await station({ ...tablet, command })).toMatchObject({ status: 'live', error: null });
            }
            expect(await station(tablet)).toMatchObject({ assignment: null });
        }
        for (let i = 0; i < 6; i++) {
            expect(await station(tablet)).toMatchObject({ status: 'live' });
        }
        expect(await station(tablet)).toEqual({ closed: 1013 });
        clock.mockReturnValue(now + 5000);
        expect(await station(tablet)).toMatchObject({ status: 'live' });
    }
    finally {
        clock.mockRestore();
    }
});

test('an idle station stops accepting calls after six seconds without contact and can reconnect or be revoked', async () => {
    const { tournament, station } = await fullRoster();
    await tournament(host, 5, lock);
    const tablet = { kind: 'station', key: crypto.randomUUID() };
    const { code } = await station(tablet);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
        expect(await station({ kind: 'pair', code, station: 1 }, host)).toEqual({ ok: true });
        clock.mockReturnValue(now + 5999);
        expect(await tournament(host, 0, { type: 'read' })).toMatchObject({ view: { stations: [1] } });
        clock.mockReturnValue(now + 6000);
        expect(await tournament(host, 6, call)).toMatchObject({
            error: expect.any(String),
            view: { stations: [], cup: { assignments: [] } }
        });
        expect(await station(tablet)).toMatchObject({ status: 'live', assignment: null });
        expect(await tournament(host, 6, call)).toMatchObject({ error: null, view: { stations: [1] } });
        clock.mockReturnValue(now + 12000);
        expect(await station({ kind: 'revoke', station: 1 }, host)).toEqual({ ok: true });
        expect(await station(tablet)).toEqual({ status: 'revoked' });
    }
    finally {
        clock.mockRestore();
    }
});

test('a shared station distinguishes players with the same public name by entry number', async () => {
    const { tournament, station } = await fullRoster();
    const rename = { type: 'rename', name: 'Bea', publicName: true };
    await tournament(host, 5, { ...rename, id: 1 });
    await tournament(host, 6, { ...rename, id: 2 });
    await tournament(host, 7, lock);
    const tablet = await pairTablet(station);
    await tournament(host, 8, call);
    expect(await station(tablet)).toMatchObject({ labels: ['#1 · Bea', '#2 · Bea'] });
});

async function pairTablet(station: RoundTable['station']) {
    const tablet = { kind: 'station', key: crypto.randomUUID() };
    const { code } = await station(tablet);
    await station({ kind: 'pair', code, station: 1 }, host);
    return tablet;
}

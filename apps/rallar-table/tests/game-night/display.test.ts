import { randomInt } from 'node:crypto';
import { expect, it, vi } from 'vitest';

import { startTable, type RoundTable } from './round-table.ts';

vi.mock('node:crypto', { spy: true });

function television() {
    return { kind: 'display', key: crypto.randomUUID() };
}

async function startPairing(table: RoundTable) {
    const screen = television();
    const pending = await table.display(screen);
    expect(pending).toEqual({ status: 'pending', code: expect.stringMatching(/^\d{6}$/), expiresAt: expect.any(Number) });
    return { screen, pair: { kind: 'pair', code: pending.code }, expiresAt: Number(pending.expiresAt) };
}

it('requires the current event organizer and consumes a display code only once', async () => {
    const table = await startTable();
    const { screen, pair } = await startPairing(table);
    expect(await table.display(pair, 'visitor')).toEqual({ ok: false });
    expect(await table.display({ ...pair, lobbyId: 'elsewhere' }, 'organizer')).toEqual({ ok: false });
    table.event.workspaceId = 'elsewhere';
    expect(await table.display(pair, 'organizer')).toEqual({ ok: false });
    table.event.workspaceId = 'default';
    expect(await table.display(screen)).toMatchObject({ status: 'pending', code: pair.code });
    const simultaneous = await Promise.all([table.display(pair, 'organizer'), table.display(pair, 'organizer')]);
    expect(simultaneous).toEqual(expect.arrayContaining([{ ok: true }, { ok: false }]));
    expect(await table.display(pair, 'organizer')).toEqual({ ok: false });
    expect(await table.display({ ...screen, kind: 'revoke' })).toEqual({ ok: false });
    expect(await table.display({ kind: 'revoke' }, 'visitor')).toEqual({ ok: false });
    expect(await table.display(screen)).toMatchObject({ status: 'live', game: 'checkers' });
    expect(await table.display({ kind: 'revoke' }, 'organizer')).toEqual({ ok: true });
    expect(await table.display(screen)).toEqual({ status: 'revoked' });
});

it('keeps a consumed code reserved until its original expiry, even after disconnection', async () => {
    const table = await startTable();
    const generator = vi.mocked(randomInt).mockImplementation(() => 123456);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
        const { pair, expiresAt } = await startPairing(table);
        clock.mockReturnValue(expiresAt - 1);
        expect(await table.display(pair, 'organizer')).toEqual({ ok: true });
        expect(await table.display({ kind: 'revoke' }, 'organizer')).toEqual({ ok: true });
        const collision = await table.display(television());
        expect(await table.display(pair, 'organizer')).toEqual({ ok: false });
        expect(collision).toEqual({ status: 'revoked' });
        clock.mockReturnValue(expiresAt);
        expect(await table.display(television())).toMatchObject({ status: 'pending', code: pair.code });
    }
    finally {
        clock.mockRestore();
        generator.mockRestore();
    }
});

it('rejects an expired display code while the lobby is still open', async () => {
    const table = await startTable();
    const { screen, pair, expiresAt } = await startPairing(table);
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(120_000);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
    try {
        expect(await table.display(pair, 'organizer')).toEqual({ ok: false });
        expect(await table.display(screen)).toEqual({ status: 'revoked' });
    }
    finally {
        clock.mockRestore();
    }
});

it('limits guesses per organizer before another valid display can pair', async () => {
    const table = await startTable();
    const { pair } = await startPairing(table);
    const wrong = { kind: 'pair', code: pair.code === '000001' ? '000002' : '000001' };
    for (let attempt = 0; attempt < 6; attempt++) {
        expect(await table.display(wrong, 'organizer')).toEqual({ ok: false });
    }
    expect(await table.display(pair, 'organizer')).toEqual({ ok: false });
});

it('only shows the current public board and clears it immediately on rotation or lost access', async () => {
    const table = await startTable('battleship');
    const { screen, pair } = await startPairing(table);
    expect(await table.display(pair, 'organizer')).toEqual({ ok: true });
    const first = await table.connect('player-a', false);
    await first.read();
    const second = await table.connect('player-b', false);
    await second.read();
    const privateView = await first.read();
    expect(privateView).toMatchObject({ seat: 0, match: { position: { fleet: expect.anything() } } });
    const display = await table.display(screen);
    expect(display).toMatchObject({
        status: 'live',
        game: 'battleship',
        now: expect.any(Number),
        scores: { people: [], computer: [] },
        tables: [{ computer: false, view: { seat: null, ready: 2, match: { revision: 0 } } }]
    });
    expect(JSON.stringify(display)).not.toMatch(/fleet|session-|fixture-|party-|organizer|player-|secret/i);
    expect(await table.display({ ...screen, kind: 'interrupt' })).toEqual({ ok: false });
    expect(await table.display({ ...screen, kind: 'turn' })).toEqual({ ok: false });
    expect(await table.display(screen)).toMatchObject({ tables: [{ view: { interrupted: false } }] });
    table.event.occurrence++;
    expect(await table.display(screen)).toMatchObject({ tables: [{ view: null }] });
    table.event.admitted.delete('organizer');
    expect(await table.display(screen)).toEqual({ status: 'revoked' });
});

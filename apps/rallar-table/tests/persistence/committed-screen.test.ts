import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';
import { startTable } from '../game-night/round-table.ts';

test('a TV stays on the committed semifinal during a save and after rejection, then advances on successful retry', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'table-tv-'));
    const store = await openTableSnapshots(directory);
    const host = 'organizer';
    const tv = { kind: 'display', key: crypto.randomUUID() };
    const snapshots = vi.fn(async () => store);
    try {
        const { display, tournament } = await startTable('four-in-a-row', { closesAt: Date.now() + 60000, snapshots });
        const { code } = await display(tv);
        await display({ kind: 'pair', code }, host);
        expect(await display(tv)).toMatchObject({ status: 'live', tournament: null });
        expect(snapshots).not.toHaveBeenCalled();

        await tournament(host, 0, { type: 'create', title: 'Friday' });
        const players = [host, 'visitor', 'player-a', 'player-b'];
        for (const [i, player] of players.entries()) {
            await tournament(player, i + 1, { type: 'register', name: 'Guest ' + i, publicName: false });
        }
        await tournament(host, 5, { type: 'lock' });
        const attempt = { slot: 1, attempt: 1 };
        await tournament(host, 6, { ...attempt, type: 'call', station: null });
        for (const seat of [0, 1]) {
            await tournament(players[seat], 0, { ...attempt, type: 'ready', seat });
        }
        const turn = { ...attempt, type: 'turn', id: '6/1/1' };
        for (const [revision, action] of [0, 4, 1, 4, 2, 4].entries()) {
            const seat = revision % 2;
            expect(await tournament(players[seat], 0, { ...turn, revision, action, seat })).toMatchObject({ error: null });
        }
        const before = await display(tv);
        expect(before).toMatchObject({ tournament: { view: { revision: 15 } } });
        const saving = Promise.withResolvers<void>();
        const result = Promise.withResolvers<boolean>();
        vi.spyOn(store, 'save').mockImplementationOnce(() => {
            saving.resolve();
            return result.promise;
        });
        const winningMove = { ...turn, revision: 6, action: 3, seat: 0 };
        const reply = tournament(host, 0, winningMove);
        await saving.promise;
        const pending = await display(tv);
        result.resolve(false);
        expect(await reply).toEqual({ closed: 4002 });
        const rejected = await display(tv);
        expect(pending.tournament).toEqual(before.tournament);
        expect(rejected.tournament).toEqual(before.tournament);
        expect(await tournament(host, 0, winningMove)).toMatchObject({ error: null });
        expect(await display(tv)).toMatchObject({
            tournament: { view: { revision: 16, cup: { draw: { matches: [{ winner: 1 }, { winner: null }, { players: [1, null] }] } } } }
        });
    }
    finally {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    }
}, 20000);

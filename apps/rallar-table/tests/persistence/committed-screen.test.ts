import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    expect,
    test,
    vi
} from 'vitest';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';
import type { TableSnapshotStore } from '../../server/persistence/table-snapshot-store.ts';
import { navyFleet, wonBattleshipGame } from '../battleship/won-battleship-game.ts';
import { wonCheckersGame } from '../checkers/won-checkers-game.ts';
import { openTable, startTable } from '../game-night/round-table.ts';
import { hexReversiFinishes } from '../tournament/replay/hex-reversi-finishes.ts';
import { publicBoardFinishes } from '../tournament/replay/public-board-finishes.ts';

interface PendingSave {
    readonly saving: Promise<void>;
    readonly result: PromiseWithResolvers<boolean>;
}

function deferNextSave(store: TableSnapshotStore): PendingSave {
    const saving = Promise.withResolvers<void>();
    const result = Promise.withResolvers<boolean>();
    vi.spyOn(store, 'save').mockImplementationOnce(() => {
        saving.resolve();
        return result.promise;
    });
    return { saving: saving.promise, result };
}

test('the TV keeps the invitation until the draw lock commits', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'table-tv-'));
    const store = await openTableSnapshots(directory);
    try {
        const { display, tournament } = await startTable('four-in-a-row', { closesAt: Date.now() + 60000, snapshots: async () => store });
        const host = 'organizer';
        const tv = { kind: 'display', key: crypto.randomUUID() };
        await display({ kind: 'pair', code: (await display(tv)).code }, host);
        await tournament(host, 0, { type: 'create', title: 'Friday' });
        for (const [index, name] of ['Ari', 'Bo', 'Cal', 'Dee'].entries()) {
            await tournament(host, index + 1, { type: 'add', name, publicName: false });
        }
        const invitation = 'a'.repeat(64);
        await tournament(host, 5, { type: 'screen', mode: 'bracket', invitation });
        const registration = { tournament: { invitation, view: { revision: 5, showingInvitation: true, cup: null } } };
        expect(await display(tv)).toMatchObject(registration);

        const { saving, result } = deferNextSave(store);
        const reply = tournament(host, 5, { type: 'lock' });
        await saving;
        const pending = await display(tv);
        result.resolve(false);
        expect(await reply).toEqual({ closed: 4002 });
        expect.soft(pending).toMatchObject(registration);
        expect.soft(await display(tv)).toMatchObject(registration);
        expect.soft(await tournament(host, 5, { type: 'read' })).toMatchObject({ view: registration.tournament.view });
        expect.soft(await display(tv)).toMatchObject(registration);

        const locked = { revision: 6, showingInvitation: false };
        expect(await tournament(host, 5, { type: 'lock' })).toMatchObject({ error: null, view: locked });
        expect(await display(tv)).toMatchObject({ tournament: { invitation: null, view: locked } });
    }
    finally {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    }
}, 20000);

test.each(
    [
        ...hexReversiFinishes,
        ...publicBoardFinishes,
        {
            game: 'battleship',
            actions: wonBattleshipGame,
            reason: 'Navy sank all five ships.',
            position: { shots: expect.arrayContaining([{ cell: 91, mark: 'Sunk' }]) }
        },
        {
            game: 'four-in-a-row',
            actions: [0, 4, 1, 4, 2, 4, 3],
            reason: 'Four in a row',
            position: { columns: [[0], [0], [0], [0], [1, 1, 1], [], []] }
        },
        {
            game: 'checkers',
            actions: wonCheckersGame,
            reason: 'Ivory has no legal moves.',
            position: { board: { h8: 'redKing' } }
        },
        {
            game: 'black-hole',
            actions: [0, 1, 2, 3, 10, 4, 5, 6, 7, 8, 9, 17, 12, 11, 15, 13, 14, 18, 19, 20],
            reason: 'F2 · Red 11 · Blue 13. Lower sum wins.',
            position: { last: 20 }
        }
    ] as const
)('the TV shows the $game finish only after the winning move commits', async ({ game, actions, reason, position }) => {
    const directory = await mkdtemp(join(tmpdir(), 'table-tv-'));
    const store = await openTableSnapshots(directory);
    const host = 'organizer';
    const tv = { kind: 'display', key: crypto.randomUUID() };
    const config = { closesAt: Date.now() + 60000, snapshots: async () => store };
    try {
        const { display, tournament } = await startTable(game, config);
        const { code } = await display(tv);
        await display({ kind: 'pair', code }, host);
        expect(await display(tv)).toMatchObject({ status: 'live', tournament: null });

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
        const opening = actions.slice(0, -1);
        for (const [revision, action] of opening.entries()) {
            const seat = revision % 2;
            expect(await tournament(players[seat], 0, { ...turn, revision, action, seat })).toMatchObject({ error: null });
        }
        const before = await display(tv);
        expect(before).toMatchObject({ tournament: { view: { revision: 9 + opening.length, cup: { finishes: [] } } } });
        const { saving, result } = deferNextSave(store);
        const seat = opening.length % 2;
        const winningMove = { ...turn, revision: opening.length, action: actions.at(-1)!, seat };
        const reply = tournament(players[seat], 0, winningMove);
        await saving;
        const pending = await display(tv);
        result.resolve(false);
        expect(await reply).toEqual({ closed: 4002 });
        const rejected = await display(tv);
        expect(pending.tournament).toEqual(before.tournament);
        expect(rejected.tournament).toEqual(before.tournament);

        const recovery = await openTable(game, config);
        const match = {
            id: turn.id,
            revision: opening.length,
            ...(game === 'battleship' && { position: { fleet: navyFleet } })
        };
        const assignment = { ...attempt, allowed: [seat], view: { game, seat, match } };
        expect(await recovery.tournament(players[seat], 0, { type: 'read' })).toMatchObject({
            view: { cup: { assignments: [assignment], finishes: [] } }
        });

        const accepted = await tournament(players[seat], 0, winningMove);
        expect(accepted).toMatchObject({ error: null });
        const finishes = [{ allowed: [], view: { game, seat: null, match: { position, result: { winner: 0, reason } } } }];
        const draw = { matches: [{ winner: 1 }, { winner: null }, { players: [1, null] }] };
        const revision = 9 + actions.length;
        expect(accepted).toMatchObject({ view: { revision, cup: { finishes, draw } } });
        expect(await tournament(players[seat], 0, winningMove)).toMatchObject({ error: expect.any(String) });
        const published = await display(tv);
        expect(published).toMatchObject({ tournament: { view: { revision, cup: { finishes, draw } } } });
        if (game === 'battleship') {
            expect(JSON.stringify([before, pending, rejected, published])).not.toMatch(/"fleets?"|"attacks"/);
        }

        const restarted = await openTable(game, config);
        expect(await restarted.tournament(host, 0, { type: 'read' })).toMatchObject({
            view: { cup: { finishes: [], assignments: [], draw } }
        });

        const next = { slot: 2, attempt: 1 };
        expect(await restarted.tournament(host, revision, { ...next, type: 'physical' })).toMatchObject({ error: null });
        expect(await tournament(host, revision, { ...next, type: 'call', station: null })).toEqual({ closed: 4002 });
        await tournament(host, 0, { type: 'read' });
        expect(await display(tv)).toMatchObject({
            tournament: { view: { revision: revision + 1, cup: { finishes: [], assignments: [{ ...next, physical: { reports: [null, null] } }] } } }
        });
    }
    finally {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    }
}, 20000);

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
import type { NightGame } from '../../src/game-night/round.ts';
import { navyFleet } from '../battleship/won-battleship-game.ts';
import { openTable, startTable } from '../game-night/round-table.ts';
import {
    blockedDominoes,
    otherDominoesHandsAndStock,
    privateDominoesFields
} from '../tournament/replay/dominoes-round.ts';
import { mockDice } from '../tournament/replay/mock-dice.ts';
import { mockDominoesDeal } from '../tournament/replay/mock-dominoes-deal.ts';
import {
    goScoreReview,
    pendingDominoesDraw,
    tournamentFinishes
} from './tournament-finishes.ts';

interface PendingSave {
    readonly saving: Promise<void>;
    readonly result: PromiseWithResolvers<boolean>;
}

const positionsBeforeFinish: Partial<Record<NightGame, object>> = {
    ...goScoreReview,
    chess: { fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2' },
    shogi: {
        sfen: 'lnsg1ksnl/1r2gB1+B1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b - 1',
        repetitions: expect.arrayContaining([{ sfen: 'lnsgk1snl/1r2g2+B1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b B 1', checked: false }])
    },
    xiangqi: { adjudication: { origins: { h5: 'h2', e6: 'b2' }, plies: 6, quietPlies: 3, effective: [2, 2] } },
    ludo: { die: 2, side: 0 },
    'chinese-checkers': { side: 1, board: { 104: 1 } },
    backgammon: { dice: [6, 6], side: 0 },
    dominoes: { side: 1, stockCount: 0, opponentCount: 8, hand: [[2, 2], [0, 0], [2, 5], [5, 5]] },
    battleship: { fleet: navyFleet }
};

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

test.each(tournamentFinishes)(
    'the TV shows the $game finish only after the winning move commits',
    async ({ game, actions, seats, dice, winner, reason, position }) => {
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
            using rolls = dice.length ? mockDice(dice) : undefined;
            using shuffle = game === 'dominoes' ? mockDominoesDeal(blockedDominoes.deal) : undefined;
            await tournament(host, 6, { ...attempt, type: 'call', station: null });
            for (const seat of [0, 1]) {
                await tournament(players[seat], 0, { ...attempt, type: 'ready', seat });
            }
            const turn = { ...attempt, type: 'turn', id: '6/1/1' };
            const opening = actions.slice(0, -1);
            for (const [revision, action] of opening.entries()) {
                const seat = seats[revision];
                if (game === 'dominoes' && revision === pendingDominoesDraw.match.revision) {
                    const resumed = await openTable(game, config);
                    const phone = await resumed.tournament(players[0], 0, { type: 'read' });
                    expect(phone).toMatchObject({ view: { cup: { assignments: [{ allowed: [0], view: pendingDominoesDraw }] } } });
                    expect(JSON.stringify(phone)).not.toMatch(otherDominoesHandsAndStock);
                    const screen = await display(tv);
                    const publicView = { seat: null, match: { revision, position: { counts: [4, 5], stockCount: 11 } } };
                    expect(screen).toMatchObject({ tournament: { view: { cup: { assignments: [{ view: publicView }] } } } });
                    expect(JSON.stringify(screen)).not.toMatch(privateDominoesFields);
                }
                expect(await tournament(players[seat], 0, { ...turn, revision, action, seat })).toMatchObject({ error: null });
            }
            const before = await display(tv);
            expect(before).toMatchObject({ tournament: { view: { revision: 9 + opening.length, cup: { finishes: [] } } } });
            const { saving, result } = deferNextSave(store);
            const seat = seats[opening.length];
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
                position: positionsBeforeFinish[game] ?? expect.any(Object)
            };
            const assignment = { ...attempt, allowed: [seat], view: { game, seat, match } };
            const recovered = await recovery.tournament(players[seat], 0, { type: 'read' });
            expect(recovered).toMatchObject({
                view: { cup: { assignments: [assignment], finishes: [] } }
            });

            const accepted = await tournament(players[seat], 0, winningMove);
            expect(accepted).toMatchObject({ error: null });
            const finishes = [{ allowed: [], view: { game, seat: null, match: { position, result: { winner, reason } } } }];
            const draw = { matches: [{ winner: winner + 1 }, { winner: null }, { players: [winner + 1, null] }] };
            const revision = 9 + actions.length;
            expect(accepted).toMatchObject({ view: { revision, cup: { finishes, draw } } });
            expect(await tournament(players[seat], 0, winningMove)).toMatchObject({ error: expect.any(String) });
            const published = await display(tv);
            expect(published).toMatchObject({ tournament: { view: { revision, cup: { finishes, draw } } } });
            if (game === 'battleship') {
                expect(JSON.stringify([before, pending, rejected, published])).not.toMatch(/"fleets?"|"attacks"/);
            }
            if (game === 'dominoes') {
                expect(JSON.stringify(recovered)).not.toMatch(otherDominoesHandsAndStock);
                expect(JSON.stringify([before, pending, rejected, accepted, published])).not.toMatch(privateDominoesFields);
            }

            rolls?.mockRestore();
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
    },
    20000
);

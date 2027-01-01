import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    expect,
    onTestFinished,
    test,
    vi
} from 'vitest';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';
import { openTable, startTable } from '../game-night/round-table.ts';
import {
    blockedDominoes,
    otherDominoesHandsAndStock,
    privateDominoesFields
} from '../tournament/replay/dominoes-round.ts';
import { mockDice } from '../tournament/replay/mock-dice.ts';
import { mockDominoesDeal } from '../tournament/replay/mock-dominoes-deal.ts';
import { pendingDominoesDraw, tournamentFinishes } from './tournament-finishes.ts';

test.each(tournamentFinishes)(
    'a restarted $game referee keeps the accepted result but clears grants and recalls an unfinished shared game',
    async ({ game, actions, seats, dice, winner, position }) => {
        const directory = await mkdtemp(join(tmpdir(), 'table-recovery-'));
        onTestFinished(() => rm(directory, { recursive: true, force: true }));
        const realNow = Date.now;
        using clock = vi.spyOn(Date, 'now');
        const closesAt = Date.now() + 120000;
        const firstStore = await openTableSnapshots(directory);
        const host = 'organizer';
        const tablet = { kind: 'station', key: crypto.randomUUID() };
        try {
            const { tournament, station, display } = await startTable(game, { closesAt, snapshots: async () => firstStore });
            const tv = { kind: 'display', key: crypto.randomUUID() };
            await display({ kind: 'pair', code: (await display(tv)).code }, host);
            await tournament(host, 0, { type: 'create', title: 'Recovery' });
            for (const [index, name] of ['Ari', 'Bo', 'Cal', 'Dee'].entries()) {
                await tournament(host, index + 1, { type: 'add', name, publicName: false });
            }
            expect(await tournament(host, 5, { type: 'lock' })).toMatchObject({ error: null });
            const { code } = await station(tablet);
            await station({ kind: 'pair', code, station: 1 }, host);
            using rolls = dice.length ? mockDice(dice) : undefined;
            using shuffle = game === 'dominoes' ? mockDominoesDeal(blockedDominoes.deal) : undefined;
            await tournament(host, 6, { type: 'call', slot: 1, attempt: 1, station: 1 });
            const attempt = { slot: 1, attempt: 1 };
            for (const seat of [0, 1]) {
                await station({ ...tablet, command: { type: 'ready', ...attempt, seat } });
            }
            for (const [revision, action] of actions.entries()) {
                // Allow time for each player's choice while the shared station's action budget refills.
                clock.mockImplementation(() => realNow() + (revision + 1) * 500);
                const command = { ...attempt, type: 'turn', seat: seats[revision], id: '6/1/1', revision, action };
                const reply = await station({ ...tablet, command });
                expect(reply).toMatchObject({ error: null });
                if (game === 'dominoes' && revision + 1 === pendingDominoesDraw.match.revision) {
                    expect(reply).toMatchObject({ assignment: { view: pendingDominoesDraw } });
                    expect(JSON.stringify(reply)).not.toMatch(otherDominoesHandsAndStock);
                }
            }
            rolls?.mockRestore();
            const revision = 9 + actions.length;
            const next = { type: 'call', slot: 2, attempt: 1, station: 1 };
            const finished = await station(tablet);
            expect(finished).toMatchObject({ assignment: { ...attempt, allowed: [], view: { seat: null, match: { position, result: { winner } } } } });
            vi.spyOn(firstStore, 'save').mockResolvedValueOnce(false);
            expect(await tournament(host, revision, next)).toEqual({ closed: 4002 });
            expect.soft(await station(tablet)).toEqual(finished);
            const afterRejection = await display(tv);
            expect.soft(afterRejection).toMatchObject({
                tournament: { view: { revision, cup: { assignments: [], finishes: [finished.assignment] } } }
            });
            if (game === 'battleship') {
                expect(JSON.stringify([finished, afterRejection])).not.toMatch(/"fleets?"|"attacks"/);
            }
            if (game === 'dominoes') {
                expect(JSON.stringify([finished, afterRejection])).not.toMatch(privateDominoesFields);
            }

            expect(await tournament(host, revision, next)).toMatchObject({ error: null });
            expect(await station(tablet)).toMatchObject({ assignment: { slot: 2, ready: [] } });
            expect(await display(tv)).toMatchObject({ tournament: { view: { cup: { finishes: [] } } } });
        }
        finally {
            await firstStore.close();
        }

        const store = await openTableSnapshots(directory);
        try {
            const after = await openTable(game, { closesAt, snapshots: async () => store });
            after.event.inactive = 'visitor';
            expect(await after.tournament('visitor', 0, { type: 'read' })).toMatchObject({ view: null });
            after.event.inactive = undefined;
            const [recovered, concurrent] = await Promise.all([
                after.tournament('visitor', 0, { type: 'read' }),
                after.tournament(host, 0, { type: 'read' })
            ]);
            expect(concurrent).toMatchObject({ error: null, view: { title: 'Recovery' } });
            expect(recovered).toMatchObject({
                view: {
                    title: 'Recovery',
                    stations: [],
                    cup: {
                        assignments: [],
                        draw: {
                            matches: [
                                { winner: winner + 1 },
                                { attempt: 2 },
                                { players: [winner + 1, null] }
                            ]
                        }
                    }
                }
            });
            expect(JSON.stringify(recovered)).not.toContain('Ari');
            expect(await after.station(tablet)).toMatchObject({ status: 'pending' });
            const persisted = await store.read('night', closesAt);
            expect(persisted?.value).not.toContain(tablet.key);
            expect(persisted?.value).not.toContain('Bearer');
        }
        finally {
            await store.close();
        }
    },
    30000
);

// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from 'vitest';

import { SimulatedTown } from './simulated-town.ts';

/** From the return to following the others. Browser runs took up to 11 s, their page and network included. */
const RETURN_LIMIT_MS = 10_000;
const COUNTDOWN_MS = 3_000;

const absences = [
    { role: 'host', absent: 'alice', staying: 'bob' },
    { role: 'guest', absent: 'bob', staying: 'alice' }
] as const;

/** The first player hosts, and all of them play. */
async function openTown(players: readonly string[]): Promise<SimulatedTown> {
    const town = new SimulatedTown(players[0]);
    onTestFinished(() => town.stop());
    for (const player of players) {
        town.open(player);
    }
    await town.host(players[0]);
    await playFromLobby(town, players);
    return town;
}

async function playFromLobby(town: SimulatedTown, players: readonly string[]): Promise<void> {
    await startFromLobby(town, players);
    await town.until('all play', () => players.every((player) => isIn(town, player, 'playing')), RETURN_LIMIT_MS);
}

async function startFromLobby(town: SimulatedTown, players: readonly string[]): Promise<void> {
    await town.until(
        'all share one lobby',
        () => players.every((player) => isIn(town, player, 'lobby') && town.view(player).match?.members.length === players.length),
        RETURN_LIMIT_MS
    );
    for (const player of players) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    const host = players.find((player) => town.view(player).isDirector) ?? '';
    await town.until('all are ready', () => town.view(host).match?.members.every((member) => member.ready) === true, RETURN_LIMIT_MS);
    await town.act(host, { kind: 'start' });
}

function isIn(town: SimulatedTown, player: string, phase: 'lobby' | 'playing' | 'interrupted'): boolean {
    return town.view(player).match?.phase === phase;
}

/** The round ends without the absent players, and the one who stayed opens the next lobby. */
async function openNextLobby(town: SimulatedTown, staying: string): Promise<void> {
    await town.until('the round is interrupted', () => isIn(town, staying, 'interrupted'), 60_000);
    await town.act(staying, { kind: 'rematch', nextMatchId: 'next' });
    await town.until('the next lobby is open', () => town.view(staying).match?.matchId === 'next', RETURN_LIMIT_MS);
}

async function expectSharedPlay(town: SimulatedTown, players: readonly string[]): Promise<void> {
    const reached = Math.max(...players.map((player) => town.view(player).match?.tick ?? 0));
    await town.until('the round goes on for all', () =>
        players.every((player) => {
            const { match, recovering, interruption } = town.view(player);
            return match?.matchId === 'next' && match.phase === 'playing' && match.tick > reached + 30 &&
                !recovering && !interruption;
        }), RETURN_LIMIT_MS);
}

describe('a player who returns after the others opened another match', () => {
    it.each(absences.flatMap((absence) => [
        { ...absence, outage: 'closed' as const },
        { ...absence, outage: 'silent' as const }
    ]))('watches the running round as a former $role after a $outage outage, and plays the next one', async ({ absent, staying, outage }) => {
        const town = await openTown(['alice', 'bob']);
        town.cutOff(absent, outage);
        await openNextLobby(town, staying);
        town.open('dave');
        await playFromLobby(town, [staying, 'dave']);

        town.bringBack(absent);

        await expectSharedPlay(town, ['alice', 'bob', 'dave']);
        expect(['alice', 'bob', 'dave'].map((player) => town.view(player).observing)).toEqual(
            ['alice', 'bob', 'dave'].map((player) => player === absent)
        );
    });

    it.each(absences)('joins the lobby of the one player who stayed, as a former $role', async ({ absent, staying }) => {
        const town = await openTown(['alice', 'bob']);
        town.cutOff(absent, 'closed');
        await openNextLobby(town, staying);

        town.bringBack(absent);

        await playFromLobby(town, ['alice', 'bob']);
    });

    it.each(absences.flatMap((absence) => [0, 200, 1_000, COUNTDOWN_MS - 100, COUNTDOWN_MS + 100].map((afterMs) => ({ ...absence, afterMs }))))(
        'settles with the others when a former $role returns $afterMs ms after the start',
        async ({ absent, staying, afterMs }) => {
            const players = ['alice', 'bob', 'dave'];
            const town = await openTown(['alice', 'bob']);
            town.cutOff(absent, 'closed');
            await openNextLobby(town, staying);
            town.open('dave');
            await startFromLobby(town, [staying, 'dave']);
            await town.pass(afterMs);

            town.bringBack(absent);

            await town.pass(COUNTDOWN_MS + RETURN_LIMIT_MS);
            const [first, ...others] = players.map((player) => town.view(player));
            expect(first).toMatchObject({ recovering: false, interruption: undefined, match: { matchId: 'next' } });
            for (const other of others) {
                expect(other).toMatchObject({ recovering: false, interruption: undefined });
                expect(other.match).toMatchObject({ matchId: 'next', phase: first.match?.phase });
            }
        }
    );

    it('lets a former host and a former guest return together', async () => {
        const town = await openTown(['alice', 'bob', 'carol']);
        town.cutOff('alice', 'closed');
        town.cutOff('carol', 'silent');
        await openNextLobby(town, 'bob');
        town.open('dave');
        await playFromLobby(town, ['bob', 'dave']);

        town.bringBack('alice');
        town.bringBack('carol');

        await expectSharedPlay(town, ['alice', 'bob', 'carol', 'dave']);
        expect(town.view('bob').isDirector).toBe(true);
    });
});

// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { SimulatedTown } from './simulated-town.ts';

/** From a present host to a round that goes on: 4.5 s of waiting, and the agreement after it. */
const WAY_OUT_LIMIT_MS = 8_000;
const HOST_LOSS_LIMIT_MS = 20_000;

async function openRound(players: readonly string[]): Promise<{ town: SimulatedTown; matchId: string; }> {
    const town = await openLobby(players);
    for (const player of players) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    await town.until('all are ready', () => town.view(players[0]).match?.members.every((member) => member.ready) === true, 10_000);
    await town.act(players[0], { kind: 'start' });
    await town.until('all play', () => players.every((player) => town.view(player).match?.phase === 'playing'), 10_000);
    await town.pass(5_000);
    return { town, matchId: town.view(players[0]).match?.matchId ?? '' };
}

/** The first player hosts. */
async function openLobby(players: readonly string[]): Promise<SimulatedTown> {
    const town = new SimulatedTown(players[0]);
    onTestFinished(() => town.stop());
    for (const player of players) {
        town.open(player);
    }
    await town.host(players[0]);
    await town.until('one lobby', () => players.every((player) => town.view(player).match?.members.length === players.length), 10_000);
    return town;
}

/** The round is the same one, and its clock runs for everyone from where the furthest page had it. */
async function expectRoundGoesOn(town: SimulatedTown, players: readonly string[], matchId: string): Promise<void> {
    const reached = Math.max(...players.map((player) => town.view(player).match?.tick ?? 0));
    await town.until('the round goes on for all', () =>
        players.every((player) => {
            const { match, recovering } = town.view(player);
            return match?.matchId === matchId && match.phase === 'playing' && match.tick > reached && !recovering;
        }), WAY_OUT_LIMIT_MS);
}

describe('a player who is made host while behind the others', () => {
    it.each(['closed', 'silent'] as const)('goes on with their round after a %s outage', async (outage) => {
        const { town, matchId } = await openRound(['zoe', 'bob', 'carol']);
        town.cutOff('bob', outage);
        await town.pass(17_000);
        const missed = town.view('carol').match?.tick ?? 0;
        expect(missed).toBeGreaterThan(town.view('bob').match?.tick ?? 0);

        town.cutOff('zoe', 'silent');
        await town.pass(3_000);
        town.bringBack('bob');

        await town.until('bob hosts', () => town.view('bob').isDirector, HOST_LOSS_LIMIT_MS);
        await expectRoundGoesOn(town, ['bob', 'carol'], matchId);
        expect(town.view('carol').match?.tick).toBeGreaterThan(missed);
    });

    it('leaves the room one host when two players return together and the host drops out', async () => {
        const { town, matchId } = await openRound(['zoe', 'alice', 'bob', 'carol']);
        town.cutOff('alice', 'closed');
        town.cutOff('bob', 'silent');
        await town.pass(17_000);
        town.cutOff('zoe', 'silent');
        town.delayDeliveries([30, 700, 90, 350]);
        town.bringBack('alice');
        await town.pass(900);
        town.bringBack('bob');

        const players = ['alice', 'bob', 'carol'];
        await town.until('there is a host', () => players.some((player) => town.view(player).isDirector), HOST_LOSS_LIMIT_MS);
        await expectRoundGoesOn(town, players, matchId);
        expect(players.filter((player) => town.view(player).isDirector)).toHaveLength(1);
    });
});

describe('a host whose page is loaded again', () => {
    it('gets the round back from the player who stayed when the server never missed it', async () => {
        const { town, matchId } = await openRound(['alice', 'bob']);
        await town.reload('alice', 0);
        await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
        expect(town.view('alice').isDirector).toBe(true);
    });

    it('gets the round back after the players had already agreed anew once', async () => {
        const { town, matchId } = await openRound(['alice', 'bob', 'carol']);
        town.cutOff('carol', 'closed');
        await town.pass(20_000);
        await town.reload('alice', 0);
        await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
    });

    it.each([300, 500, 600, 800])('gets the round back when a player dropped out %d ms before', async (beforeMs) => {
        const { town, matchId } = await openRound(['alice', 'bob', 'carol']);
        town.cutOff('carol', 'closed');
        await town.until('bob pauses for the missing player', () => town.view('bob').recovering, 20_000);
        await town.until('the room lost carol', () => !town.lists('carol'), 20_000);
        await town.pass(beforeMs);
        await town.reload('alice', 0);
        await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
    });

    it.each([18, 25, 35, 47])('gets the round back, and opens no other, with most messages lost (seed %d)', async (seed) => {
        const { town, matchId } = await openRound(['alice', 'bob']);
        town.loseDeliveries(0.6, seed);
        await town.reload('alice', 0);
        await town.until('alice has the round', () => town.view('alice').match?.matchId === matchId, WAY_OUT_LIMIT_MS);
        await town.pass(10_000);
        expect(['alice', 'bob'].map((player) => town.view(player).match?.matchId)).toEqual([matchId, matchId]);
    });

    it.each([10, 3_600])('gets the round back when the device clock was set back by %d s in between', async (seconds) => {
        const { town, matchId } = await openRound(['alice', 'bob']);
        const now = performance.now.bind(performance);
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() - seconds * 1_000);
        onTestFinished(() => clock.mockRestore());
        await town.reload('alice', 0);
        await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
    });

    it('hears a guest whose page was loaded again as well', async () => {
        const town = await openLobby(['alice', 'bob']);
        await town.act('bob', { kind: 'ready', ready: true });
        const isReady = () => town.view('alice').match?.members.find((member) => member.id === 'bob')?.ready;
        await town.until('alice sees bob ready', () => isReady() === true, WAY_OUT_LIMIT_MS);
        await town.reload('bob', 0);
        await town.until('bob is back', () => town.view('bob').match?.phase === 'lobby', WAY_OUT_LIMIT_MS);
        await town.act('bob', { kind: 'ready', ready: false });
        await town.until('alice sees bob not ready', () => isReady() === false, WAY_OUT_LIMIT_MS);
    });

    it('gets the lobby back from the player who stayed', async () => {
        const town = await openLobby(['alice', 'bob']);
        await town.pass(20_000);
        const { matchId } = town.view('bob').match!;
        await town.reload('alice', 0);
        await town.until('one lobby', () => town.view('alice').match?.matchId === matchId, WAY_OUT_LIMIT_MS);
        await town.act('alice', { kind: 'ready', ready: true });
        await town.until(
            'bob sees alice ready',
            () => town.view('bob').match?.members.find((member) => member.id === 'alice')?.ready === true,
            WAY_OUT_LIMIT_MS
        );
    });

    it('gets the round back from a player who never noticed a short silence of its own', async () => {
        const { town, matchId } = await openRound(['alice', 'bob']);
        town.cutOff('bob', 'silent');
        await town.pass(1_500);
        await town.reload('alice', 1_500);
        await town.host('alice');
        await town.pass(3_500);
        town.bringBack('bob');
        await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
    });
});

describe('a player who returns with more of the round than the host has', () => {
    it('accepts the end that the first player back gave the round alone, after everybody was away', async () => {
        const { town } = await openRound(['zoe', 'bob', 'carol']);
        town.cutOff('bob', 'closed');
        await town.pass(18_000);
        town.cutOff('zoe', 'closed');
        town.cutOff('carol', 'closed');
        await town.pass(15_000);
        town.bringBack('bob');
        await town.until('bob ended it alone', () => town.view('bob').match?.phase === 'interrupted', 60_000);
        town.bringBack('carol');
        await town.until('both see it ended', () => town.view('carol').match?.phase === 'interrupted', 30_000);
    });
});

describe('a round nobody is missing from', () => {
    it.each([{ delaysMs: [30] }, { delaysMs: [200, 1_500, 400, 900, 60] }, { delaysMs: [2_000] }])(
        'needs no player to show the host a state when messages take $delaysMs ms in turn',
        async ({ delaysMs }) => {
            const { town } = await openRound(['alice', 'bob', 'carol', 'dave']);
            town.delayDeliveries(delaysMs);
            await town.pass(20_000);
            expect(town.countSent('proposal')).toBeGreaterThan(0);
            expect(town.countSent('show')).toBe(0);
        }
    );
});

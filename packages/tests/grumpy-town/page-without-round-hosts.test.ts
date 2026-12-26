// @vitest-environment happy-dom
import { expect, it, onTestFinished } from 'vitest';

import { SimulatedTown } from './simulated-town.ts';

const PLAYS_ON_WITHIN_MS = 10_000;

/** The first player hosts, and all of them play. */
async function openRound(players: readonly string[]): Promise<{ town: SimulatedTown; matchId: string; }> {
    const town = new SimulatedTown(players[0]);
    onTestFinished(() => town.stop());
    for (const player of players) {
        town.open(player);
    }
    await town.host(players[0]);
    await town.until('one lobby', () => players.every((player) => town.view(player).match?.members.length === players.length), 10_000);
    for (const player of players) {
        await town.act(player, { kind: 'ready', ready: true });
    }
    await town.until('all are ready', () => town.view(players[0]).match?.members.every((member) => member.ready) === true, 10_000);
    await town.act(players[0], { kind: 'start' });
    await town.until('all play', () => players.every((player) => town.view(player).match?.phase === 'playing'), 10_000);
    await town.pass(5_000);
    return { town, matchId: town.view(players[0]).match?.matchId ?? '' };
}

async function expectRoundGoesOn(town: SimulatedTown, players: readonly string[], matchId: string): Promise<void> {
    await town.until('the round goes on for all', () =>
        players.every((player) => {
            const { match, recovering } = town.view(player);
            return match?.matchId === matchId && match.phase === 'playing' && !recovering;
        }), PLAYS_ON_WITHIN_MS);
}

it.each([600, 800, 1_000])('lets a reloaded host that is first in line host again after %d ms', async (awayMs) => {
    const { town, matchId } = await openRound(['alice', 'bob', 'carol']);
    await town.reload('alice', awayMs);
    await expectRoundGoesOn(town, ['alice', 'bob', 'carol'], matchId);
    expect(town.view('alice').isDirector).toBe(true);
});

it('leaves a player whose page is loaded again alone in the town to press for a lobby, until another player is back', async () => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    town.cutOff('bob', 'closed');
    await town.pass(15_000);
    await town.reload('alice', 1_000);
    await town.pass(10_000);
    expect(town.view('alice')).toMatchObject({ isDirector: false, match: undefined, appointmentEligibility: { allowed: true } });

    town.bringBack('bob');
    await town.until('alice hosts', () => town.view('alice').isDirector, PLAYS_ON_WITHIN_MS);
    await town.until('both share one match', () => ['alice', 'bob'].every((player) => town.view(player).match?.matchId === matchId), PLAYS_ON_WITHIN_MS);
});

it.each([0, 3_000, 9_000])('keeps the round of a player lost %d ms before the reload, who the server still lists', async (lostMs) => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    town.cutOff('bob', 'closed');
    await town.pass(lostMs);
    await town.reload('alice', 1_000);
    await town.pass(15_000);
    expect(town.view('alice')).toMatchObject({ isDirector: true, match: undefined, appointmentEligibility: { allowed: true } });

    town.bringBack('bob');
    await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
});

it.each([50, 300, 1_200])('keeps the round when it hears %d ms late that the other player is back', async (delayMs) => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    town.cutOff('bob', 'closed');
    await town.reload('alice', 1_000);
    await town.pass(15_000);

    town.delayRoomNews('alice', delayMs);
    town.bringBack('bob');
    await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
});

it.each([4_000, 6_500, 8_000, 9_500])('keeps the round when the first state shown after %d ms is lost', async (cutOffMs) => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    town.cutOff('bob', 'closed');
    await town.reload('alice', 1_000);
    await town.pass(cutOffMs - 1_000);
    town.loseNext('show');
    town.bringBack('bob');
    await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
});

it.each([0, 200, 450])('gets the round back at once when its page is back after %d ms and it still hosts', async (awayMs) => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    await town.reload('alice', awayMs);
    await town.until('alice has the round', () => town.view('alice').match?.matchId === matchId, 1_000);
});

it('does not count the time in which it is cut off itself', async () => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    town.cutOff('bob', 'closed');
    await town.reload('alice', 1_000);
    await town.pass(3_000);
    expect(town.view('alice').isDirector).toBe(true);
    town.cutOff('alice', 'closed');
    await town.pass(5_000);
    town.bringBack('alice');
    await town.pass(500);
    town.bringBack('bob');
    await expectRoundGoesOn(town, ['alice', 'bob'], matchId);
});

it('opens a lobby when the other player has no round either', async () => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    await town.reload('bob', 1_000);
    await town.reload('alice', 1_000);
    await town.until('both have a lobby', () => ['alice', 'bob'].every((player) => town.view(player).match?.phase === 'lobby'), PLAYS_ON_WITHIN_MS);
    expect(town.view('alice').match?.matchId).not.toBe(matchId);
});

it('opens a lobby for a player who hosts alone and presses for it', async () => {
    const { town, matchId } = await openRound(['alice', 'bob']);
    town.cutOff('bob', 'closed');
    await town.reload('alice', 1_000);
    await town.pass(15_000);

    await town.host('alice');
    await town.until('alice has a lobby', () => town.view('alice').match?.phase === 'lobby', 2_000);
    expect(town.view('alice').match?.matchId).not.toBe(matchId);
    expect(town.view('alice').appointmentEligibility.allowed).toBe(false);
});

it('lets a player who comes first in line and never played take over from a lost host', async () => {
    const { town, matchId } = await openRound(['bob', 'carol', 'dave']);
    town.open('alice');
    town.cutOff('bob', 'closed');
    await town.until('alice hosts', () => town.view('alice').isDirector, 20_000);
    await town.until(
        'all show one match',
        () => ['alice', 'carol', 'dave'].every((player) => town.view(player).match?.matchId === matchId),
        PLAYS_ON_WITHIN_MS
    );
});

it('opens no town by itself that never had a host', async () => {
    const town = new SimulatedTown('alice');
    onTestFinished(() => town.stop());
    town.open('alice');
    town.open('bob');
    await town.pass(10_000);
    for (const player of ['alice', 'bob']) {
        expect(town.view(player)).toMatchObject({ isDirector: false, match: undefined });
    }
    expect(town.view('alice').appointmentEligibility.allowed).toBe(true);
});

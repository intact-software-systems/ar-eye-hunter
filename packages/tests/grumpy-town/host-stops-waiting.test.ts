// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from 'vitest';

import { TownMatchCheckpoints, type TownCheckpoint } from '../../../apps/grumpy-town/src/match/agreement/match-checkpoints.ts';
import { createTownMatch } from '../../../apps/grumpy-town/src/match/town-match.ts';
import { SimulatedTown } from './simulated-town.ts';

/** 4.5 s of waiting for the missing report, and the agreement after it. */
const GOES_ON_WITHIN_MS = 8_000;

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

describe('a host that took over', () => {
    it.each([
        { players: ['zoe', 'bob'] },
        { players: ['zoe', 'bob', 'carol'] },
        { players: ['zoe', 'alice', 'bob', 'carol'] }
    ])('goes on with the round of $players after the first one loaded its page again', async ({ players }) => {
        const { town, matchId } = await openRound(players);
        const reached = town.view(players[1]).match?.tick ?? 0;
        await town.reload('zoe', 1_000);
        await town.until('the round goes on for all', () =>
            players.every((player) => {
                const { match, recovering } = town.view(player);
                return match?.matchId === matchId && match.phase === 'playing' && match.tick > reached && !recovering;
            }), GOES_ON_WITHIN_MS);
        expect(town.view('zoe').isDirector).toBe(false);
    });

    it('does not go on alone, and ends the round when nobody comes back', async () => {
        const { town } = await openRound(['zoe', 'bob']);
        town.cutOff('zoe', 'closed');
        await town.until('bob hosts', () => town.view('bob').isDirector, 20_000);
        const reached = town.view('bob').match?.tick;
        await town.pass(10_000);
        expect(town.view('bob')).toMatchObject({ recovering: true, match: { phase: 'playing', tick: reached } });
        await town.until('the round is over', () => town.view('bob').match?.phase === 'interrupted', 30_000);
        expect(town.view('bob').match?.tick).toBe(reached);
    });

    it.each([14_000, 16_000, 18_000, 20_000].flatMap((awayMs) => [3_000, 6_000, 8_000].map((laterMs) => ({ awayMs, laterMs }))))(
        'sets nobody back when it was away for $awayMs ms and a player who knows more returns $laterMs ms after it hosts',
        async ({ awayMs, laterMs }) => {
            const players = ['zoe', 'bob', 'carol'];
            const { town, matchId } = await openRound(players);
            town.cutOff('bob', 'closed');
            await town.pass(awayMs);
            const reached = town.view('zoe').match?.tick ?? 0;
            expect(reached).toBeGreaterThan(town.view('bob').match?.tick ?? 0);
            town.cutOff('zoe', 'closed');
            town.hearLeave('zoe');
            await town.reload('carol', 500);
            town.bringBack('bob');
            await town.until('bob hosts', () => town.view('bob').isDirector, 20_000);
            await town.pass(laterMs);
            town.bringBack('zoe');

            await town.until('the round goes on for all', () =>
                players.every((player) => {
                    const { match, recovering } = town.view(player);
                    expect(player === 'zoe' ? match?.tick : reached).toBeGreaterThanOrEqual(reached);
                    return match?.matchId === matchId && match.phase === 'playing' && match.tick > reached && !recovering;
                }), 10_000);
        }
    );

    it.each([4_000, 10_000])('sets nobody back when it never noticed its own silence of %d ms', async (silentMs) => {
        const { town, matchId } = await openRound(['zoe', 'bob', 'carol']);
        town.cutOff('bob', 'silent');
        town.hearLeave('bob');
        await town.pass(silentMs);
        const reached = town.view('zoe').match?.tick ?? 0;
        expect(reached).toBeGreaterThan(town.view('bob').match?.tick ?? 0);
        town.cutOff('zoe', 'closed');
        town.hearLeave('zoe');
        await town.reload('carol', 500);
        town.bringBack('bob');
        await town.until('bob hosts', () => town.view('bob').isDirector, 20_000);
        await town.pass(6_000);
        town.bringBack('zoe');
        await town.until('the round goes on for all', () =>
            ['zoe', 'bob', 'carol'].every((player) => {
                const { match, recovering } = town.view(player);
                expect(player === 'zoe' ? match?.tick : reached).toBeGreaterThanOrEqual(reached);
                return match?.matchId === matchId && match.phase === 'playing' && match.tick > reached && !recovering;
            }), 10_000);
    });

    it('loses nothing of a player who is there and answers too late', async () => {
        const { town, matchId } = await openRound(['zoe', 'bob', 'carol']);
        town.cutOff('bob', 'closed');
        await town.pass(17_000);
        const reached = town.view('carol').match?.tick ?? 0;
        expect(reached).toBeGreaterThan(town.view('bob').match?.tick ?? 0);
        town.slowDown('carol', 6_000);
        town.cutOff('zoe', 'silent');
        await town.pass(3_000);
        town.bringBack('bob');
        await town.until('bob hosts', () => town.view('bob').isDirector, 20_000);

        await town.until('bob has what carol confirmed', () => (town.view('bob').match?.tick ?? 0) >= reached, 20_000);
        expect(town.view('carol').match).toMatchObject({ matchId, phase: 'playing' });
        expect(town.view('carol').match?.tick).toBeGreaterThanOrEqual(reached);
    });
});

describe('the wait of a host for missing reports', () => {
    const alice = { id: 'alice', sessionId: 'alice-session', displayName: 'Alice' };
    const bob = { id: 'bob', sessionId: 'bob-session', displayName: 'Bob' };
    const lobby = createTownMatch('round', [alice, bob]).right!;
    const confirmed: TownCheckpoint = {
        epoch: 1,
        sequence: 5,
        digest: 'a'.repeat(64),
        state: { ...lobby, phase: 'playing', tick: 50, remainingTicks: lobby.remainingTicks - 50 }
    };

    function openNewHost(present: readonly typeof alice[]): TownMatchCheckpoints {
        const page = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members: [alice, bob] }, 'bob-session');
        page.propose(confirmed, 'alice-session');
        page.acknowledge(confirmed, 'alice-session');
        page.acknowledge(confirmed, 'bob-session');
        page.commit(confirmed, 'alice-session');
        page.changeAuthority({ epoch: 2, sessionId: 'bob-session', members: present });
        page.recover('bob-session', confirmed, true);
        return page;
    }

    it('ends after 4.5 s while another player is there', () => {
        const host = openNewHost([alice, bob]);
        host.observeWait(10_000);
        host.observeWait(14_499);
        expect(host.getState().recovered).toBe(false);
        host.observeWait(14_500);
        expect(host.getState().recovered).toBe(true);
    });

    it('does not end while the host is alone, and starts when somebody comes back', () => {
        const host = openNewHost([bob]);
        host.observeWait(10_000);
        host.observeWait(30_000);
        expect(host.getState().recovered).toBe(false);
        host.changeAuthority({ epoch: 2, sessionId: 'bob-session', members: [alice, bob] });
        host.observeWait(30_100);
        expect(host.getState().recovered).toBe(false);
        host.observeWait(34_600);
        expect(host.getState().recovered).toBe(true);
        host.changeAuthority({ epoch: 2, sessionId: 'bob-session', members: [bob] });
        expect(host.getState().recovered).toBe(false);
    });

    it('does not count the time in which the host is cut off itself', () => {
        const host = openNewHost([alice, bob]);
        host.observeWait(10_000);
        host.interruptWait();
        host.observeWait(20_000);
        expect(host.getState().recovered).toBe(false);
        host.observeWait(24_500);
        expect(host.getState().recovered).toBe(true);
    });

    it('gives no word of its own to a host that waited in vain as a guest before', () => {
        const page = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members: [alice, bob] }, 'bob-session');
        page.propose(confirmed, 'alice-session');
        page.observeWait(10_000);
        page.observeWait(14_500);
        expect(page.getState().waitedInVain).toBe(true);
        page.changeAuthority({ epoch: 2, sessionId: 'bob-session', members: [alice, bob] });
        const own: TownCheckpoint = { epoch: 2, sequence: 9, digest: 'c'.repeat(64), state: lobby };
        expect(page.propose(own, 'bob-session').right).toBe(true);
        page.acknowledge(own, 'bob-session');
        page.commit(own, 'bob-session');
        page.observeWait(30_000);
        page.commit(own, 'bob-session');
        expect(page.getState().committed).toBeUndefined();
        page.acknowledge(own, 'alice-session');
        expect(page.getState().committed).toBe(own);
    });

    it('confirms nothing without the answer of everyone who is there', () => {
        const host = openNewHost([alice, bob]);
        host.observeWait(10_000);
        host.observeWait(14_500);
        const next: TownCheckpoint = {
            ...confirmed,
            epoch: 2,
            sequence: 9,
            digest: 'b'.repeat(64),
            state: { ...confirmed.state, tick: 60, remainingTicks: lobby.remainingTicks - 60 }
        };
        expect(host.propose(next, 'bob-session').right).toBe(true);
        host.acknowledge(next, 'bob-session');
        host.commit(next, 'bob-session');
        expect(host.getState().committed).toBe(confirmed);
    });
});

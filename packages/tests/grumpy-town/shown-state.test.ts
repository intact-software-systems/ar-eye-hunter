import { describe, expect, it } from 'vitest';

import { TownMatchCheckpoints, type TownCheckpoint } from '../../../apps/grumpy-town/src/match/agreement/match-checkpoints.ts';
import { TOWN_MATCH_BUILD, TOWN_MATCH_PROTOCOL, type TownMatchFrame } from '../../../apps/grumpy-town/src/match/match-protocol.ts';
import { resolveTownFrameMatchId } from '../../../apps/grumpy-town/src/match/realtime/resolve-town-frame-match-id.ts';
import { createTownMatch } from '../../../apps/grumpy-town/src/match/town-match.ts';

const alice = { id: 'alice', sessionId: 'alice-session', displayName: 'Alice' };
const bob = { id: 'bob', sessionId: 'bob-session', displayName: 'Bob' };
const carol = { id: 'carol', sessionId: 'carol-session', displayName: 'Carol' };
const members = [alice, bob, carol];
const lobby = createTownMatch('round', members).right!;
const withoutBobsSeat = lobby.members.filter((member) => member.id !== 'bob');

function toPlayingAt(epoch: number, sequence: number, matchId = 'round'): TownCheckpoint {
    const tick = sequence * 10;
    return {
        epoch,
        sequence,
        digest: sequence.toString(16).padStart(64, '0'),
        state: { ...lobby, matchId, phase: 'playing', tick, remainingTicks: lobby.remainingTicks - tick }
    };
}

/** Every player confirmed it, as this page heard. */
function confirm(page: TownMatchCheckpoints, checkpoint: TownCheckpoint): void {
    const host = page.getState().authority.sessionId;
    page.propose(checkpoint, host);
    for (const member of members) {
        page.acknowledge(checkpoint, member.sessionId);
    }
    page.commit(checkpoint, host);
}

describe('what a host that is behind takes over', () => {
    const known = toPlayingAt(1, 5);
    const laterInRound = toPlayingAt(1, 8);
    const laterAppointment = toPlayingAt(2, 6, 'next');

    function openHostBehind(): TownMatchCheckpoints {
        const page = new TownMatchCheckpoints({ epoch: 1, sessionId: 'carol-session', members }, 'alice-session');
        confirm(page, known);
        page.changeAuthority({ epoch: 3, sessionId: 'alice-session', members });
        return page;
    }

    it.each([
        { first: laterInRound, second: laterAppointment },
        { first: laterAppointment, second: laterInRound }
    ])('is the later of two different states, whichever player shows it first', ({ first, second }) => {
        const host = openHostBehind();
        host.adoptShownState(first, 'bob-session');
        host.adoptShownState(second, 'carol-session');
        expect(host.getState().committed).toBe(laterAppointment);
    });

    it('is never an earlier state, one of a later appointment, or one its sender did not take part in', () => {
        const host = openHostBehind();
        const withoutBob: TownCheckpoint = { ...laterInRound, state: { ...laterInRound.state, members: withoutBobsSeat } };
        expect(host.adoptShownState(toPlayingAt(1, 4), 'bob-session')).toBe(false);
        expect(host.adoptShownState(known, 'bob-session')).toBe(false);
        expect(host.adoptShownState(toPlayingAt(4, 9), 'bob-session')).toBe(false);
        expect(host.adoptShownState(laterInRound, 'outsider')).toBe(false);
        expect(host.adoptShownState(withoutBob, 'bob-session')).toBe(false);
        expect(host.getState().committed).toBe(known);
    });

    it('is nothing once the players have agreed under this host', () => {
        const host = openHostBehind();
        host.adoptShownState(laterInRound, 'bob-session');
        const agreed = toPlayingAt(3, 9);
        confirm(host, agreed);
        expect(host.adoptShownState(laterAppointment, 'carol-session')).toBe(false);
        expect(host.adoptShownState(toPlayingAt(3, 400), 'carol-session')).toBe(false);
        expect(host.getState().committed).toBe(agreed);
    });

    it('is a later state also after the host confirmed something alone', () => {
        const host = new TownMatchCheckpoints({ epoch: 3, sessionId: 'alice-session', members: [alice] }, 'alice-session');
        const alone: TownCheckpoint = {
            ...toPlayingAt(3, 2),
            state: { ...lobby, matchId: 'alone', members: lobby.members.filter((member) => member.id === 'alice') }
        };
        host.propose(alone, 'alice-session');
        host.acknowledge(alone, 'alice-session');
        host.commit(alone, 'alice-session');
        expect(host.getState().committed).toBe(alone);
        host.changeAuthority({ epoch: 3, sessionId: 'alice-session', members });
        const beforeReload = toPlayingAt(3, 9);
        expect(host.adoptShownState(beforeReload, 'bob-session')).toBe(true);
    });

    it('is refused by a page that does not host', () => {
        const guest = new TownMatchCheckpoints({ epoch: 1, sessionId: 'bob-session', members }, 'alice-session');
        expect(guest.adoptShownState(laterInRound, 'bob-session')).toBe(false);
    });
});

describe('a player without an agreement', () => {
    const confirmed = toPlayingAt(1, 5);
    const otherMatch = toPlayingAt(2, 6, 'other');

    function openWaitingGuest(): TownMatchCheckpoints {
        const page = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members }, 'bob-session');
        confirm(page, confirmed);
        page.changeAuthority({ epoch: 2, sessionId: 'carol-session', members });
        return page;
    }

    it('keeps its round for 4.5 s under the present host, and follows that host after it', () => {
        const guest = openWaitingGuest();
        guest.observeWait(10_000);
        guest.observeWait(14_499);
        expect(guest.propose(otherMatch, 'carol-session').left).toBeDefined();
        guest.observeWait(14_500);
        expect(guest.propose(otherMatch, 'carol-session').right).toBe(true);
    });

    it.each([{ phase: 'playing' as const }, { phase: 'interrupted' as const }])(
        'goes back to an earlier moment of its round, $phase, only after that time',
        ({ phase }) => {
            const guest = openWaitingGuest();
            const ahead = confirmed.state.tick;
            const earlier: TownCheckpoint = {
                ...toPlayingAt(2, 9),
                state: { ...toPlayingAt(2, 1).state, tick: ahead - 40, phase }
            };
            guest.observeWait(10_000);
            guest.observeWait(14_499);
            guest.propose(earlier, 'carol-session');
            expect(guest.getState().pending?.checkpoint.state.phase).toBe(undefined);
            guest.observeWait(14_500);
            confirm(guest, earlier);
            expect(guest.getState().committed?.state).toMatchObject({ matchId: 'round', phase, tick: ahead - 40 });
        }
    );

    it('goes by the host\'s word that all have agreed, without the acknowledgements of the others', () => {
        const guest = openWaitingGuest();
        guest.observeWait(10_000);
        guest.observeWait(14_500);
        guest.propose(otherMatch, 'carol-session');
        expect(guest.commit(otherMatch, 'alice-session').left).toBeDefined();
        expect(guest.commit(otherMatch, 'carol-session').right).toBe(true);
        expect(guest.getState().committed).toBe(otherMatch);
    });

    it('keeps the earlier moment it went back to when the next host has it confirmed', () => {
        const guest = openWaitingGuest();
        const earlier: TownCheckpoint = { ...toPlayingAt(2, 9), state: toPlayingAt(2, 1).state };
        guest.observeWait(10_000);
        guest.observeWait(14_500);
        guest.propose(earlier, 'carol-session');
        guest.changeAuthority({ epoch: 3, sessionId: 'alice-session', members: [alice, bob] });
        guest.recover('bob-session', confirmed, true);
        expect(guest.recover('alice-session', earlier, true).left).toBeUndefined();
        expect(guest.recoveryReport(false)?.checkpoint).toBe(earlier);
    });

    it('leaves a proposal of a match nobody confirmed for the one the host goes on with', () => {
        const reloaded = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members }, 'bob-session');
        reloaded.propose(toPlayingAt(1, 5, 'abandoned'), 'alice-session');
        const proposal: TownMatchFrame = {
            protocol: TOWN_MATCH_PROTOCOL,
            build: TOWN_MATCH_BUILD,
            roomRef: { applicationId: 'grumpy-town', workspaceId: 'default', groupId: 'town' },
            epoch: 1,
            matchId: 'round',
            sequence: 9,
            action: { kind: 'proposal', digest: 'a'.repeat(64), snapshot: '{}' }
        };
        reloaded.observeWait(10_000);
        expect(resolveTownFrameMatchId(proposal, reloaded.getState())).toBe('abandoned');
        reloaded.observeWait(14_500);
        expect(resolveTownFrameMatchId(proposal, reloaded.getState())).toBeUndefined();
        expect(reloaded.propose(toPlayingAt(1, 9), 'alice-session').right).toBe(true);
    });

    it('gives another host its own 4.5 s', () => {
        const guest = openWaitingGuest();
        guest.observeWait(10_000);
        guest.observeWait(14_500);
        guest.changeAuthority({ epoch: 3, sessionId: 'alice-session', members });
        guest.observeWait(14_600);
        expect(guest.propose(toPlayingAt(3, 6, 'other'), 'alice-session').left).toBeDefined();
    });

    it('gives a host that turns to another match one new wait, however often that host still names the old one', () => {
        const guest = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members }, 'bob-session');
        confirm(guest, confirmed);
        guest.propose(toPlayingAt(1, 6), 'alice-session');
        guest.observeWait(10_000);
        for (let now = 13_000; now < 17_500; now += 500) {
            guest.observeHostMatch({ epoch: 1, matchId: now % 1_000 === 0 ? 'other' : 'round', sequence: 7 });
            guest.observeWait(now);
            expect(guest.getState().returning).toBe(false);
        }
        guest.observeWait(17_500);
        expect(guest.getState().returning).toBe(true);
    });

    it('starts over once the players agree', () => {
        const guest = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members }, 'bob-session');
        confirm(guest, confirmed);
        guest.propose(toPlayingAt(1, 6), 'alice-session');
        guest.observeWait(10_000);
        guest.observeWait(15_000);
        expect(guest.getState().returning).toBe(true);
        confirm(guest, toPlayingAt(1, 6));
        expect(guest.getState().returning).toBe(false);
    });

    it('shows the host what it confirmed, also when that host reported the same before its page was loaded again', () => {
        const guest = openWaitingGuest();
        expect(guest.readStateToShowHost(false)).toBe(confirmed);
        guest.recover('carol-session', confirmed, true);
        expect(guest.readStateToShowHost(false)).toBe(confirmed);
    });

    it('shows a state whose confirmation it missed once a player names it as confirmed', () => {
        const guest = openWaitingGuest();
        const missed = { ...toPlayingAt(2, 9), state: { ...toPlayingAt(2, 9).state, tick: confirmed.state.tick + 10 } };
        for (const member of members) {
            guest.recover(member.sessionId, confirmed, true);
        }
        guest.propose(missed, 'carol-session');
        guest.changeAuthority({ epoch: 3, sessionId: 'alice-session', members: [alice, bob] });
        expect(guest.readStateToShowHost(false)).toBe(confirmed);
        guest.recover('alice-session', missed, true);
        expect(guest.readStateToShowHost(false)).toBe(missed);
    });

    it('shows its state to a host that confirms nothing any more', () => {
        const guest = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members }, 'bob-session');
        confirm(guest, confirmed);
        expect(guest.readStateToShowHost(false)).toBeUndefined();
        expect(guest.readStateToShowHost(true)).toBe(confirmed);
    });

    it('shows a finished round to a host that numbers a new match below it', () => {
        const guest = new TownMatchCheckpoints({ epoch: 1, sessionId: 'alice-session', members }, 'bob-session');
        const finished: TownCheckpoint = { ...confirmed, state: { ...confirmed.state, phase: 'finished' } };
        confirm(guest, finished);
        guest.observeHostMatch({ epoch: 1, matchId: 'next', sequence: 6 });
        expect(guest.readStateToShowHost(false)).toBeUndefined();
        guest.observeHostMatch({ epoch: 1, matchId: 'next', sequence: 4 });
        expect(guest.readStateToShowHost(false)).toBe(finished);
    });

    it('does not count the time in which it cannot hear the host', () => {
        const guest = openWaitingGuest();
        guest.observeWait(10_000);
        guest.interruptWait();
        guest.observeWait(20_000);
        expect(guest.getState().returning).toBe(false);
        guest.observeWait(24_500);
        expect(guest.getState().returning).toBe(true);
    });
});

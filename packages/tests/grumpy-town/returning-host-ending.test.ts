import {
    describe,
    expect,
    it
} from 'vitest';

import { TownMatchCheckpoints, type TownCheckpoint } from '../../../apps/grumpy-town/src/match/agreement/match-checkpoints.ts';
import { TOWN_MATCH_CHECKPOINT_LEAD_TICKS } from '../../../apps/grumpy-town/src/match/agreement/town-match-recovery-window.ts';
import { createTownMatch, type TownMatchState } from '../../../apps/grumpy-town/src/match/town-match.ts';
import { resolveCompletedRound } from '../../../apps/grumpy-town/src/online/online-match.ts';

const alice = { id: 'alice', sessionId: 'alice-session', displayName: 'Alice' };
const bob = { id: 'bob', sessionId: 'bob-session', displayName: 'Bob' };
const firstHost = { epoch: 1, sessionId: 'alice-session', members: [alice, bob] };
const takeover = { epoch: 2, sessionId: 'bob-session', members: [alice, bob] };
const round = createTownMatch('round', firstHost.members).right!;

function toPlaying(tick: number): TownMatchState {
    return { ...round, phase: 'playing', tick, remainingTicks: 5400 - tick };
}

function toCheckpoint(epoch: number, sequence: number, state: TownMatchState): TownCheckpoint {
    return { epoch, sequence, digest: `${epoch}${sequence}`.padEnd(64, 'a'), state };
}

/** Alice confirms `last` with Bob's acknowledgement, but her connection is cut before Bob hears that it is confirmed. */
function loseLastConfirmation(state: TownMatchState): { host: TownMatchCheckpoints; last: TownCheckpoint; } {
    const host = new TownMatchCheckpoints(firstHost, 'alice-session');
    const last = toCheckpoint(1, 2, state);
    for (const checkpoint of [toCheckpoint(1, 1, toPlaying(100)), last]) {
        host.propose(checkpoint, 'alice-session');
        host.acknowledge(checkpoint, 'alice-session');
        host.acknowledge(checkpoint, 'bob-session');
        host.commit(checkpoint, 'alice-session');
    }
    host.interruptTransport();
    return { host, last };
}

describe('a host returning after its last confirmation was lost', () => {
    it('accepts the round as the player who took over ended it', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        const ended = toCheckpoint(2, 9, { ...toPlaying(100), phase: 'interrupted' });
        expect(host.propose(ended, 'bob-session').right).toBe(true);
        host.commit(ended, 'bob-session');
        host.acknowledge(ended, 'alice-session');
        host.acknowledge(ended, 'bob-session');
        expect(host.getState().committed?.state).toMatchObject({ phase: 'interrupted', tick: 100 });
        expect(host.propose(toCheckpoint(2, 10, { ...round, matchId: 'next' }), 'bob-session').right).toBe(true);
    });

    it('accepts that ending even after confirming the round as finished', () => {
        const { host } = loseLastConfirmation({ ...toPlaying(5400), phase: 'finished' });
        host.changeAuthority(takeover);
        const ended = toCheckpoint(2, 9, { ...toPlaying(5399), phase: 'interrupted' });
        expect(host.propose(ended, 'bob-session').right).toBe(true);
    });

    it('still counts as away when the host confirms once more to itself after losing its connection', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        const alone = toCheckpoint(1, 3, toPlaying(112));
        host.propose(alone, 'alice-session');
        host.acknowledge(alone, 'alice-session');
        host.acknowledge(alone, 'bob-session');
        host.commit(alone, 'alice-session');
        host.changeAuthority(takeover);
        const ended = toCheckpoint(2, 9, { ...toPlaying(100), phase: 'interrupted' });
        expect(host.propose(ended, 'bob-session').right).toBe(true);
    });

    it('lets a returning host replace an ending it accepted by a later one', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        host.propose(toCheckpoint(2, 9, { ...toPlaying(100), phase: 'interrupted' }), 'bob-session');
        const corrected = toCheckpoint(2, 10, { ...toPlaying(108), phase: 'interrupted' });
        expect(host.propose(corrected, 'bob-session').right).toBe(true);
    });

    it('refuses an older moment of a round that has not ended', () => {
        const { host, last } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        host.recover('alice-session', last, true);
        host.recover('bob-session', last, true);
        expect(host.propose(toCheckpoint(2, 9, toPlaying(100)), 'bob-session').left).toContain('rewind');
    });

    it.each(['playing', 'finished'] as const)('refuses an older ending from a player who stayed and heard the %s confirmation', (phase) => {
        const carol = { id: 'carol', sessionId: 'carol-session', displayName: 'Carol' };
        const stayed = new TownMatchCheckpoints({ ...firstHost, members: [alice, bob, carol] }, 'carol-session');
        const confirmed = toCheckpoint(1, 2, { ...createTownMatch('round', [alice, bob, carol]).right!, phase, tick: 108 });
        stayed.propose(confirmed, 'alice-session');
        for (const member of [alice, bob, carol]) {
            stayed.acknowledge(confirmed, member.sessionId);
        }
        stayed.commit(confirmed, 'alice-session');
        stayed.changeAuthority({ ...takeover, members: [bob, carol] });
        const ended: TownMatchState = { ...createTownMatch('round', [bob, carol]).right!, phase: 'interrupted', tick: 100 };
        expect(stayed.propose(toCheckpoint(2, 9, ended), 'bob-session').left).toContain('rewind');
    });

    it('refuses an older ending under the same host, also from a player who was away', () => {
        const guest = new TownMatchCheckpoints(firstHost, 'bob-session');
        const confirmed = toCheckpoint(1, 2, toPlaying(108));
        guest.propose(confirmed, 'alice-session');
        guest.acknowledge(confirmed, 'alice-session');
        guest.acknowledge(confirmed, 'bob-session');
        guest.commit(confirmed, 'alice-session');
        guest.interruptTransport();
        expect(guest.propose(toCheckpoint(1, 9, { ...toPlaying(100), phase: 'interrupted' }), 'alice-session').left).toContain('rewind');
    });

    it('refuses an older ending from anyone but the appointed host', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        const ended = { ...toPlaying(100), phase: 'interrupted' as const };
        expect(host.propose(toCheckpoint(2, 9, ended), 'bob-session').left).toContain('appointed director');
        host.changeAuthority(takeover);
        expect(host.propose(toCheckpoint(2, 9, ended), 'alice-session').left).toContain('appointed director');
        expect(host.propose(toCheckpoint(1, 9, ended), 'bob-session').left).toContain('appointed director');
    });

    it('refuses an ending further back than one lost confirmation can explain', () => {
        const { host } = loseLastConfirmation(toPlaying(101 + TOWN_MATCH_CHECKPOINT_LEAD_TICKS));
        host.changeAuthority(takeover);
        const toEnding = (tick: number) => toCheckpoint(2, 9, { ...toPlaying(tick), phase: 'interrupted' as const });
        expect(host.propose(toEnding(100), 'bob-session').left).toContain('rewind');
        expect(host.propose(toEnding(101), 'bob-session').right).toBe(true);
    });

    it('counts the countdown as round time', () => {
        const { host } = loseLastConfirmation(toPlaying(110));
        host.changeAuthority(takeover);
        const toEnding = (countdownTicks: number): TownCheckpoint => toCheckpoint(2, 9, { ...round, phase: 'interrupted', countdownTicks });
        expect(host.propose(toEnding(TOWN_MATCH_CHECKPOINT_LEAD_TICKS), 'bob-session').left).toContain('rewind');
    });

    it('refuses the ending of a different round', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        const ended = { ...toPlaying(108), matchId: 'another', phase: 'interrupted' as const };
        expect(host.propose(toCheckpoint(2, 9, ended), 'bob-session').left).toContain('fresh lobby');
    });
});

describe('the winners a page still names after its match', () => {
    const results = [{ id: 'alice', displayName: 'Alice', score: 3, rescues: 0, qualified: true }];
    const finished: TownMatchState = { ...toPlaying(5400), phase: 'finished', results };

    it('keeps them while the finished round stays, also when the match is out of reach', () => {
        const completed = resolveCompletedRound(undefined, finished);
        expect(completed?.results).toBe(results);
        expect(resolveCompletedRound(completed, undefined)).toBe(completed);
    });

    it('drops them once the round counts as interrupted, or another match starts', () => {
        const completed = resolveCompletedRound(undefined, finished);
        expect(resolveCompletedRound(completed, { ...finished, phase: 'interrupted' })).toBeUndefined();
        expect(resolveCompletedRound(completed, { ...round, matchId: 'next' })).toBeUndefined();
    });
});

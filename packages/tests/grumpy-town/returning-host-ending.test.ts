import {
    describe,
    expect,
    it
} from 'vitest';

import { TownMatchCheckpoints, type TownCheckpoint } from '../../../apps/grumpy-town/src/match/agreement/match-checkpoints.ts';
import { TOWN_MATCH_CHECKPOINT_LEAD_TICKS } from '../../../apps/grumpy-town/src/match/agreement/town-match-recovery-window.ts';
import {
    TOWN_MATCH_BUILD,
    TOWN_MATCH_PROTOCOL,
    type TownMatchFrame
} from '../../../apps/grumpy-town/src/match/match-protocol.ts';
import { resolveTownFrameMatchId } from '../../../apps/grumpy-town/src/match/realtime/resolve-town-frame-match-id.ts';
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

    it('follows the player who took over to the ending of a round it never saw', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        const ended = { ...toPlaying(5), matchId: 'another', phase: 'interrupted' as const };
        expect(host.propose(toCheckpoint(2, 9, ended), 'bob-session').right).toBe(true);
    });
});

describe('a player returning after the others opened another match', () => {
    const nextLobby: TownMatchState = { ...round, matchId: 'next' };
    const lostStart: TownMatchState = { ...round, phase: 'countdown', countdownTicks: 60 };

    function toProposalFrame({ epoch, sequence, state }: TownCheckpoint): TownMatchFrame {
        return {
            protocol: TOWN_MATCH_PROTOCOL,
            build: TOWN_MATCH_BUILD,
            roomRef: { applicationId: 'game', workspaceId: 'friends', groupId: 'square' },
            epoch,
            sequence,
            matchId: state.matchId,
            action: { kind: 'proposal', digest: 'a'.repeat(64), snapshot: '' }
        };
    }

    it.each([
        ['a new round was opened meanwhile', toPlaying(108), nextLobby],
        ['only it knew that the round had started', lostStart, round]
    ])('joins the lobby when %s', (_case, confirmed, lobby) => {
        const { host } = loseLastConfirmation(confirmed);
        host.changeAuthority(takeover);
        const opened = toCheckpoint(2, 9, lobby);
        expect([undefined, lobby.matchId]).toContain(resolveTownFrameMatchId(toProposalFrame(opened), host.getState()));
        expect(host.propose(opened, 'bob-session').right).toBe(true);
        host.commit(opened, 'bob-session');
        host.acknowledge(opened, 'alice-session');
        host.acknowledge(opened, 'bob-session');
        expect(host.getState().committed?.state).toMatchObject({ phase: 'lobby', matchId: lobby.matchId });
    });

    it('lets a guest who was away join the lobby of the player who took over', () => {
        const carol = { id: 'carol', sessionId: 'carol-session', displayName: 'Carol' };
        const members = [alice, bob, carol];
        const guest = new TownMatchCheckpoints({ ...firstHost, members }, 'carol-session');
        const confirmed = toCheckpoint(1, 2, { ...createTownMatch('round', members).right!, phase: 'playing', tick: 108 });
        guest.propose(confirmed, 'alice-session');
        for (const member of members) {
            guest.acknowledge(confirmed, member.sessionId);
        }
        guest.commit(confirmed, 'alice-session');
        guest.interruptTransport();
        guest.changeAuthority({ ...takeover, members: [bob, carol] });
        const opened = toCheckpoint(2, 9, createTownMatch('next', [bob, carol]).right!);
        expect(resolveTownFrameMatchId(toProposalFrame(opened), guest.getState())).toBeUndefined();
        expect(guest.propose(opened, 'bob-session').right).toBe(true);
    });

    it('does not drop its round for a lobby of its own when it is appointed again', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        host.changeAuthority({ epoch: 3, sessionId: 'alice-session', members: [alice, bob] });
        expect(host.propose(toCheckpoint(3, 9, nextLobby), 'alice-session').left).toContain('fresh lobby');
    });

    it.each(['countdown', 'playing'] as const)('follows the player who took over to a new round that is already in its %s', (phase) => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        host.recover('alice-session', toCheckpoint(1, 2, toPlaying(108)), true);
        host.recover('bob-session', toCheckpoint(1, 2, toPlaying(108)), true);
        const started = toCheckpoint(2, 9, { ...toPlaying(5), matchId: 'next', phase });
        expect(resolveTownFrameMatchId(toProposalFrame(started), host.getState())).toBeUndefined();
        expect(host.propose(started, 'bob-session').right).toBe(true);
    });

    it('follows a new host whose page numbers its messages from the start', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        const opened = toCheckpoint(2, 1, { ...nextLobby, phase: 'playing' });
        expect(resolveTownFrameMatchId(toProposalFrame(opened), host.getState())).toBeUndefined();
        expect(host.propose(opened, 'bob-session').right).toBe(true);
    });

    it('agrees on a state of the other match whose confirmation it missed as another player returned', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        const played = toCheckpoint(2, 9, { ...nextLobby, phase: 'playing' });
        host.propose(played, 'bob-session');
        const carol = { id: 'carol', sessionId: 'carol-session', displayName: 'Carol' };
        host.changeAuthority({ ...takeover, members: [alice, bob, carol] });

        expect(host.recover('bob-session', played, true).left).toBeUndefined();
        expect(host.recoveryReport(false)?.checkpoint).toBe(played);
    });

    it('agrees on that state too when it still kept an unconfirmed moment of its own round', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.propose(toCheckpoint(1, 3, toPlaying(112)), 'alice-session');
        host.changeAuthority(takeover);
        const played = toCheckpoint(2, 9, { ...nextLobby, phase: 'playing' });
        host.propose(played, 'bob-session');
        const carol = { id: 'carol', sessionId: 'carol-session', displayName: 'Carol' };
        host.changeAuthority({ ...takeover, members: [alice, bob, carol] });

        expect(host.recover('bob-session', played, true).left).toBeUndefined();
        expect(host.recoveryReport(false)?.checkpoint).toBe(played);
    });

    describe('under the host it already knew', () => {
        const confirmed = toCheckpoint(1, 5, toPlaying(108));

        function interruptGuest(): TownMatchCheckpoints {
            const guest = new TownMatchCheckpoints(firstHost, 'bob-session');
            guest.propose(confirmed, 'alice-session');
            guest.acknowledge(confirmed, 'alice-session');
            guest.acknowledge(confirmed, 'bob-session');
            guest.commit(confirmed, 'alice-session');
            guest.interruptTransport();
            return guest;
        }

        it.each([nextLobby, { ...nextLobby, phase: 'playing' as const }])('follows that host to a later $phase', (state) => {
            const guest = interruptGuest();
            const opened = toCheckpoint(1, 9, state);
            expect(resolveTownFrameMatchId(toProposalFrame(opened), guest.getState())).toBeUndefined();
            expect(guest.propose(opened, 'alice-session').right).toBe(true);
        });

        it('keeps the round of a player who heard nothing for a while but was never away', () => {
            const slow = new TownMatchCheckpoints(firstHost, 'bob-session');
            slow.propose(confirmed, 'alice-session');
            slow.acknowledge(confirmed, 'alice-session');
            slow.acknowledge(confirmed, 'bob-session');
            slow.commit(confirmed, 'alice-session');
            const opened = toCheckpoint(1, 900, { ...nextLobby, phase: 'playing' });
            expect(resolveTownFrameMatchId(toProposalFrame(opened), slow.getState())).toBe('round');
            expect(slow.propose(opened, 'alice-session').left).toContain('fresh lobby');
        });

        it('refuses what that host sent before the round it confirmed', () => {
            const guest = interruptGuest();
            const late = toCheckpoint(1, 4, { ...nextLobby, matchId: 'earlier' });
            expect(resolveTownFrameMatchId(toProposalFrame(late), guest.getState())).toBe('round');
            expect(guest.propose(late, 'alice-session').left).toContain('must advance');
        });

        it('keeps the round itself, whose lobby that host cannot open again', () => {
            expect(interruptGuest().propose(toCheckpoint(1, 9, { ...toPlaying(108), phase: 'lobby' }), 'alice-session').left).toContain('restart');
        });
    });

    it('refuses the late lobby of an earlier host after following a later one', () => {
        const { host } = loseLastConfirmation(toPlaying(108));
        host.changeAuthority(takeover);
        host.changeAuthority({ epoch: 3, sessionId: 'alice-session', members: [alice, bob] });
        expect(host.propose(toCheckpoint(2, 9, nextLobby), 'bob-session').left).toContain('appointed director');
        host.changeAuthority({ ...takeover, epoch: 4 });
        expect(host.propose(toCheckpoint(2, 9, nextLobby), 'bob-session').left).toContain('appointed director');
    });

    it('keeps a round start only a player who stayed heard confirmed, also when the old host went back to it', () => {
        const carol = { id: 'carol', sessionId: 'carol-session', displayName: 'Carol' };
        const members = [alice, bob, carol];
        const lobby = createTownMatch('round', members).right!;
        const stayed = new TownMatchCheckpoints({ ...firstHost, members }, 'carol-session');
        const start = toCheckpoint(1, 2, { ...lobby, phase: 'countdown', countdownTicks: 90 });
        stayed.propose(start, 'alice-session');
        for (const member of members) {
            stayed.acknowledge(start, member.sessionId);
        }
        stayed.commit(start, 'alice-session');
        stayed.propose(toCheckpoint(1, 3, { ...lobby, phase: 'countdown', countdownTicks: 80 }), 'alice-session');
        stayed.recover('alice-session', start, true);
        stayed.changeAuthority({ ...takeover, members: [bob, carol] });
        const reopened = toCheckpoint(2, 9, createTownMatch('round', [bob, carol]).right!);
        expect(stayed.propose(reopened, 'bob-session').left).toContain('restart');
    });

    it('refuses a lobby from a player who stayed and still plays the round', () => {
        const carol = { id: 'carol', sessionId: 'carol-session', displayName: 'Carol' };
        const members = [alice, bob, carol];
        const stayed = new TownMatchCheckpoints({ ...firstHost, members }, 'carol-session');
        const confirmed = toCheckpoint(1, 2, { ...createTownMatch('round', members).right!, phase: 'playing', tick: 108 });
        stayed.propose(confirmed, 'alice-session');
        for (const member of members) {
            stayed.acknowledge(confirmed, member.sessionId);
        }
        stayed.commit(confirmed, 'alice-session');
        stayed.changeAuthority({ ...takeover, members: [bob, carol] });
        const opened = toCheckpoint(2, 9, createTownMatch('next', [bob, carol]).right!);
        expect(resolveTownFrameMatchId(toProposalFrame(opened), stayed.getState())).toBe('round');
        expect(stayed.propose(opened, 'bob-session').left).toContain('fresh lobby');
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

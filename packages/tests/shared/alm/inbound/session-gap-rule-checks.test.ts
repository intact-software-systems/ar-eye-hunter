import { describe, expect, it } from 'vitest';

import { AL_SESSION_TELLING_LEASE_MS } from '@shared/alm/inbound/session-conversation/compute-al-session-telling.ts';

import { createCaseState, createConversation, toOutcomeFaults, type CaseState } from './session-gap-rule-checks.ts';

const TRACK = 'track-a';
const SEQ = 4;
const LEASE = AL_SESSION_TELLING_LEASE_MS;

interface Telling {
    readonly teller: string;
    readonly atMs: number;
}

interface AcceptedWrite extends Telling {
    readonly completedThrough: number;
}

/** Whether the gap rule calls a skip told twice when these tabs told it, and these of their track writes were accepted. */
function isToldTwice(tellings: readonly Telling[], acceptedWrites: readonly AcceptedWrite[] = []): boolean {
    const state: CaseState = createCaseState(0);
    const conversation = createConversation('ordering-a', TRACK);
    conversation.told.push(...tellings.map(({ teller, atMs }) => ({ seq: SEQ, reason: 'gave-up' as const, life: 0, teller, atMs })));
    state.conversations.push(conversation);
    for (const { teller, atMs, completedThrough } of acceptedWrites) {
        state.progressCommits.set(teller, [...(state.progressCommits.get(teller) ?? []), { trackKey: TRACK, completedThrough, atMs }]);
    }
    return toOutcomeFaults(state, new Set()).includes('told-twice');
}

describe('the gap rule\'s excuse for a skip told again past a lapsed telling claim', () => {
    it('excuses another tab telling it once the first tab had no write on the track accepted for the claim\'s length', () => {
        expect(isToldTwice([{ teller: 'rtc-2', atMs: 0 }, { teller: 'ws-0-4', atMs: LEASE + 1 }])).toBe(false);
    });

    it('never excuses the same tab telling it twice', () => {
        expect(isToldTwice([{ teller: 'rtc-2', atMs: 0 }, { teller: 'rtc-2', atMs: LEASE * 3 }])).toBe(true);
    });

    it('never excuses a second telling while the first tab\'s writes on the track were accepted within the claim\'s length', () => {
        const renewals = [LEASE / 2, LEASE, LEASE * 1.5].map((atMs) => ({ teller: 'rtc-2', atMs, completedThrough: SEQ - 1 }));
        expect(isToldTwice([{ teller: 'rtc-2', atMs: 0 }, { teller: 'ws-0-4', atMs: LEASE * 2 }], renewals)).toBe(true);
    });

    it('never excuses a second telling before the claim lapsed', () => {
        expect(isToldTwice([{ teller: 'rtc-2', atMs: 0 }, { teller: 'ws-0-4', atMs: LEASE - 1 }])).toBe(true);
    });

    it('never excuses a second telling after the first tab\'s removal of the notice was accepted', () => {
        const removal = { teller: 'rtc-2', atMs: 1, completedThrough: SEQ };
        expect(isToldTwice([{ teller: 'rtc-2', atMs: 0 }, { teller: 'ws-0-4', atMs: LEASE * 2 }], [removal])).toBe(true);
    });

    it('lets each of N tabs tell a skip at most once, so N tabs tell it at most N times', () => {
        const threeTabs = [{ teller: 'rtc-2', atMs: 0 }, { teller: 'ws-0-4', atMs: LEASE + 1 }, { teller: 'ws-1-0', atMs: LEASE * 2 + 2 }];
        expect(isToldTwice(threeTabs)).toBe(false);
        expect(isToldTwice([...threeTabs, { teller: 'ws-0-4', atMs: LEASE * 4 }])).toBe(true);
    });
});

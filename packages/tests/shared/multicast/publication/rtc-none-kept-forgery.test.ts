import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { ALNoneKeptReporter } from '@shared/alm/inbound/none-kept/al-none-kept-reporter.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY } from '../../signature/publication-crypto-fixtures.ts';
import { createFrozenGrantedMulticast, createPublicationRoomSnapshot, signPublication } from '../rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture } from '../rtc-relay-overlay-fixture.ts';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const LIFETIME_MS = 250;

describe('the none-kept reports of a page whose RTC copies come after their deadline', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'], now: START_MS });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('go to the origin that signed them', async () => {
        const run = await receiveOverRtc(await signEach(toLateValues('a')));

        expect(run).toEqual({ told: ['a'], reasons: Array(9).fill('expired'), signatureChecks: 9 });
    });

    it.each<[string, string, (value: ALMessage) => Promise<ALMessage>]>([
        ['a player that never signed them', 'a', async (value) => value],
        ['a player whose signature was put on other content', 'a', async (value) => ({
            ...await sign(value),
            payload: { ...value.payload, resource: '{"text":"forged"}' }
        })],
        ['an invented player', 'nobody', sign]
    ])('never go to %s', async (_, senderId, toCopy) => {
        const late = toLateValues(senderId);
        const { told, reasons } = await receiveOverRtc(
            await Promise.all(late.map(async (arrival) => ({ ...arrival, value: await toCopy(arrival.value) })))
        );

        expect(told).toEqual([]);
        expect(reasons).toEqual(Array(9).fill('expired'));
    });

    it('are none for second copies of kept values, which cost no signature check', async () => {
        // The second copies go on for more than 3 s after the last kept value, so they would be told of if they counted.
        const values = await signEach(Array.from({ length: 10 }, (_, index) => ({ value: toValue('a', index * 400), atMs: index * 400 + 20 })));
        const onTime = await receiveOverRtc(values);
        const run = await receiveOverRtc(
            [...values, ...values.map(({ value, atMs }) => ({ value, atMs: atMs + 3_500 }))].sort((left, right) => left.atMs - right.atMs)
        );

        expect(run.reasons.filter((reason) => reason === 'admitted')).toHaveLength(10);
        expect(run.reasons.filter((reason) => reason === 'expired')).toHaveLength(10);
        expect(run.told).toEqual([]);
        expect(run.signatureChecks).toBe(onTime.signatureChecks);
    });

    it('are none for values that come late after a newer one was kept', async () => {
        const newest = { value: toValue('a', 0), atMs: 20 };
        const older = Array.from({ length: 40 }, (_, index) => ({ value: toValue('a', index * 100 - 5_000), atMs: index * 100 + 100 }));
        const run = await receiveOverRtc(await signEach([newest, ...older]));

        expect(run.reasons).toEqual(['admitted', ...Array(40).fill('expired')]);
        expect(run.told).toEqual([]);
    });

    it('are none for values the page only relays, which cost no signature check', async () => {
        const run = await receiveOverRtc(await signEach(toLateValues('a', ['b'])));

        expect(run).toEqual({ told: [], reasons: Array(9).fill('expired'), signatureChecks: 0 });
    });
});

interface Arrival {
    readonly value: ALMessage;
    readonly atMs: number;
}

/** 4 s of values that come 100 ms after their deadline. */
function toLateValues(senderId: string, recipientPeerIds?: readonly string[]): readonly Arrival[] {
    return Array.from({ length: 9 }, (_, index) => ({
        value: toValue(senderId, index * 500 - LIFETIME_MS - 100, recipientPeerIds),
        atMs: index * 500
    }));
}

/** One of `senderId`'s live values, each of which replaces the one before it. */
function toValue(senderId: string, sentAtMs: number, recipientPeerIds: readonly string[] = ['self']): ALMessage {
    const value = createFrozenGrantedMulticast({ senderId, resourceId: `value-${sentAtMs}`, recipientPeerIds, snapshotVersion: 1 });
    return {
        ...value,
        id: { ...value.id, ts: START_MS + sentAtMs },
        audit: undefined,
        constraints: { expiresAtMs: START_MS + sentAtMs + LIFETIME_MS },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: senderId } } }
    };
}

function sign(value: ALMessage): Promise<ALMessage> {
    return signPublication(ROOM_PUBLICATION_CRYPTO, value);
}

function signEach(arrivals: readonly Arrival[]): Promise<readonly Arrival[]> {
    return Promise.all(arrivals.map(async ({ value, atMs }) => ({ value: await sign(value), atMs })));
}

interface RtcRun {
    readonly told: readonly string[];
    readonly reasons: readonly string[];
    readonly signatureChecks: number;
}

/** What `self` makes of the arrivals, each handed to it over the RTC channel of `a`. */
async function receiveOverRtc(arrivals: readonly Arrival[]): Promise<RtcRun> {
    const told: string[] = [];
    const verify = vi.spyOn(ROOM_PUBLICATION_CRYPTO.subtle, 'verify').mockClear();
    vi.setSystemTime(START_MS);
    const reporter = new ALNoneKeptReporter({
        selfPeerId: 'self',
        timers: createDefaultTimers(),
        newControlId: () => crypto.randomUUID(),
        random: () => 0,
        send: (report) => told.push(report.targets?.mode === 'unicast' ? report.targets.toPeerId : '') > 0
    });
    const page = createRtcRelayOverlayFixture({
        selfPeerId: 'self',
        snapshot: createPublicationRoomSnapshot({
            sessionIds: ['a', 'b', 'self'],
            snapshotVersion: 1,
            keys: { a: ROOM_PUBLICATION_KEY },
            grants: {}
        }),
        neighbourPeerIds: ['a'],
        onDataAdmission: (message, admission) => reporter.recordAdmission(message, admission)
    });
    const readReasons = () => page.diagnostics.flatMap((event) => event.kind === 'admission-outcome' ? [event.reason] : []);
    for (const [index, { value, atMs }] of arrivals.entries()) {
        vi.setSystemTime(START_MS + atMs);
        await page.receive(value, 'a');
        await vi.waitFor(() => expect(readReasons()).toHaveLength(index + 1));
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    reporter.dispose();
    return { told, reasons: readReasons(), signatureChecks: verify.mock.calls.length };
}

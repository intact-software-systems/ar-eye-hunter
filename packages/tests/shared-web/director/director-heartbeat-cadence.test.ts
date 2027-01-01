import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { createDefaultTestSession } from '../api-middleware-test-double.ts';
import { createDirectorGroupSnapshot } from '../director-group-snapshot-fixture.ts';
import { settleTurns } from '../messages/edge-order/edge-order-page-fixture.ts';
import { createDirectorRelayPage, type DirectorRelayPage } from './director-relay-page-fixture.ts';

const TOPIC_ID = 'app.game.director';
const HEARTBEAT_TYPE_ID = 'game.heartbeat';
const DIRECTOR_SESSION_ID = 'director-session';
/** The delay between the director's send and the other page's receipt. */
const DELIVERY_DELAY_MS = 300;

/** The appointment the server writes for a room, with the silence it allows. */
function appointDirector(heartbeatTtlMs: number, epoch = 1): GroupSnapshot {
    return createDirectorGroupSnapshot({
        sessionId: DIRECTOR_SESSION_ID,
        principalId: createDefaultTestSession().clientId,
        epoch,
        appointedAtEpochMs: Date.now(),
        heartbeatTtlMs
    });
}

/** A page whose game asks for a heartbeat every five seconds, half of the ten seconds it expects to be allowed. */
function openRelay(sessionId: string, snapshots: readonly GroupSnapshot[]): DirectorRelayPage {
    const page = createDirectorRelayPage(sessionId, snapshots);
    const relay = page.runtime.create({
        roomRef: snapshots[0].group,
        topicId: TOPIC_ID,
        intentTypeId: 'game.intent',
        outputTypeId: 'game.output',
        heartbeatTypeId: HEARTBEAT_TYPE_ID,
        heartbeatIntervalMs: 5_000,
        readSnapshot: () => 'board',
        snapshotIntervalMs: false
    });
    stops.push(relay.stop);
    return page;
}

function readHeartbeats({ page }: DirectorRelayPage) {
    return [
        ...page.sent.rtc.map((message) => ({ carrier: 'rtc', message }) as const),
        ...page.sent.ws.map((message) => ({ carrier: 'ws', message }) as const)
    ].filter(({ message }) => message.payload.typeId === HEARTBEAT_TYPE_ID);
}

let stops: (() => void)[];

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    stops = [];
});

afterEach(() => {
    stops.forEach((stop) => stop());
    vi.useRealTimers();
});

it('keeps the director fresh on both pages when the appointment allows less silence than the game expected', async () => {
    const snapshots = [appointDirector(5_000)];
    const director = openRelay(DIRECTOR_SESSION_ID, snapshots);
    const client = openRelay('client-session', snapshots);
    const staleAt: string[] = [];
    let delivered = 0;
    for (let elapsedMs = 100; elapsedMs <= 20_000; elapsedMs += 100) {
        await vi.advanceTimersByTimeAsync(100);
        await settleTurns();
        for (const { carrier, message } of readHeartbeats(director).slice(delivered)) {
            delivered++;
            setTimeout(() => void client.page.deliver(carrier, message), DELIVERY_DELAY_MS);
        }
        for (const [name, page] of Object.entries({ director, client })) {
            if (!page.status.read(snapshots[0].group).isFresh) {
                staleAt.push(`${name} at ${elapsedMs}`);
            }
        }
    }
    expect(staleAt).toEqual([]);
});

it('sends at the configured interval when the appointment allows twice as much silence', async () => {
    const director = openRelay(DIRECTOR_SESSION_ID, [appointDirector(10_000)]);
    await vi.advanceTimersByTimeAsync(20_000);
    await settleTurns();
    expect(readHeartbeats(director)).toHaveLength(4);
});

it('follows an appointment that arrives, or changes its allowance, after the relay started', async () => {
    const snapshots = [createDirectorGroupSnapshot()];
    const director = openRelay(DIRECTOR_SESSION_ID, snapshots);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(readHeartbeats(director)).toHaveLength(0);

    snapshots[0] = appointDirector(10_000);
    director.status.emit();
    await vi.advanceTimersByTimeAsync(5_000);
    await settleTurns();
    expect(readHeartbeats(director)).toHaveLength(1);

    snapshots[0] = appointDirector(2_000, 2);
    director.status.emit();
    await vi.advanceTimersByTimeAsync(2_000);
    await settleTurns();
    expect(readHeartbeats(director)).toHaveLength(3);
});

it('schedules no heartbeat when a new appointment finds the auth session ended', () => {
    const snapshots = [createDirectorGroupSnapshot()];
    const director = openRelay(DIRECTOR_SESSION_ID, snapshots);
    director.endSession();
    snapshots[0] = appointDirector(2_000);
    director.status.emit();
    expect(vi.getTimerCount()).toBe(0);
});

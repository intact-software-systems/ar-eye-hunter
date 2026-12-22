import { expect } from 'vitest';

import type { LossyLink } from './ws-queue-box-server-lossy-link-fixture.ts';

const NEVER_ARRIVES = Number.POSITIVE_INFINITY;
/** Past the gap timer's end (7 to 10.5 s) with room for the stores and the last copy's own delivery. */
const GAP_END_WAIT_MS = 14_000;
/** The browser refuses a track more than 2 sends a second, so a real origin sends no faster than this. */
const SEND_INTERVAL_MS = 520;

/** What the wire loses in one case: how many of each message's frames, `NEVER_ARRIVES` for every one. */
export type HopOrderLosses = Readonly<Record<string, number>>;

export const HELD_TRACK_LOSSES: HopOrderLosses = { 'chat-3': NEVER_ARRIVES };
export const TWO_GAPS_IN_ONE_RANGE_LOSSES: HopOrderLosses = {
    'chat-3': NEVER_ARRIVES,
    'chat-4': NEVER_ARRIVES,
    'chat-5': NEVER_ARRIVES,
    'chat-6': NEVER_ARRIVES
};
export const PASSED_SEND_LOSSES: HopOrderLosses = { 'chat-2': NEVER_ARRIVES };

/**
 * chat-3 never arrives behind the delivered chat-1 and chat-2, and the origin sends on without receipts, each copy
 * naming the one below it. The copies behind chat-3 are delivered in order while the origin still sends.
 */
export async function expectHeldTrackToMoveWhileOriginSends(link: LossyLink): Promise<void> {
    await link.send(1);
    await link.send(2);
    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toEqual(['chat-1', 'chat-2']);
    let sent = 2;
    for (const until = Date.now() + GAP_END_WAIT_MS; Date.now() < until;) {
        sent += 1;
        await link.send(sent);
        await link.run(SEND_INTERVAL_MS);
    }
    const received = await link.receivedByPeer();

    expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-4': 3 });
    expect(received.slice(0, 4)).toEqual(['chat-1', 'chat-2', 'chat-4', 'chat-5']);
    await expectDeliveredInOrder(link);
}

/** As above, but the origin stops after chat-5: no later copy arrives to release the two behind chat-3. */
export async function expectHeldTailToMoveAfterOriginStops(link: LossyLink): Promise<void> {
    await link.send(1);
    await link.send(2);
    await link.send(3);
    await link.run(1_000);
    await link.send(4);
    await link.send(5);
    await link.run(GAP_END_WAIT_MS);

    expect(await link.receivedByPeer()).toEqual(['chat-1', 'chat-2', 'chat-4', 'chat-5']);
}

/**
 * chat-7 reveals chat-3 to chat-6 missing as one range, and then only chat-5 arrives: two gaps are left in the range,
 * one below each held copy. Both are given up.
 */
export async function expectTrackToMovePastBothGapsOfOneRange(link: LossyLink): Promise<void> {
    await link.send(1);
    await link.send(2);
    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toEqual(['chat-1', 'chat-2']);
    for (const seq of [3, 4, 5, 6, 7]) {
        await link.send(seq);
    }
    await link.deliverLost('chat-5');
    await link.run(GAP_END_WAIT_MS);

    expect(await link.receivedByPeer()).toEqual(['chat-1', 'chat-2', 'chat-5', 'chat-7']);
}

/**
 * chat-2, with the default 30 s lifetime, is lost with every repair. chat-3 to chat-35 are one supersedence key's
 * values, sent at the rate the browser allows a track, so at chat-35's send the 32 sends just below it are all replaced
 * and it names none. chat-2 reaches the server after chat-35, still within its lifetime.
 */
export async function expectLateAwaitedSendBelowReplacedOnesToArrive(link: LossyLink): Promise<void> {
    await link.send(1);
    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toEqual(['chat-1']);
    await link.send(2);
    await sendValuesOfOneKey(link);
    await link.run(1_000);
    expect(Date.now()).toBeLessThan(link.expiresAtMs('chat-2'));
    await link.deliverLost('chat-2');

    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toContain('chat-2');
    await expectDeliveredInOrder(link);
}

/**
 * No frame is lost: after chat-1 the origin's socket closes, chat-2 to chat-35 are admitted as above while it is closed,
 * and it opens within chat-2's lifetime. The carrier then writes the two sends still live. Each is retried on its own
 * timer, so either may be written first; here chat-35 is.
 */
export async function expectAwaitedSendOfOutageToArrive(link: LossyLink): Promise<void> {
    await link.send(1);
    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toEqual(['chat-1']);
    link.closeSocket();
    await link.send(2);
    await sendValuesOfOneKey(link);
    link.openSocketWritingFirst('chat-35');
    await link.run(3_000);

    expect(await link.receivedByPeer()).toEqual(['chat-1', 'chat-2', 'chat-35']);
}

async function sendValuesOfOneKey(link: LossyLink): Promise<void> {
    for (let seq = 3; seq <= 35; seq += 1) {
        await link.send(seq, { supersedenceKey: 'position' });
        await link.run(SEND_INTERVAL_MS);
    }
}

async function expectDeliveredInOrder(link: LossyLink): Promise<void> {
    const received = await link.receivedByPeer();
    expect(received).toEqual(received.toSorted((left, right) => toSeq(left) - toSeq(right)));
}

function toSeq(msgId: string): number {
    return Number(msgId.slice('chat-'.length));
}

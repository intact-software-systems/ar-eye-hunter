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
export const PASSED_SEND_LOSSES: HopOrderLosses = { 'chat-2': NEVER_ARRIVES };

/**
 * The stated limit of D1173. chat-3 never arrives behind the delivered chat-1 and chat-2, and the origin sends on
 * without receipts, each copy naming the one below it: past the gap timer's end the server still holds every one.
 */
export async function expectHeldTrackToWaitWhileOriginSends(link: LossyLink): Promise<void> {
    await link.send(1);
    await link.send(2);
    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toEqual(['chat-1', 'chat-2']);
    let sent = 2;
    for (const until = Date.now() + GAP_END_WAIT_MS; Date.now() < until;) {
        sent += 1;
        await link.send(sent);
        await link.run(SEND_INTERVAL_MS);
    }

    expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-4': 3 });
    expect(await link.receivedByPeer()).toEqual(['chat-1', 'chat-2']);
}

/**
 * chat-2, with the default 30 s lifetime, is lost with every repair. chat-3 to chat-35 are one supersedence key's
 * values, sent at the rate the browser allows a track, so at chat-35's send the 32 sends just below it are all replaced; it still
 * names chat-2. chat-2 reaches the server after chat-35, still within its lifetime.
 */
export async function expectLateAwaitedSendBelowReplacedOnesToArrive(link: LossyLink): Promise<void> {
    await link.send(1);
    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toEqual(['chat-1']);
    await link.send(2);
    await sendValuesOfOneKey(link);
    await link.run(1_000);
    expect(Date.now()).toBeLessThan(link.expiresAtMs('chat-2'));
    await link.deliverLost('chat-2');

    await expect.poll(link.receivedByPeer, { timeout: 4_000, interval: 50 }).toContain('chat-35');
    expect(await link.receivedByPeer()).toContain('chat-2');
    expect(link.carrierPriorSeqs()).toMatchObject({ 'chat-35': 2 });
    await expectDeliveredInOrder(link);
}

/**
 * No frame is lost, and the origin stays in the room: after chat-1 its socket closes, chat-2 to chat-35 are admitted as
 * above while it is closed, and it opens within chat-2's lifetime. The carrier then writes the two sends still live.
 * Each is retried on its own timer, so either may be written first; here chat-35 is. A server that took the origin out
 * of the room at the close refuses what it writes before it is back (`membership-fenced`); that is not shown here.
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

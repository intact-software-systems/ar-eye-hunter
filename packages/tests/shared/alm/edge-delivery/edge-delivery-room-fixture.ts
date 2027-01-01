import { newALMulticastMessage, type ALAckMode, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { decodeEdgeConfirmationBundle, isEdgeConfirmationBundle } from '@shared/alm/edge-delivery/edge-confirmation-bundle.ts';
import { EDGE_DELIVERY_DEFAULT_POLICY, type EdgeDeliveryPolicy } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import type { ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';

import { advanceSettlingWebCrypto } from '../../advance-until.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from '../../multicast/rtc-relay-overlay-fixture.ts';

type NextHops = Readonly<Record<string, readonly string[]>>;

export interface EdgeRoomInput {
    readonly layout: NextHops;
    readonly policy?: EdgeDeliveryPolicy;
    /** The sessions whose own receipted sends go the edge way; absent, all. Each of the others knows the frames too. */
    readonly sendingSessionIds?: readonly string[];
    /** The sessions of an older build, which know nothing of the edge frames. */
    readonly olderSessionIds?: readonly string[];
    /** How long another task of each page's engine takes to answer whether it has work; absent, no time. */
    readonly otherTaskAnswerMs?: number;
    /** Told what each page's own sends were told; absent, nobody is. */
    readonly onSettlement?: (sessionId: string, settlement: ALDeliverySettlement) => void;
    /** What each page counts its messages in memory in; a page without one counts nothing. */
    readonly volatileBudgets?: ReadonlyMap<string, ALVolatileSessionBudget>;
}

/** One frame on one link. */
export interface EdgeRoomFrame {
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly message: ALMessage;
}

/**
 * Real RTC pages of one room, each with its own ingress, carrier and ledgers, joined by the links of a layout. `loses`
 * says which frames a link loses; whatever is left arrives at once.
 */
export class EdgeRoom {
    readonly pages: ReadonlyMap<string, RtcRelayOverlayFixture>;
    /** Every message that crossed a link, one for each message in a joined frame. */
    readonly carried: EdgeRoomFrame[] = [];
    /** How many frames that were. */
    linkFrameCount = 0;
    loses: (frame: EdgeRoomFrame) => boolean = () => false;
    private readonly layout: NextHops;
    private readonly readCounts = new Map<string, number>();
    private readonly endedSessionIds = new Set<string>();

    constructor({ layout, policy, sendingSessionIds, olderSessionIds = [], otherTaskAnswerMs = 0, onSettlement, volatileBudgets }: EdgeRoomInput) {
        this.layout = layout;
        const snapshot = createOriginSnapshot(Object.keys(layout), 4);
        this.pages = new Map(
            Object.entries(layout).map(([sessionId, neighbourPeerIds]) => [
                sessionId,
                createRtcRelayOverlayFixture({
                    selfPeerId: sessionId,
                    snapshot,
                    neighbourPeerIds,
                    onSettlement: (settlement) => onSettlement?.(sessionId, settlement),
                    initialOverlay: createOriginOverlay(neighbourPeerIds, layout),
                    volatileBudget: volatileBudgets?.get(sessionId),
                    edgeDelivery: olderSessionIds.includes(sessionId) ? undefined : {
                        sends: sendingSessionIds?.includes(sessionId) ?? true,
                        policy: policy ?? EDGE_DELIVERY_DEFAULT_POLICY,
                        otherTaskAnswerMs
                    }
                })
            ])
        );
    }

    page(sessionId: string): RtcRelayOverlayFixture {
        return this.pages.get(sessionId)!;
    }

    /** The page's connection ends: it gets nothing any more, and its links carry what it sent before they closed. */
    async end(sessionId: string): Promise<void> {
        this.endedSessionIds.add(sessionId);
        void this.page(sessionId).endConnection();
        await this.exchange();
    }

    /** Carries what one page sent another and lets that one take it, while no time passes for it. */
    async carry(fromPeerId: string, toPeerId: string): Promise<void> {
        await this.carryFresh(fromPeerId, toPeerId);
        await advanceSettlingWebCrypto(0);
    }

    /** Whether the page's own send knows that `recipientId` has it. */
    isConfirmedBy(sessionId: string, message: ALMessage, recipientId: string): boolean {
        return this.readReceipts(sessionId, message).some((receipt) =>
            receipt.kind === 'acknowledgement' && receipt.confirmedRecipientPeerIds.includes(recipientId)
        );
    }

    /** Carries every new frame until no link has one. */
    async exchange(): Promise<void> {
        for (let moved = true; moved;) {
            moved = false;
            for (const [fromPeerId, neighbourPeerIds] of Object.entries(this.layout)) {
                for (const toPeerId of neighbourPeerIds) {
                    moved = await this.carryFresh(fromPeerId, toPeerId) || moved;
                }
            }
        }
    }

    /** Lets `totalMs` pass in steps of `stepMs`, carrying what is sent after each. Carrying passes some of that time. */
    async run(totalMs: number, stepMs = 25): Promise<void> {
        const endsAtMs = Date.now() + totalMs;
        await this.exchange();
        while (Date.now() < endsAtMs) {
            await advanceSettlingWebCrypto(stepMs);
            await this.exchange();
        }
    }

    /** The ids of the messages the page's application got, in order. */
    deliveredIds(sessionId: string): readonly string[] {
        return this.page(sessionId).delivered.map(({ id }) => id.msgId);
    }

    /** What the page's own send was told, without the attempts of its copies. */
    readReceipts(sessionId: string, message: ALMessage): readonly ALDeliverySettlement[] {
        return this.page(sessionId).outboundSettlements.filter(({ msgId, kind }) =>
            msgId === message.id.msgId && (kind === 'acknowledgement' || kind === 'receipt-exhausted')
        );
    }

    countCopiesTo(peerId: string): number {
        return this.carried.filter(({ toPeerId, message }) => toPeerId === peerId && isALEdgeCopy(message)).length;
    }

    private async carryFresh(fromPeerId: string, toPeerId: string): Promise<boolean> {
        const key = `${fromPeerId}>${toPeerId}`;
        // What the page is about to send may still wait for its signature, which takes real time.
        await advanceSettlingWebCrypto(0);
        const sent = await this.page(fromPeerId).readSentFrames(toPeerId);
        const fresh = sent.slice(this.readCounts.get(key) ?? 0);
        this.readCounts.set(key, sent.length);
        for (const text of fresh) {
            const value = JSON.parse(text);
            const messages = isEdgeConfirmationBundle(value) ? decodeEdgeConfirmationBundle(value).right! : [value as ALMessage];
            const frames = messages.map((message) => ({ fromPeerId, toPeerId, message }));
            this.carried.push(...frames);
            this.linkFrameCount += 1;
            if (!this.endedSessionIds.has(toPeerId) && !frames.some((frame) => this.loses(frame))) {
                await this.page(toPeerId).receiveFrame(text, fromPeerId);
            }
        }
        return fresh.length > 0;
    }
}

/** A whole-room send that asks for a receipt from everybody, as a `notification` channel makes it. */
export function createRoomSend(senderId: string, text: string, ack: ALAckMode = 'all-logical-recipients'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: { topicId: 'room.chat', contextId: ORIGIN_ROOM.groupId },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.v1',
        resource: { text },
        options: { ack, reliability: 'at-least-once', ttlMs: 30_000 }
    });
}

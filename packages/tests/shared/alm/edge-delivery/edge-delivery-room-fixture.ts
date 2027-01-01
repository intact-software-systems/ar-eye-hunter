import { newALMulticastMessage, type ALAckMode, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALEdgeCopy } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { createCheckpointALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { AL_CHECKPOINT_DEFAULT_SETTINGS } from '@shared/alm/checkpoint/al-checkpoint-default-settings.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { decodeEdgeConfirmationBundle, isEdgeConfirmationBundle } from '@shared/alm/edge-delivery/edge-confirmation-bundle.ts';
import { EDGE_DELIVERY_DEFAULT_POLICY, type EdgeDeliveryPolicy } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK, type ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { advanceSettlingWebCrypto } from '../../advance-until.ts';
import { createRtcGrantedTopicsFixture } from '../../multicast/rtc-granted-topic-reader-fixtures.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import { PUBLICATION_TOPIC_ID } from '../../multicast/rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from '../../multicast/rtc-relay-overlay-fixture.ts';
import { createRtcTopicSubscriptionsFixture } from '../../multicast/rtc-topic-subscription-reader-fixtures.ts';

type NextHops = Readonly<Record<string, readonly string[]>>;

export interface EdgeRoomInput {
    readonly layout: NextHops;
    /** The room as every page sees it; absent, one of the layout's sessions, without a leader. */
    readonly snapshot?: GroupSnapshot;
    /** The sessions whose tab subscribed to `PUBLICATION_TOPIC_ID`, which every page then reads as granted; absent, no topic is granted. */
    readonly subscribedSessionIds?: readonly string[];
    /** The sessions that connected before `PUBLICATION_TOPIC_ID` was granted and still read it as open; absent, none. */
    readonly connectedBeforeGrantSessionIds?: readonly string[];
    readonly policy?: EdgeDeliveryPolicy;
    /** The sessions whose own receipted sends go the edge way; absent, all. Each of the others knows the frames too. */
    readonly sendingSessionIds?: readonly string[];
    /** The sessions of an older build, which know nothing of the edge frames. */
    readonly olderSessionIds?: readonly string[];
    /** How long another task of each page's engine takes to answer whether it has work; absent, no time. */
    readonly otherTaskAnswerMs?: number;
    /** Told what each page's own sends were told; absent, nobody is. */
    readonly onSettlement?: (sessionId: string, settlement: ALDeliverySettlement) => void;
    /** The database in which the pages save their `local-checkpoint` sends; absent, they save none. */
    readonly savedSendsDbName?: string;
    /** What each page counts its messages in memory in; a page without one counts nothing. */
    readonly volatileBudgets?: ReadonlyMap<string, ALVolatileSessionBudget>;
}

export interface EdgeRoomReload {
    /** Whether the new page sends the edge way; absent, as the room's other pages do. */
    readonly sends?: boolean;
    /** Whether the page that goes still saves what it changed last, as one that closes in order does; absent, it does. */
    readonly savesLast?: boolean;
    /** How long the page is away. */
    readonly awayMs?: number;
    /** The neighbours whose channel is still opening when the page is back; absent, none. */
    readonly openingPeerIds?: readonly string[];
    readonly ownership?: ALDurableWorkOwnership;
    /** Told the saved sends that have a fallback carrier. */
    readonly watch?: (resumed: readonly ALMessage[]) => void;
}

interface UnderwayFrame {
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly text: string;
    readonly arrivesAtMs: number;
}

/** One frame on one link. */
export interface EdgeRoomFrame {
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly message: ALMessage;
}

/**
 * Real RTC pages of one room, each with its own ingress, carrier and ledgers, joined by the links of a layout. `loses`
 * says which frames a link loses; whatever is left arrives after `linkDelayMs`.
 */
export class EdgeRoom {
    readonly pages = new Map<string, RtcRelayOverlayFixture>();
    /** Every message that crossed a link, one for each message in a joined frame. */
    readonly carried: EdgeRoomFrame[] = [];
    /** How many frames that were. */
    linkFrameCount = 0;
    loses: (frame: EdgeRoomFrame) => boolean = () => false;
    /** How long each link takes for a frame from now on. */
    linkDelayMs = 0;
    private readonly input: EdgeRoomInput;
    private readonly layout: NextHops;
    /** Each goes with the page that it stands for, and takes nothing any more once that page is gone. */
    private readonly lives = new Map<string, { isOver: boolean; }>();
    private readonly readCounts = new Map<string, number>();
    private readonly endedSessionIds = new Set<string>();
    private underway: UnderwayFrame[] = [];

    constructor(input: EdgeRoomInput) {
        this.input = input;
        this.layout = input.layout;
        for (const sessionId of Object.keys(input.layout)) {
            const page = this.createPage(sessionId, {});
            this.pages.set(sessionId, page);
            void page.resumeStoredWork();
        }
    }

    private createPage(sessionId: string, { sends, openingPeerIds, ownership }: EdgeRoomReload): RtcRelayOverlayFixture {
        const {
            layout,
            snapshot,
            subscribedSessionIds,
            connectedBeforeGrantSessionIds = [],
            policy,
            sendingSessionIds,
            olderSessionIds = [],
            otherTaskAnswerMs = 0,
            onSettlement,
            volatileBudgets
        } = this.input;
        const neighbourPeerIds = layout[sessionId]!;
        const life = { isOver: false };
        this.lives.set(sessionId, life);
        return createRtcRelayOverlayFixture({
            selfPeerId: sessionId,
            snapshot: snapshot ?? createOriginSnapshot(Object.keys(layout), 4),
            neighbourPeerIds,
            grantedTopics: subscribedSessionIds &&
                createRtcGrantedTopicsFixture(connectedBeforeGrantSessionIds.includes(sessionId) ? [] : [PUBLICATION_TOPIC_ID]),
            topicSubscriptions: createRtcTopicSubscriptionsFixture(subscribedSessionIds?.includes(sessionId) ? [PUBLICATION_TOPIC_ID] : []),
            openingPeerIds,
            onSettlement: (settlement) => {
                if (!life.isOver) {
                    onSettlement?.(sessionId, settlement);
                }
            },
            initialOverlay: createOriginOverlay(neighbourPeerIds, layout),
            volatileBudget: volatileBudgets?.get(sessionId),
            checkpointStores: this.createCheckpointStores(sessionId, life, ownership),
            durableWorkOwnership: ownership,
            edgeDelivery: olderSessionIds.includes(sessionId) ? undefined : {
                sends: sends ?? sendingSessionIds?.includes(sessionId) ?? true,
                policy: policy ?? EDGE_DELIVERY_DEFAULT_POLICY,
                otherTaskAnswerMs
            }
        });
    }

    private createCheckpointStores(sessionId: string, life: { readonly isOver: boolean; }, ownership = ALWAYS_OWNED_AL_DURABLE_WORK) {
        if (this.input.savedSendsDbName === undefined) {
            return undefined;
        }
        const timers = createDefaultTimers();
        return createCheckpointALOutboundRuntimeStores({
            dbName: this.input.savedSendsDbName,
            namespace: `session:${sessionId}`,
            decodePrepared: decodeALOutboundTransportMessage,
            ownership,
            ...AL_CHECKPOINT_DEFAULT_SETTINGS,
            timers: { schedule: (run, delayMs) => timers.schedule(() => life.isOver ? undefined : run(), delayMs) }
        });
    }

    /** The page goes and another of the same session comes, with what was saved and nothing of what was in memory. */
    async reload(sessionId: string, reload: EdgeRoomReload = {}): Promise<void> {
        this.endedSessionIds.add(sessionId);
        if (reload.savesLast ?? true) {
            const ended = this.page(sessionId).endConnection();
            await this.exchange();
            await ended;
        }
        this.lives.get(sessionId)!.isOver = true;
        await this.run(reload.awayMs ?? 0, 100);
        for (const peerId of this.layout[sessionId]!) {
            this.readCounts.delete(`${sessionId}>${peerId}`);
        }
        this.pages.set(sessionId, this.createPage(sessionId, reload));
        this.endedSessionIds.delete(sessionId);
        const resumed = this.page(sessionId).resumeStoredWork(reload.watch);
        // A page that does not own the work resumes nothing until it does.
        if (reload.ownership?.isOwned() ?? true) {
            await resumed;
        }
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

    /** Carries every new frame until no link has one that arrives by now. */
    async exchange(): Promise<void> {
        for (let moved = true; moved;) {
            moved = false;
            for (const [fromPeerId, neighbourPeerIds] of Object.entries(this.layout)) {
                if (this.lives.get(fromPeerId)!.isOver) {
                    continue;
                }
                for (const toPeerId of neighbourPeerIds) {
                    moved = await this.carryFresh(fromPeerId, toPeerId) || moved;
                }
            }
            moved = await this.arriveUnderway() || moved;
        }
    }

    private async arriveUnderway(): Promise<boolean> {
        const arrived = this.underway.filter(({ arrivesAtMs }) => arrivesAtMs <= Date.now());
        this.underway = this.underway.filter((frame) => !arrived.includes(frame));
        for (const { fromPeerId, toPeerId, text } of arrived) {
            await this.arrive(text, fromPeerId, toPeerId);
        }
        return arrived.length > 0;
    }

    private async arrive(text: string, fromPeerId: string, toPeerId: string): Promise<void> {
        if (!this.endedSessionIds.has(toPeerId)) {
            await this.page(toPeerId).receiveFrame(text, fromPeerId);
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
            if (frames.some((frame) => this.loses(frame))) {
                continue;
            }
            if (this.linkDelayMs > 0) {
                this.underway.push({ fromPeerId, toPeerId, text, arrivesAtMs: Date.now() + this.linkDelayMs });
            }
            else {
                await this.arrive(text, fromPeerId, toPeerId);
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

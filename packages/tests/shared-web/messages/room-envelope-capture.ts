import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime,
    setRallarFacadeRoomSnapshots
} from './rallar-facade-test-runtime.ts';
// After the facade runtime: its mocks must be registered before the modules they replace load.
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { computeALMessageEnvelopeBytes } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { toRtcTransportVisitedPeerIds } from '@shared/multicast/to-rtc-transport-visited-peer-ids.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { vi } from 'vitest';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

export namespace RoomEnvelopeCapture {
    export interface Input {
        readonly sessionId: string;
        readonly serverPeerId: string;
        readonly roomRef: GroupRef;
        /** Every session in the room, the sender included. */
        readonly memberSessionIds: readonly string[];
        /** A real queue engine, for a send whose publication stage runs on it; the service double carries none. */
        readonly queueEngine?: InboxOutboxEngine;
    }

    /** An envelope measured the way the product measures it. */
    export interface Size {
        /** `payload.resource` in UTF-8: what the 64 KiB payload limit counts, an edge-order wrapper included. */
        readonly payloadBytes: number;
        /** The whole envelope's JSON in UTF-8: what the 128 KiB envelope limit counts. */
        readonly envelopeBytes: number;
    }
}

/**
 * A room some way into its life: three-digit snapshot and roster versions, which every room send stamps as its
 * fence. The group fixture's own versions are 1.
 */
const ROOM_ENVELOPE_VERSIONS = { snapshotVersion: 184, rosterVersion: 37 } as const;

/**
 * A real browser messages facade whose carriers record every envelope handed to them, so a room send is built by the
 * product's own sender: payload capture, send defaults, room fence and edge-order stamp. One facade connects at a time:
 * stop a capture before starting the next in the same test.
 */
export class RoomEnvelopeCapture {
    public readonly facade: RallarFacade;
    public readonly rtc: ALMessage[] = [];
    public readonly ws: ALMessage[] = [];

    public constructor(input: RoomEnvelopeCapture.Input) {
        resetRallarFacadeTestRuntime();
        const mocks = getRallarFacadeMocks();
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            session: { sessionId: input.sessionId },
            middleware: {
                webSocketQueueBox: { serverPeerId: input.serverPeerId },
                ...(input.queueEngine ? { qboxEngine: input.queueEngine } : {})
            }
        });
        setRallarFacadeRoomSnapshots([toRoomSnapshot(input)]);
        recordEnvelopes(mocks.apiMiddleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent, this.rtc);
        recordEnvelopes(mocks.apiMiddleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent, this.ws);
        this.facade = createRallarTestFacade();
    }

    public readSession(): AuthSession {
        return getRallarFacadeMocks().apiMiddleware.session;
    }

    public async stop(): Promise<void> {
        await this.facade.disconnect();
    }
}

export function computeRoomEnvelopeSize(message: ALMessage): RoomEnvelopeCapture.Size {
    const envelope = computeALMessageEnvelopeBytes(message);
    if (envelope.left) {
        throw new Error(`Unmeasurable envelope: ${envelope.left.message}`);
    }
    return { payloadBytes: computeUtf8ByteLength(message.payload.resource), envelopeBytes: envelope.right! };
}

/**
 * The copy of an origin's room multicast that RTC carries straight to one member, as `WebRtcOverlayMulticastService`
 * stamps it after the origin freezes its audience: every other member as a recipient, the origin and every next hop
 * as visited, and that member as the one next hop. A relay's copy grows its visited set further.
 */
export function toRtcDirectCopy(message: ALMessage, senderId: string, memberSessionIds: readonly string[]): ALMessage {
    const recipientPeerIds = memberSessionIds.filter((sessionId) => sessionId !== senderId);
    const frozen = toALFrozenMulticastMessage(message, {
        recipientPeerIds,
        snapshotVersion: ROOM_ENVELOPE_VERSIONS.snapshotVersion
    });
    return {
        ...frozen,
        forwarding: { ...frozen.forwarding, nextHopPeerIds: recipientPeerIds.slice(0, 1) },
        diagnostics: {
            ...frozen.diagnostics,
            visitedPeerIds: toRtcTransportVisitedPeerIds({
                visitedPeerIds: undefined,
                selfPeerId: senderId,
                nextHopPeerIds: recipientPeerIds
            })
        }
    };
}

function toRoomSnapshot(input: RoomEnvelopeCapture.Input): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...input.roomRef, sessionIds: input.memberSessionIds });
    return { ...snapshot, group: { ...snapshot.group, ...ROOM_ENVELOPE_VERSIONS } };
}

/** Records each envelope a carrier is handed, then admits it as the carrier double already does. */
function recordEnvelopes<TResult>(
    enqueue: (message: ALMessage, ...rest: never[]) => TResult,
    envelopes: ALMessage[]
): void {
    const carrier = vi.mocked(enqueue);
    const admit = carrier.getMockImplementation()!;
    carrier.mockImplementation((message, ...rest) => {
        envelopes.push(message);
        return admit(message, ...rest);
    });
}

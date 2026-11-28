import type {
    RallarServerWsRoomAuthorizationDecision,
    RallarServerWsRoomAuthorizationInput
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupPresenceSession } from '@shared/api/group-types.ts';

import { createActiveGroupPresenceSessionFixture } from '../../../../shared-web/authoritative-group-fixtures.ts';
import { roomMessage } from '../../../../shared/services/ws-queue-box-server-receipt-fixture.ts';

export namespace LiveRoom {
    /** `expired`: still a member and still in the room's presence list, but no longer live. `left`: out of the room. */
    export type Presence = 'live' | 'expired' | 'left';
}

/** One at-least-once room send of `LIVE_ROOM_ORIGIN`'s, sent at `nowMs`, receipted by every receiver or by none. */
export interface LiveRoomSendInput {
    readonly msgId: string;
    readonly nowMs: number;
    readonly lifetimeMs: number;
    readonly ack: 'receiver' | 'none';
}

/** The receipt fixture's room: its `roomMessage` is a send to this room. */
export const LIVE_ROOM_REF = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
/** The session every case sends from. */
export const LIVE_ROOM_ORIGIN = 'p';
/** The room most cases use: the origin and two recipients, `r1` and `r2`; each case chooses their instances. */
export const LIVE_ROOM_SESSION_IDS: readonly string[] = [LIVE_ROOM_ORIGIN, 'r1', 'r2'];
const SNAPSHOT_VERSION = 3;

/** The receipt fixture's room send from `LIVE_ROOM_ORIGIN`: at-least-once, receipted by every receiver or by none. */
export function createLiveRoomSend(input: LiveRoomSendInput): ALMessage {
    const message = roomMessage({ msgId: input.msgId, originPeerId: LIVE_ROOM_ORIGIN, nowMs: input.nowMs, lifetimeMs: input.lifetimeMs });
    return { ...message, delivery: { reliability: 'at-least-once', ack: input.ack } };
}

/**
 * One room whose sessions can change while a case runs, and the authorizer every instance asks about it, as a room
 * authorizer reads the room's current state at each call. A sender that is no longer a member, or whose session is not
 * live in the room, is refused, but a resend's sender only needs to be a member: a stand-in for D1, whose real rule
 * (removed, banned, spectator, guest lease, room state) the room authorizer's own cases pin. The audience is the room's
 * current members that have not left it; each session's principal is its own id.
 */
export class LiveRoom {
    private readonly presenceBySessionId = new Map<string, LiveRoom.Presence>();
    private readonly removedSessionIds = new Set<string>();

    constructor(sessionIds: readonly string[]) {
        for (const sessionId of sessionIds) {
            this.presenceBySessionId.set(sessionId, 'live');
        }
    }

    /** The sessions still in the room: members that have not left, live or not. */
    getSessionIds(): readonly string[] {
        return [...this.presenceBySessionId]
            .filter(([sessionId, presence]) => presence !== 'left' && !this.removedSessionIds.has(sessionId))
            .map(([sessionId]) => sessionId);
    }

    leave(sessionId: string): void {
        this.presenceBySessionId.set(sessionId, 'left');
    }

    expirePresence(sessionId: string): void {
        this.presenceBySessionId.set(sessionId, 'expired');
    }

    /** The member is removed from the room: neither a sender nor a recipient any more. */
    remove(sessionId: string): void {
        this.removedSessionIds.add(sessionId);
    }

    authorize(input: RallarServerWsRoomAuthorizationInput): RallarServerWsRoomAuthorizationDecision {
        const { message, senderId } = input;
        if (message.targets === undefined) {
            return false;
        }
        const admitted = input.resendSenderPrincipalId === undefined
            ? this.isLiveMember(senderId)
            : !this.removedSessionIds.has(input.resendSenderPrincipalId);
        if (!admitted) {
            return { authorized: false, reason: 'unauthorized', logMessage: `${senderId} may not send in the room` };
        }
        return {
            authorized: true,
            senderPrincipalId: senderId,
            audience: {
                targets: message.targets,
                sessions: this.getSessionIds().map((sessionId) => this.toPresenceSession(sessionId)),
                snapshotVersion: SNAPSHOT_VERSION,
                recipientConnectionGenerationIds: {}
            }
        };
    }

    private isLiveMember(sessionId: string): boolean {
        return this.presenceBySessionId.get(sessionId) === 'live' && !this.removedSessionIds.has(sessionId);
    }

    /** A live session never expires on the fixture's clock; an expired one expired before any case began. */
    private toPresenceSession(sessionId: string): GroupPresenceSession {
        return {
            ...createActiveGroupPresenceSessionFixture({ ...LIVE_ROOM_REF, principalId: sessionId, sessionId }),
            expiresAtEpochMs: this.presenceBySessionId.get(sessionId) === 'live' ? Number.MAX_SAFE_INTEGER : 0
        };
    }
}

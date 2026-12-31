import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isSameGroupRef } from '../../api/api-type-utils.ts';
import {
    DEPARTED_GROUP_MEMBER_STATUSES,
    type GroupMember,
    type GroupPresenceSession,
    type GroupRef,
    type GroupSnapshot
} from '../../api/group-types.ts';

export type RtcRoomAuthorityDenial =
    | {
        readonly kind: 'pending';
        readonly reason: string;
    }
    | {
        readonly kind: 'unauthorized';
        readonly reason: string;
        /**
         * Current edge absence denies sending without declaring retained origin work permanently unroutable; a
         * sender no longer in the roster it stamped is fenced, which the receiver tells its immediate hop. An origin
         * whose own member row departed the room refuses its own room sends, a peer-addressed one included.
         */
        readonly cause: 'authority-rejected' | 'edge-unavailable' | 'membership-fenced' | 'sender-departed';
    };

export interface RtcRoomSessionObservation {
    readonly roomRef: GroupRef;
    readonly sessions: ReadonlyMap<string, GroupPresenceSession>;
    readonly members: ReadonlyMap<string, GroupMember>;
    readonly nowMs: number;
}

/** Where the receiver's roster stands against the one the copy was stamped with. */
export type RtcRoomRosterPosition = 'behind' | 'at' | 'beyond' | 'unstamped';

/** The room authority `snapshot` gives of `roomRef` at `nowMs`, its sessions and members keyed for a peer's judgement. */
export function toRtcRoomSessionObservation(
    roomRef: GroupRef,
    snapshot: GroupSnapshot,
    nowMs: number
): RtcRoomSessionObservation {
    return {
        roomRef,
        nowMs,
        sessions: new Map(snapshot.activeSessions.map((session) => [session.sessionId, session])),
        members: new Map(snapshot.members.map((member) => [member.principalId, member]))
    };
}

/** A peer needs a live session in the room and an active member behind it. */
export function resolveRtcRoomPeerDenial(
    observation: RtcRoomSessionObservation,
    peerId: string
): RtcRoomAuthorityDenial | undefined {
    const session = observation.sessions.get(peerId);
    if (!session) {
        return { kind: 'pending', reason: 'Awaiting room session authority' };
    }
    const sessionDenial = resolveLiveSessionDenial(observation, session);
    if (sessionDenial) {
        return sessionDenial;
    }
    const member = observation.members.get(session.principalId);
    if (!member) {
        return { kind: 'pending', reason: 'Awaiting room member authority' };
    }
    return isActiveRoomMember(observation, member) ? undefined : {
        kind: 'unauthorized',
        cause: 'authority-rejected',
        reason: 'Room member authority is inactive or in another scope'
    };
}

/**
 * An origin judges its own send by its own member row as well. A room snapshot holds no session of a member that left,
 * was removed or was banned, so its session alone reads as awaited; the member row says the page departed, which it
 * reads from its own leave's answer (D1104). A receiver never asks this: it fences a sender on the roster it stamped.
 */
export function resolveRtcRoomOwnDepartureDenial(
    roomRef: GroupRef,
    snapshot: GroupSnapshot,
    selfPrincipalId: string
): RtcRoomAuthorityDenial | undefined {
    const member = snapshot.members.find((candidate) =>
        candidate.principalId === selfPrincipalId && isSameGroupRef(candidate, roomRef)
    );
    return member !== undefined && DEPARTED_GROUP_MEMBER_STATUSES.some((status) => status === member.status)
        ? { kind: 'unauthorized', cause: 'sender-departed', reason: 'Room sender has left the room' }
        : undefined;
}

/**
 * Whether the session `sessionId` ended its own membership: the member row reads `left`, by that session. A row that
 * another session wrote names that session.
 */
export function hasRtcRoomSessionLeft(observation: RtcRoomSessionObservation, sessionId: string): boolean {
    return Array.from(observation.members.values()).some((member) =>
        member.status === 'left' && isSameGroupRef(member, observation.roomRef) &&
        member.left.actor.kind === 'session' && member.left.actor.sessionId === sessionId &&
        member.left.actor.principalId === member.principalId
    );
}

export function resolveRtcRoomRosterPosition(message: ALMessage, snapshot: GroupSnapshot): RtcRoomRosterPosition {
    const targets = message.targets;
    const stamp = targets && targets.mode !== 'unicast' ? targets.rosterVersion : undefined;
    if (stamp === undefined) {
        return 'unstamped';
    }
    const held = snapshot.group.rosterVersion;
    return held < stamp ? 'behind' : held === stamp ? 'at' : 'beyond';
}

/**
 * The sender of a copy at ingress is judged on the roster it stamped. Behind that roster the floor holds the copy; at
 * or beyond it a member that is absent or not active is fenced. An authoritative snapshot lists live sessions of
 * active members only, and presence moves no roster: so a sender with no session at its own roster is awaited, while
 * one with no session in a later roster has left the roster or its session since the stamp.
 */
export function resolveRtcRoomSenderDenial(
    observation: RtcRoomSessionObservation,
    senderId: string,
    roster: RtcRoomRosterPosition
): RtcRoomAuthorityDenial | undefined {
    const session = observation.sessions.get(senderId);
    if (!session) {
        return roster === 'beyond'
            ? toMembershipFence('Room sender has no live session in a roster beyond its stamp')
            : { kind: 'pending', reason: 'Awaiting room session authority' };
    }
    const sessionDenial = resolveLiveSessionDenial(observation, session);
    if (sessionDenial || roster === 'behind') {
        return sessionDenial;
    }
    const member = observation.members.get(session.principalId);
    return member && isActiveRoomMember(observation, member)
        ? undefined
        : toMembershipFence('Room sender is not an active member of the room roster');
}

function resolveLiveSessionDenial(
    observation: RtcRoomSessionObservation,
    session: GroupPresenceSession
): RtcRoomAuthorityDenial | undefined {
    if (
        !isSameGroupRef(session, observation.roomRef) || session.status !== 'active' ||
        session.expiresAtEpochMs <= observation.nowMs
    ) {
        return {
            kind: 'unauthorized',
            cause: 'authority-rejected',
            reason: 'Room session authority is inactive, expired, or in another scope'
        };
    }
    return undefined;
}

function isActiveRoomMember(observation: RtcRoomSessionObservation, member: GroupMember): boolean {
    return member.status === 'active' && isSameGroupRef(member, observation.roomRef);
}

function toMembershipFence(reason: string): RtcRoomAuthorityDenial {
    return { kind: 'unauthorized', cause: 'membership-fenced', reason };
}

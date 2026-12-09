import { ROOM_SEND_CELL_CONSTANTS } from './room-send-cell-constants.ts';
import type { RoomSendShape } from './validate-room-send-shape.ts';

/** One session of the room and the instance its socket is on. */
export interface RoomSendScheduledSession {
    /**
     * The session's one id, as its peer id and its connection's id: `session-04-a` is the fourth session, on instance
     * a. It is the same in every run, so two runs stay apart only through their store namespace or their database.
     */
    readonly peerId: string;
    /** 0 for instance a, 1 for b, 2 for c. The sessions go round the instances in turn. */
    readonly instanceIndex: number;
    /**
     * Every session reads the sends of the others. A `publisher` also offers sends of its own. A `recipient` ACKs its
     * first read of each copy; a `silent-recipient` reads every copy written to it and never ACKs one.
     */
    readonly role: 'publisher' | 'recipient' | 'silent-recipient';
    /**
     * How long after it first read a copy the session offers its ACK of it. The session's place in the room fixes it
     * inside the ACK spread, as a whole millisecond, as its place in the largest room would: a session's offset is the
     * same in a room of any size.
     */
    readonly ackOffsetMs: number;
}

/** One send, as its publisher is to offer it. */
export interface RoomSendScheduledSend {
    /** The publisher's peer id and the send's `seq`: `session-04-a-send-7`. No two sends share one. */
    readonly msgId: string;
    readonly publisherPeerId: string;
    /** The instance the publisher's socket is on: the one the send is offered to. */
    readonly publisherInstanceIndex: number;
    /**
     * The send's number among its publisher's offers, from 1. It is also the send's seq on its publisher's track when
     * the send names an ordering key, and it is in the payload either way.
     */
    readonly seq: number;
    /** When the send falls due, in unrounded milliseconds from the start of the send window. */
    readonly dueOffsetMs: number;
    /** Every session of the room but the publisher, in the order of the sessions. */
    readonly expectedRecipientPeerIds: readonly string[];
}

/**
 * Who is in the room and what each publisher offers when. `sends` is in the order the sends fall due, and no two
 * fall due at the same instant.
 */
export interface RoomSendSchedule {
    readonly sessions: readonly RoomSendScheduledSession[];
    /** The peer ids of the sessions whose role is `silent-recipient`, in the order of the sessions. */
    readonly silentRecipientPeerIds: readonly string[];
    readonly sends: readonly RoomSendScheduledSend[];
}

const MS_PER_SECOND = 1_000;

/**
 * The schedule of a shape `validateRoomSendShape` finds no issue in. The publishers are the first sessions of the
 * room, so they go round the instances as the sessions do, and its silent recipients the last, so no session is both.
 * A silent recipient is in every send's audience as any other recipient is. Each publisher sends at the shape's rate
 * from the start of the window, and the publishers are staggered evenly inside one period: the window is cut into one
 * slot for each send, and the publishers take the slots in turn, so no two sends ever share a tick. The schedule reads
 * nothing of the shape's ordering: a run of unordered sends offers the sends of the same run on the ordering key, at
 * the same instants.
 */
export function computeRoomSendSchedule(shape: RoomSendShape): RoomSendSchedule {
    const sessions = Array.from(
        { length: shape.sessions },
        (_, sessionIndex) => toScheduledSession(sessionIndex, shape)
    );
    const roomPeerIds = sessions.map(({ peerId }) => peerId);
    const publishers = sessions.slice(0, shape.publishers).map((session) => ({
        publisherPeerId: session.peerId,
        publisherInstanceIndex: session.instanceIndex,
        expectedRecipientPeerIds: roomPeerIds.filter((peerId) => peerId !== session.peerId)
    }));
    const slotsPerSecond = shape.sendsPerSecond * shape.publishers;
    const sends = Array.from({ length: shape.sendsPerSecond * shape.durationS * shape.publishers }, (_, slot) => {
        const seq = Math.floor(slot / shape.publishers) + 1;
        const publisher = publishers[slot % shape.publishers];
        return {
            msgId: `${publisher.publisherPeerId}-send-${seq}`,
            publisherPeerId: publisher.publisherPeerId,
            publisherInstanceIndex: publisher.publisherInstanceIndex,
            seq,
            // Each slot is placed from the window's start, never from the slot before it, so no error adds up.
            dueOffsetMs: (slot * MS_PER_SECOND) / slotsPerSecond,
            expectedRecipientPeerIds: publisher.expectedRecipientPeerIds
        };
    });
    const silentRecipientPeerIds = sessions
        .filter(({ role }) => role === 'silent-recipient')
        .map(({ peerId }) => peerId);
    return { sessions, silentRecipientPeerIds, sends };
}

/** The letter an instance is named by in the ids of its sessions and in a run's summary: a for 0, b for 1, c for 2. */
export function toRoomSendInstanceLetter(instanceIndex: number): string {
    return String.fromCharCode('a'.charCodeAt(0) + instanceIndex);
}

function toScheduledSession(sessionIndex: number, shape: RoomSendShape): RoomSendScheduledSession {
    const { maxSessionCount, instanceCount, ackSpreadMs } = ROOM_SEND_CELL_CONSTANTS;
    const instanceIndex = sessionIndex % instanceCount;
    return {
        peerId: `session-${String(sessionIndex + 1).padStart(2, '0')}-${toRoomSendInstanceLetter(instanceIndex)}`,
        instanceIndex,
        role: resolveRoomSendSessionRole(sessionIndex, shape),
        ackOffsetMs: Math.floor((sessionIndex * ackSpreadMs) / maxSessionCount)
    };
}

function resolveRoomSendSessionRole(sessionIndex: number, shape: RoomSendShape): RoomSendScheduledSession['role'] {
    if (sessionIndex < shape.publishers) {
        return 'publisher';
    }
    return sessionIndex >= shape.sessions - shape.silentRecipients
        ? 'silent-recipient'
        : 'recipient';
}

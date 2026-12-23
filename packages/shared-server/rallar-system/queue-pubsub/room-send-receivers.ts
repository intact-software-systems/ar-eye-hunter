import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupStateSnapshotRepositoryKey } from '@shared/repository/group-state-snapshots-repository.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { runWithClaimableDeadline } from '@shared/resilience/timing/run-with-claimable-deadline.ts';
import {
    WS_CAPTURED_AUDIENCE_READ_DEADLINE_MS,
    WsCapturedAudienceReadDeadlineError
} from '@shared/services/ws-queue-box-server/scope/read-ws-queue-box-server-eligible-audience.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

export namespace RoomSendReceivers {
    export interface Dependencies {
        readonly socket: Pick<JsonWebSocketServer, 'connections'>;
        /** The room list this process holds; undefined once one of its leases has run out. */
        readonly findRoomList: (ref: GroupRef, message: ALMessage) => GroupSnapshot | undefined;
        readonly readCurrentRoom: (ref: GroupRef) => Promise<GroupSnapshot | undefined>;
        /** The sessions here that the message's targets reach in the given room. */
        readonly resolveReceivers: (message: ALMessage, room: GroupSnapshot) => readonly string[];
        readonly timers: Timers;
    }
}

/**
 * The room list this process holds can lack a session a room row was admitted for (D1243): nothing tells it of a join
 * made on another process, and it runs out with the first lease a heartbeat renewed in the database only. When such a
 * session has its socket open here, one read of the room adds the receivers it names to those the list names, for this
 * send alone. The list keeps its say: a member who has just reconnected can be in it before the database names them
 * again (D1235). Rows that arrive during a read share it, so they keep their order. A read that fails or does not answer
 * in time rejects, and the row retries.
 */
export class RoomSendReceivers {
    readonly #dependencies: RoomSendReceivers.Dependencies;
    readonly #reads = new SingleFlight<string, GroupSnapshot | undefined>();

    constructor(dependencies: RoomSendReceivers.Dependencies) {
        this.#dependencies = dependencies;
    }

    /** Undefined: the send resolves its targets from the list this process holds. */
    async readReceivers(
        message: ALMessage,
        admittedAudience: readonly string[] = []
    ): Promise<readonly string[] | undefined> {
        const { socket, findRoomList, resolveReceivers } = this.#dependencies;
        const ref = readALTargetGroupRef(message);
        const connectedHere = admittedAudience.filter((sessionId) => socket.connections.get(sessionId)?.isOpen);
        if (ref === undefined || connectedHere.length === 0) {
            return undefined;
        }
        const key = toGroupStateSnapshotRepositoryKey(ref);
        if (!this.#reads.isInFlight(key) && namesEverySession(findRoomList(ref, message), connectedHere)) {
            return undefined;
        }
        const room = await this.#reads.run(key, () => this.#readRoom(ref));
        const named = [room, findRoomList(ref, message)]
            .flatMap((snapshot) => snapshot === undefined ? [] : resolveReceivers(message, snapshot));
        return [...new Set(named)];
    }

    async #readRoom(ref: GroupRef): Promise<GroupSnapshot | undefined> {
        const { readCurrentRoom, timers } = this.#dependencies;
        const outcome = await runWithClaimableDeadline(
            timers,
            WS_CAPTURED_AUDIENCE_READ_DEADLINE_MS,
            () => readCurrentRoom(ref)
        );
        if (outcome.kind === 'expired') {
            throw new WsCapturedAudienceReadDeadlineError(outcome.deadlineMs);
        }
        return outcome.value;
    }
}

function namesEverySession(room: GroupSnapshot | undefined, sessionIds: readonly string[]): boolean {
    const named = new Set(room?.activeSessions.map((session) => session.sessionId));
    return sessionIds.every((sessionId) => named.has(sessionId));
}

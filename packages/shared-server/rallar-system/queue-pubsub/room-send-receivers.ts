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
 * A heartbeat renews a lease without a new room revision, so in a room that does not change the list this process
 * holds runs out (D1243). A room row is then sent to the receivers one read of the room names, and the held list stays
 * as it is. It reads only when a session the row was admitted for has its socket open here. Rows that arrive during a
 * read share it, so they keep their order. A read that fails or does not answer in time rejects, and the row retries.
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
        admittedAudience: readonly string[]
    ): Promise<readonly string[] | undefined> {
        const { socket, findRoomList, resolveReceivers } = this.#dependencies;
        const ref = readALTargetGroupRef(message);
        if (ref === undefined || !admittedAudience.some((sessionId) => socket.connections.get(sessionId)?.isOpen)) {
            return undefined;
        }
        const key = toGroupStateSnapshotRepositoryKey(ref);
        if (!this.#reads.isInFlight(key) && findRoomList(ref, message) !== undefined) {
            return undefined;
        }
        const room = await this.#reads.run(key, () => this.#readRoom(ref));
        return room === undefined ? [] : resolveReceivers(message, room);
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

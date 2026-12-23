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

export namespace RoomListRenewal {
    export interface Dependencies {
        readonly socket: Pick<JsonWebSocketServer, 'connections'>;
        readonly findRoomList: (ref: GroupRef, message: ALMessage) => GroupSnapshot | undefined;
        /** Reads the room's current state and leaves it as the room list this process holds. */
        readonly readCurrentRoom: (ref: GroupRef) => Promise<GroupSnapshot | undefined>;
        readonly timers: Timers;
    }
}

/**
 * A process that receives another's room row reads nothing for it, and one that has served no heartbeat of the room
 * for a presence lease holds no room list to pick receivers from (D1243). It then reads the room once, and only when a
 * session the row was admitted for has its socket open here. Rows that arrive during the read share it,
 * so they keep their order. A read that fails or does not answer in time rejects, and the row retries.
 */
export class RoomListRenewal {
    readonly #dependencies: RoomListRenewal.Dependencies;
    readonly #reads = new SingleFlight<string, GroupSnapshot | undefined>();

    constructor(dependencies: RoomListRenewal.Dependencies) {
        this.#dependencies = dependencies;
    }

    async renewForSend(message: ALMessage, admittedAudience: readonly string[]): Promise<void> {
        const { socket, findRoomList } = this.#dependencies;
        const room = readALTargetGroupRef(message);
        if (room === undefined || !admittedAudience.some((sessionId) => socket.connections.get(sessionId)?.isOpen)) {
            return;
        }
        const key = toGroupStateSnapshotRepositoryKey(room);
        if (this.#reads.isInFlight(key) || findRoomList(room, message) === undefined) {
            await this.#reads.run(key, () => this.#readRoom(room));
        }
    }

    async #readRoom(room: GroupRef): Promise<GroupSnapshot | undefined> {
        const { readCurrentRoom, timers } = this.#dependencies;
        const outcome = await runWithClaimableDeadline(
            timers,
            WS_CAPTURED_AUDIENCE_READ_DEADLINE_MS,
            () => readCurrentRoom(room)
        );
        if (outcome.kind === 'expired') {
            throw new WsCapturedAudienceReadDeadlineError(outcome.deadlineMs);
        }
        return outcome.value;
    }
}

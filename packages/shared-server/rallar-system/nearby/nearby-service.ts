import { NEARBY_ROOM_LIMIT, type NearbyRoom, type NearbyRoomResult } from '@shared/api/nearby/nearby-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { writeRuntimeStateConditionalBatch } from '../../runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import { timeRallarAsync, type RallarTimingSink } from '../observability/timing.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    computeNearbyChange,
    computeNearbyPrecondition,
    type NearbyRead
} from './compute-nearby-change.ts';
import {
    decodeNearbyCommand,
    decodeNearbyResult,
    type NearbyCommand,
    type NearbyNetworks,
    type NearbySubmission
} from './nearby-command.ts';
import {
    NEARBY_LEASE_MS,
    readNearbyIndex,
    readNearbyLease
} from './nearby-storage.ts';
import { readNearbyRoom, type NearbyRoomDependencies } from './read-nearby-room.ts';

export namespace NearbyService {
    export interface Dependencies extends NearbyRoomDependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>;
        readonly nowEpochMs: () => number;
        readonly createHandle: () => string;
        readonly timing: RallarTimingSink | undefined;
    }
}

export class NearbyService {
    private readonly mutate: RallarServerAppInbox.Operation<NearbyCommand, NearbyRoomResult>;
    private readonly dependencies: NearbyService.Dependencies;

    constructor(dependencies: NearbyService.Dependencies) {
        this.dependencies = dependencies;
        this.mutate = dependencies.appInbox.register({
            type: 'app:rallar-nearby:mutate',
            decodeEnvelope: ({ data }) => decodeNearbyCommand(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Nearby command') }),
            toBinding: ({ roomRef, principalId, requestId }) => ({
                contextId: computeSha256CanonicalJson({
                    applicationId: roomRef.applicationId,
                    workspaceId: roomRef.workspaceId,
                    principalId
                }),
                resourceId: requestId
            }),
            // Retries can arrive after a network change or key rotation. Keep the winner's observation.
            toLogicalCommand: (command) =>
                decodeJsonWireValue(
                    { ...command, network: null, precondition: null, captured: null },
                    'Logical nearby command'
                ),
            materialize: (command) => ({
                ...command,
                captured: {
                    expiresAtEpochMs: dependencies.nowEpochMs() + NEARBY_LEASE_MS,
                    handle: command.request.action === 'advertise'
                        ? dependencies.createHandle()
                        : command.request.handle
                }
            }),
            encodeResult: (result) => decodeJsonWireValue(result, 'Nearby result'),
            decodeResult: decodeNearbyResult,
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    async prepare(submission: NearbySubmission, traceId: string) {
        const command = { ...submission, precondition: null, captured: null };
        const retained = await this.mutate.readAdmission(command);
        if (retained) {
            return { enqueue: async () => retained };
        }
        const { runtime, nowEpochMs } = this.dependencies;
        const [authority, lease] = await Promise.all([
            readNearbyRoom(this.dependencies, submission, nowEpochMs()),
            submission.request.action === 'stop' ? undefined : readNearbyLease(runtime, submission.roomRef)
        ]);
        if (!authority) {
            return null;
        }
        const precondition = computeNearbyPrecondition(authority.hostGeneration, lease?.entry);
        return { enqueue: () => this.mutate.enqueue({ command: { ...command, precondition }, traceId }) };
    }

    async list(scope: StateScope, networks: NearbyNetworks): Promise<readonly NearbyRoom[]> {
        const found = await this.findRooms(scope, networks, null);
        // Each key can hold a full list just after a rotation, but clients accept one.
        return found.slice(0, NEARBY_ROOM_LIMIT).map(({ room }) => room);
    }

    async resolve(scope: StateScope, networks: NearbyNetworks, handle: string) {
        const selected = await this.findRooms(scope, networks, handle);
        const match = selected.length === 1 ? selected[0] : null;
        return match ? { roomRef: match.roomRef, kind: match.kind } : { roomRef: null, kind: null };
    }

    private async findRooms(scope: StateScope, networks: NearbyNetworks, handle: string | null) {
        const { runtime, nowEpochMs } = this.dependencies;
        const keys = new Set([networks.current, networks.previous]);
        const indexes = await Promise.all(Array.from(keys, (network) => readNearbyIndex(runtime, scope, network)));
        const now = nowEpochMs();
        const liveSlots = indexes.flatMap((index) => index.value).filter((slot) => slot.expiresAtEpochMs > now);
        // A renewal across a rotation leaves the room in both indexes. Its one lease names the network that counts.
        const groupIds = new Set(liveSlots.map((slot) => slot.groupId));
        const rooms = await Promise.all(
            Array.from(groupIds, async (groupId) => {
                const roomRef = { applicationId: scope.applicationId, workspaceId: scope.workspaceId, groupId };
                const { value: lease } = await readNearbyLease(runtime, roomRef);
                // Moving networks immediately invalidates the old index slot, which ages out within the original lease.
                if (
                    !lease || (handle !== null && lease.handle !== handle) || !keys.has(lease.network) ||
                    lease.expiresAtEpochMs <= now
                ) {
                    return null;
                }
                const authority = await readNearbyRoom(this.dependencies, lease, now);
                if (!authority || authority.hostGeneration !== lease.hostGeneration) {
                    return null;
                }
                return {
                    roomRef,
                    kind: authority.kind,
                    room: {
                        handle: lease.handle,
                        label: lease.label,
                        available: authority.available,
                        expiresAtEpochMs: lease.expiresAtEpochMs
                    }
                };
            })
        );
        return rooms.filter((room) => room !== null);
    }

    private async read(command: NearbyCommand): Promise<NearbyRead> {
        const { runtime, nowEpochMs } = this.dependencies;
        const now = nowEpochMs();
        const lease = await readNearbyLease(runtime, command.roomRef);
        const network = command.request.action === 'stop' && lease.value ? lease.value.network : command.network;
        const [index, authority] = await Promise.all([
            readNearbyIndex(runtime, command.roomRef, network),
            readNearbyRoom(this.dependencies, command, now)
        ]);
        return { command, nowEpochMs: now, lease, index, authority };
    }

    private async writeQueuedCommand(
        command: NearbyCommand,
        context: AppInboxMessageContext<NearbyRoomResult>
    ): Promise<NearbyRoomResult> {
        const { timing, appInbox } = this.dependencies;
        const event = { component: 'nearby', traceId: context.message.id.traceId, requestId: command.requestId };
        const read = await timeRallarAsync(timing, { ...event, operation: 'read' }, () => this.read(command));
        const computed = await timeRallarAsync(
            timing,
            { ...event, operation: 'compute' },
            async () => computeNearbyChange(read)
        );
        const issues = await timeRallarAsync(
            timing,
            { ...event, operation: 'validate' },
            async () => validateComputedProjection(computeNearbyChange(read), computed, 'Nearby change')
        );
        if (issues[0]) {
            throw issues[0].cause;
        }
        return await timeRallarAsync(
            timing,
            { ...event, operation: 'commit' },
            () =>
                appInbox.commit(context, computed.result, {
                    validBeforeEpochMs: computed.validBeforeEpochMs,
                    timing: { sink: timing, event: { ...event, operation: 'write' } },
                    write: async (transaction) => {
                        if (computed.storage) {
                            await writeRuntimeStateConditionalBatch(transaction, computed.storage);
                        }
                    }
                })
        );
    }
}

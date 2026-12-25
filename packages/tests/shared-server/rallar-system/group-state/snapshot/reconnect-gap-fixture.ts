import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { GROUPS_NAMESPACE, SESSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import { createGroupRestSnapshotReadSelector } from '@shared-server/rallar-system/group-state/snapshot/group-rest-snapshot-read-selector.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import type { GroupStateTestService } from '../group-state-test-runtime.ts';
import { groupRef, SCOPE } from '../mutation/group-mutation-test-runtime.ts';
import { convergeSummaryForTest, createService, seedOpenGroup } from '../presence/group-presence-test-runtime.ts';

export const RECONNECT_GAP_ROOM_REF = groupRef('reconnect-gap-room');
const { groupId } = RECONNECT_GAP_ROOM_REF;

interface ConnectUntilInput {
    readonly principalId: string;
    readonly generation: number;
    readonly elapsedMs: number;
    readonly leaseEndMs: number;
}

/**
 * A stored room of alice and bob whose presence summary follows the presence writes only when a test lets it: between
 * a reconnect and `summarise`, the session row holds the new generation and the summary the one before it.
 */
export class ReconnectGapRoom {
    readonly runtime = new GroupBarrierRepository();
    readonly groups: GroupStateRepository = createTestGroupStateRepository(this.runtime);
    readonly startedAtEpochMs = Date.now() - 10_000;
    private commands = 0;

    /** The room service at an instant of the test's own timeline, which starts ten seconds before now. */
    serviceAt(elapsedMs: number): GroupStateTestService {
        return createService({
            runtimeRepository: this.runtime,
            nowEpochMs: this.startedAtEpochMs + elapsedMs,
            attemptCount: 1,
            injectedRandomId: undefined,
            timing: undefined
        });
    }

    /** Presence on the player's `generation`th socket. */
    async connect(principalId: string, generation: number, elapsedMs: number): Promise<void> {
        await this.connectUntil({ principalId, generation, elapsedMs, leaseEndMs: 600_000 });
    }

    async connectUntil({ principalId, generation, elapsedMs, leaseEndMs }: ConnectUntilInput): Promise<void> {
        await this.serviceAt(elapsedMs).connectPresenceSession(SCOPE, groupId, `session-${principalId}`, {
            principalId,
            generationId: `${principalId}-generation-${generation}`,
            connectionGenerationId: `${principalId}-socket-${generation}`,
            publicationKey: null,
            actorPrincipalId: principalId,
            expiresAtEpochMs: this.startedAtEpochMs + leaseEndMs,
            requestId: `connect-${principalId}-${generation}`
        });
    }

    /** Runs the queued presence-summary work. */
    async summarise(elapsedMs: number): Promise<void> {
        const nowEpochMs = this.startedAtEpochMs + elapsedMs;
        await convergeSummaryForTest({
            work: new GroupPresenceSummaryWork({
                outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
                recomputeDebounceMs: 0,
                recomputeMaxWaitMs: 0,
                runtimeRepository: this.runtime,
                now: () => nowEpochMs,
                serviceId: 'summary-worker',
                senderPeerId: 'ws-server'
            }),
            runtime: this.runtime,
            ref: RECONNECT_GAP_ROOM_REF,
            commandId: `summary-${++this.commands}`,
            nowEpochMs
        });
    }

    /** What a room GET without a revision floor answers: the durable read behind the route's own selector. */
    async get(): Promise<GroupSnapshot> {
        const selector = createGroupRestSnapshotReadSelector({
            durable: this.groups,
            cache: { peek: () => undefined, observe: () => 'inserted', evictIfUnchanged: () => false }
        });
        const read = await selector.read(RECONNECT_GAP_ROOM_REF);
        if (read.status !== 'found') {
            throw new Error(`The room GET answered ${read.status}`);
        }
        return read.snapshot;
    }

    /** Stores a presence row the room service would not write itself. */
    async overwriteSession(session: GroupPresenceSession): Promise<void> {
        await this.overwrite(SESSIONS_NAMESPACE, groupStatePresenceSessionStorageKey(session), JSON.stringify(session));
    }

    private async overwrite(namespace: string, key: string, value: string): Promise<void> {
        const stored = (await this.runtime.findAllEntries(namespace)).find((entry) => entry.key === key);
        if (stored === undefined) {
            throw new Error(`Nothing is stored under ${key}`);
        }
        await this.runtime.upsert({ namespace, key, value, expireAtTimestamp: stored.expireAtTimestamp });
    }

    /** Names a layout accepted in the stored room row, which the promotion of a planned layout otherwise writes. */
    async nameAcceptedLayout(acceptedLayoutIdentity: GroupLayoutIdentity): Promise<void> {
        const stored = await this.groups.findGroupEntry(RECONNECT_GAP_ROOM_REF);
        if (stored === undefined) {
            throw new Error('The room is not stored');
        }
        await this.overwrite(
            GROUPS_NAMESPACE,
            groupStateGroupStorageKey(RECONNECT_GAP_ROOM_REF),
            JSON.stringify({ ...stored.value, acceptedLayoutIdentity })
        );
    }
}

/** Both players present on their first socket, and the summary caught up. */
export async function createReconnectGapRoom(): Promise<ReconnectGapRoom> {
    const room = new ReconnectGapRoom();
    await seedOpenGroup(room.runtime, groupId);
    await room.serviceAt(0).upsertMember(SCOPE, groupId, 'bob', {
        status: 'active',
        actorPrincipalId: 'bob',
        requestId: 'join-bob'
    });
    await room.connect('alice', 1, 100);
    await room.connect('bob', 1, 200);
    await room.summarise(300);
    return room;
}

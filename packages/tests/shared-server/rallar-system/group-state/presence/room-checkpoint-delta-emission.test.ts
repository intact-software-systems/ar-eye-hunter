import { expect, it } from 'vitest';

import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES } from '@shared/api/rallar-validation.ts';
import type { GroupPresenceSummaryWorkData } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { groupRef, SCOPE } from '../mutation/group-mutation-test-runtime.ts';
import { createService, decodeGroupStateDeltaRow, readSummaryWork, seedOpenGroup, toSummaryExpansion } from './group-presence-test-runtime.ts';

const BASE_EPOCH_MS = Date.now();
const OWNER = { actorPrincipalId: 'alice', actorSessionId: 'alice-session' };
/** `{"drawing":""}` serializes to 14 bytes, so this value is exactly the largest checkpoint a director may save. */
const LARGEST_DRAWING = 'a'.repeat(RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES - 14);

it('still announces later room changes after the director saves the largest allowed checkpoint', async () => {
    const database = new GroupBarrierRepository();
    database.nowEpochMs = () => BASE_EPOCH_MS;
    await seedOpenGroup(database, 'court');
    const writer = createService({
        runtimeRepository: database,
        nowEpochMs: BASE_EPOCH_MS + 2_000,
        attemptCount: 4,
        injectedRandomId: () => crypto.randomUUID(),
        timing: undefined
    });
    await writer.connectPresenceSession(SCOPE, 'court', OWNER.actorSessionId, {
        ...OWNER,
        principalId: OWNER.actorPrincipalId,
        generationId: 'presence-alice',
        connectionGenerationId: 'socket-alice',
        publicationKey: null,
        requestId: 'connect-alice'
    });
    await writer.appointDirector(SCOPE, 'court', {
        ...OWNER,
        requestId: 'appoint-alice',
        succession: { operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: 'alice', targetSessionId: 'alice-session' }
    });
    await writer.updateGroup(SCOPE, 'court', {
        ...OWNER,
        requestId: 'save-largest',
        roomCheckpoint: { expectedDirectorEpoch: 1, expectedRevision: 0, value: { drawing: LARGEST_DRAWING } }
    });
    await writer.joinGroup(SCOPE, 'court', { actorPrincipalId: 'bob', requestId: 'join-bob' });

    const work = new GroupPresenceSummaryWork({
        outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
        recomputeDebounceMs: 0,
        recomputeMaxWaitMs: 0,
        runtimeRepository: database,
        now: () => BASE_EPOCH_MS + 3_000,
        serviceId: 'summary-worker',
        senderPeerId: 'ws-service-peer'
    });
    const ref = groupRef('court');
    const joined = (await createTestGroupStateRepository(database).listEvents(ref)).at(-1)!;
    expect(joined.eventType).toBe('member-joined');
    const command: GroupPresenceSummaryWorkData = {
        effectKind: 'group-presence-summary',
        aggregateRef: ref,
        commandId: 'announce-join',
        createdAtEpochMs: joined.occurredAtEpochMs,
        expireAtEpochMs: 253_402_300_799_999,
        acceptedCausalRevision: joined.causalRevision,
        event: joined
    };
    const expansion = toSummaryExpansion(command, await readSummaryWork(work, command, BASE_EPOCH_MS + 3_000));
    const computed = work.compute(expansion);

    expect(work.validate(expansion, computed)).toEqual([]);
    expect(decodeGroupStateDeltaRow(computed.downstreamOutboxWrites[0]?.entry).event.eventType).toBe('member-joined');
});

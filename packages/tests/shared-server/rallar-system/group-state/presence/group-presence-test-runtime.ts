import type { GroupStateServiceDependencies } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import {
    computeGroupPresenceSummaryState,
    resolveGroupStateDeltaPredecessorCausalRevision,
    type GroupPresenceSummaryExpansionInput,
    type GroupPresenceSummaryReservationRead,
    type GroupPresenceSummaryWorkRead
} from '@shared-server/rallar-system/group-state/presence/group-presence-summary-effects.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { decodeJsonWireValue, type JsonWireObject, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { requireConditionalWrite } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { validateGroupStateDeltaEnvelope, type GroupStateDeltaEnvelope } from '@shared/api/group-state-delta.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { GroupPresenceSummaryWorkData } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { createTestGroupStateRuntime, createTestGroupStateService, type GroupStateTestService } from '../group-state-test-runtime.ts';
import { groupRef, SCOPE } from '../mutation/group-mutation-test-runtime.ts';

/** The trace every test expansion carries, as the reserved row's envelope would. */
export const SUMMARY_EXPANSION_TRACE_ID = 'trace-group-presence-test-runtime';

interface CreatePresenceTestServiceInput {
    readonly runtimeRepository: GroupBarrierRepository;
    readonly nowEpochMs: number | (() => number);
    readonly attemptCount: number;
    readonly injectedRandomId: (() => string) | undefined;
    readonly timing: ((event: RallarTimingEvent) => void) | undefined;
    /** The room's accepted layout a drain reads; absent, no room has one. */
    readonly readAcceptedLayoutRow?: GroupStateServiceDependencies['readAcceptedLayoutRow'];
}

export function createService(
    { runtimeRepository, nowEpochMs, attemptCount, injectedRandomId, timing, readAcceptedLayoutRow }: CreatePresenceTestServiceInput
): GroupStateTestService {
    let id = 0;
    const currentNow = () => (typeof nowEpochMs === 'function' ? nowEpochMs() : nowEpochMs);
    return createTestGroupStateService({
        runtimeRepository,
        now: currentNow,
        randomId: injectedRandomId ?? (() => `id-${currentNow()}-${++id}`),
        attemptCount,
        serviceId: 'group-service',
        timing,
        readAcceptedLayoutRow
    });
}

export function createMaintenance(
    runtimeRepository: GroupBarrierRepository,
    nowEpochMs: number,
    attemptCount = 1
) {
    return createTestGroupStateRuntime({
        runtimeRepository,
        now: () => nowEpochMs,
        randomId: () => `maintenance-${nowEpochMs}`,
        attemptCount,
        serviceId: 'group-maintenance'
    }).maintenance;
}

interface ConvergeSummaryForTestInput {
    readonly work: GroupPresenceSummaryWork;
    readonly runtime: GroupBarrierRepository;
    readonly ref: GroupRef;
    readonly commandId: string;
    readonly nowEpochMs: number;
}

export async function convergeSummaryForTest({
    work,
    runtime,
    ref,
    commandId,
    nowEpochMs
}: ConvergeSummaryForTestInput): Promise<void> {
    const repository = createTestGroupStateRepository(runtime);
    const event = (await repository.listEvents(ref)).at(-1);
    if (!event) {
        throw new Error(`Missing group event for summary: ${ref.groupId}`);
    }
    const command: GroupPresenceSummaryWorkData = {
        effectKind: 'group-presence-summary',
        aggregateRef: ref,
        commandId,
        createdAtEpochMs: event.occurredAtEpochMs,
        expireAtEpochMs: 253_402_300_799_999,
        acceptedCausalRevision: event.causalRevision,
        event
    };
    const read = await readSummaryWork(work, command, nowEpochMs);
    const expansion = toSummaryExpansion(command, read);
    const computed = work.compute(expansion);
    assertGroupPresenceSummaryWorkValid({ work, expansion, computed });
    await runtime.begin(async (transaction) => {
        if (computed.summary.outcome === 'no-op') {
            return;
        }
        const transactionRepository = createTestGroupStateRepository(
            transaction,
            runtime.groupStateEventStore
        );
        requireConditionalWrite(
            computed.summary.operation === 'insert'
                ? await transactionRepository.insertPresenceSummary(computed.summary.summary)
                : await transactionRepository.updatePresenceSummary(
                    computed.summary.summary,
                    computed.summary.expectedRevision!
                )
        );
    });
}

interface AssertGroupPresenceSummaryWorkValidInput {
    readonly work: GroupPresenceSummaryWork;
    readonly expansion: GroupPresenceSummaryExpansionInput;
    readonly computed: ReturnType<GroupPresenceSummaryWork['compute']>;
}

function assertGroupPresenceSummaryWorkValid(
    input: AssertGroupPresenceSummaryWorkValidInput
): void {
    const issue = input.work.validate(input.expansion, input.computed)[0];
    if (issue !== undefined) {
        throw issue.cause;
    }
}

/** One work row's expansion of its read, with the summary state its page would compute from that read. */
export function toSummaryExpansion(
    command: GroupPresenceSummaryWorkData,
    read: GroupPresenceSummaryWorkRead
): GroupPresenceSummaryExpansionInput {
    const state = computeGroupPresenceSummaryState(command, read);
    return {
        work: command,
        read,
        state,
        deltaPredecessorCausalRevision: resolveGroupStateDeltaPredecessorCausalRevision({
            coalescedEvents: read.coalescedEvents,
            state,
            presence: read.presence
        }),
        traceId: SUMMARY_EXPANSION_TRACE_ID
    };
}

/** The single-item read: one work row expanded alone under its own reservation, as the delta and replan cases exercise it. */
export async function readSummaryWork(
    work: GroupPresenceSummaryWork,
    command: GroupPresenceSummaryWorkData,
    nowEpochMs: number
): Promise<GroupPresenceSummaryWorkRead> {
    const reads = await work.read(
        [{ work: command, reservation: summaryReservationRead(command.commandId), traceId: SUMMARY_EXPANSION_TRACE_ID }],
        nowEpochMs
    );
    const [read] = reads.right ?? [];
    if (read === undefined) {
        throw new Error(`Expected one presence summary read for ${command.commandId}`);
    }
    return read;
}

/** The delta envelope an emitted group-state event row carries, validated as its receivers validate it. */
export function decodeGroupStateDeltaRow(entry: ResourceEntry | undefined): GroupStateDeltaEnvelope {
    if (entry === undefined) {
        throw new Error('Expected emitted group state event row');
    }
    return decodeGroupStateDeltaEnvelope(JSON.parse(decodePersistedALMessage(entry.resource).payload.resource));
}

function decodeGroupStateDeltaEnvelope(value: unknown): GroupStateDeltaEnvelope {
    validateGroupStateDeltaEnvelope(value);
    return value;
}

export function summaryReservationRead(commandId: string): GroupPresenceSummaryReservationRead {
    return {
        key: {
            topicId: 'test.group-presence-summary',
            resourceId: commandId,
            contextId: 'test.group-presence-summary'
        },
        expectedAttempts: 1
    };
}

export async function seedOpenGroup(
    runtime: GroupBarrierRepository,
    groupId: string,
    maxMembers = 10
): Promise<void> {
    await createService({ runtimeRepository: runtime, nowEpochMs: 1_000, attemptCount: 1, injectedRandomId: undefined, timing: undefined }).createGroup(SCOPE, {
        groupId,
        displayName: groupId,
        kind: 'room',
        joinMode: 'open',
        maxMembers,
        createdByPrincipalId: 'alice',
        requestId: `seed-${groupId}`
    });
}

export async function requireSnapshot(runtime: GroupBarrierRepository, groupId: string) {
    const snapshot = await createTestGroupStateRepository(runtime).readSnapshot(groupRef(groupId));
    if (!snapshot) {
        throw new Error(`Missing group snapshot: ${groupId}`);
    }
    return snapshot;
}

interface CorruptFirstEntryInput {
    readonly runtime: GroupBarrierRepository;
    readonly namespace: string;
    readonly corrupt: (value: JsonWireObject) => JsonWireObject;
}

export async function corruptFirstEntry({
    runtime,
    namespace,
    corrupt
}: CorruptFirstEntryInput): Promise<void> {
    const entry = (await runtime.findAllEntries(namespace))[0];
    if (!entry) {
        throw new Error(`Missing ${namespace} entry to corrupt`);
    }
    const persisted = decodeJsonWireValue(JSON.parse(entry.value), `${namespace} entry`);
    if (!isJsonWireObject(persisted)) {
        throw new TypeError(`Expected ${namespace} entry to be a JSON object`);
    }
    await runtime.upsert(
        { namespace, key: entry.key, value: JSON.stringify(corrupt(persisted)), expireAtTimestamp: entry.expireAtTimestamp }
    );
}

function isJsonWireObject(value: JsonWireValue): value is JsonWireObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

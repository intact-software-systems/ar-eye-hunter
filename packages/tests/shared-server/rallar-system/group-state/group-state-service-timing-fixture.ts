import type { GroupStateService } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';

export type PromiseReturningMethodKey<Service> = {
    [Key in keyof Service]-?: Exclude<Service[Key], undefined> extends (
        ...arguments_: infer Arguments
    ) => Promise<infer Result> ? Key :
        never;
}[keyof Service];

type PromiseReturningTimedGroupStateServiceKey = Exclude<PromiseReturningMethodKey<GroupStateService>, 'write'>;

export const TIMED_ASYNC_OPERATIONS = [
    'authorizeMutation',
    'captureMutationIngress',
    'captureAppInboxMutationIngress',
    'captureExpiredPresenceMutationIngresses',
    'captureSessionCleanupMutationIngresses',
    'captureFormationCriterionMutationIngress',
    'captureFormationAutomationMutationIngress',
    'captureTopologyPublicationMutationIngress',
    'captureSessionSeatDeadlineMutationIngress',
    'captureTimelineDeadlineMutationIngress',
    'captureGuestMembershipMutationIngress',
    'captureActivationStatusMutationIngress',
    'listSnapshots',
    'listSnapshotsPage',
    'readSnapshot',
    'readCausalRevision',
    'readGroupSessionTopicSubscriptions',
    'readGroupTopicSubscriptionAuthority',
    'readIssuedAuthSession',
    'listEvents',
    'listRecentEvents',
    'listEventPage',
    'observeSnapshot',
    'read',
    'readWithSnapshot'
] as const satisfies readonly PromiseReturningTimedGroupStateServiceKey[];

export type TimedAsyncOperation = (typeof TIMED_ASYNC_OPERATIONS)[number];

type MissingTimedAsyncOperation = Exclude<PromiseReturningTimedGroupStateServiceKey, TimedAsyncOperation>;
type ExtraTimedAsyncOperation = Exclude<TimedAsyncOperation, PromiseReturningTimedGroupStateServiceKey>;
type HasExactTimedAsyncOperationCoverage = [
    MissingTimedAsyncOperation | ExtraTimedAsyncOperation
] extends [never] ? true :
    false;

export const TIMED_ASYNC_OPERATION_COVERAGE: HasExactTimedAsyncOperationCoverage = true;

type GroupStateServiceOperationArguments<Operation extends PromiseReturningMethodKey<GroupStateService>> =
    Exclude<GroupStateService[Operation], undefined> extends (
        ...arguments_: infer Arguments
    ) => Promise<infer Result> ? Arguments :
        never;

type GroupStateServiceOperationResult<Operation extends PromiseReturningMethodKey<GroupStateService>> = Exclude<GroupStateService[Operation], undefined> extends
    (...arguments_: never[]) => Promise<infer Result> ? Result :
    never;

export type TimedOperationArgument = {
    readonly [Operation in TimedAsyncOperation]: GroupStateServiceOperationArguments<Operation>[number];
}[TimedAsyncOperation];

type FakeAsyncOperation = TimedAsyncOperation | 'write';
type TimingSentinelOperation = FakeAsyncOperation | 'compute';

export type TimedOperationInvocation = {
    readonly [Operation in TimedAsyncOperation]: Readonly<{
        operation: Operation;
        arguments: GroupStateServiceOperationArguments<Operation>;
    }>;
}[TimedAsyncOperation];

type FakeAsyncOperationInvocation = {
    readonly [Operation in FakeAsyncOperation]: Readonly<{
        operation: Operation;
        arguments: GroupStateServiceOperationArguments<Operation>;
    }>;
}[FakeAsyncOperation];

interface TimingSentinel<Operation extends TimingSentinelOperation> {
    readonly operation: Operation;
    readonly sentinel: true;
}

type TimingSentinels = {
    readonly [Operation in TimingSentinelOperation]: TimingSentinel<Operation>;
};

type FakeAsyncOperationSentinel = {
    readonly [Operation in FakeAsyncOperation]: TimingSentinel<Operation>;
}[FakeAsyncOperation];

type RecordTimedOperation = (
    invocation: FakeAsyncOperationInvocation
) => Promise<FakeAsyncOperationSentinel>;

export interface GroupStateServiceTimingFake {
    readonly service: GroupStateService;
    readonly calls: readonly string[];
    readonly invocations: readonly TimedOperationInvocation[];
    readonly sentinels: TimingSentinels;
    readonly rejection: Error;
}

export function createGroupStateServiceTimingFake(
    rejectOperation?: FakeAsyncOperation,
    onCall?: (operation: FakeAsyncOperation) => void
): GroupStateServiceTimingFake {
    const calls: string[] = [];
    const invocations: TimedOperationInvocation[] = [];
    const rejection = new Error(`controlled ${rejectOperation ?? 'unused'} rejection`);
    const sentinels = createTimingSentinels();
    const record: RecordTimedOperation = async (invocation) => {
        const { operation } = invocation;
        calls.push(operation);
        if (operation !== 'write') {
            invocations.push(invocation);
        }
        onCall?.(operation);
        if (operation === rejectOperation) {
            throw rejection;
        }
        return sentinels[operation];
    };
    const service: GroupStateService = {
        // Opaque capabilities are only forwarded by this timing decorator; their domain methods are never invoked here.
        quickJoin: Object.freeze({}) as never,
        sessionDirectory: Object.freeze({}) as never,
        move: Object.freeze({}) as never,
        retention: Object.freeze({}) as never,
        closure: Object.freeze({}) as never,
        sessionGenerationLifecycle: Object.freeze({}) as never,
        ...createIngressCaptureFake(record),
        ...createQueryFake(record),
        ...createMutationFake(record, calls, sentinels.compute)
    };
    return { service, calls, invocations, sentinels, rejection };
}

function createTimingSentinels(): TimingSentinels {
    return Object.fromEntries(
        [...TIMED_ASYNC_OPERATIONS, 'write', 'compute'].map((operation) => [
            operation,
            Object.freeze({ operation, sentinel: true })
        ])
    ) as TimingSentinels;
}

function createIngressCaptureFake(
    record: RecordTimedOperation
): Pick<
    GroupStateService,
    | 'authorizeMutation'
    | 'captureMutationIngress'
    | 'captureAppInboxMutationIngress'
    | 'captureExpiredPresenceMutationIngresses'
    | 'captureSessionCleanupMutationIngresses'
    | 'captureFormationCriterionMutationIngress'
    | 'captureFormationAutomationMutationIngress'
    | 'captureTopologyPublicationMutationIngress'
    | 'captureSessionSeatDeadlineMutationIngress'
    | 'captureTimelineDeadlineMutationIngress'
    | 'captureGuestMembershipMutationIngress'
    | 'captureActivationStatusMutationIngress'
> {
    return {
        authorizeMutation: async (...arguments_) => (await record({ operation: 'authorizeMutation', arguments: arguments_ })) as never,
        captureMutationIngress: async (...arguments_) => (await record({ operation: 'captureMutationIngress', arguments: arguments_ })) as never,
        captureAppInboxMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureAppInboxMutationIngress', arguments: arguments_ })) as never,
        captureExpiredPresenceMutationIngresses: async (...arguments_) =>
            (await record({ operation: 'captureExpiredPresenceMutationIngresses', arguments: arguments_ })) as never,
        captureFormationCriterionMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureFormationCriterionMutationIngress', arguments: arguments_ })) as never,
        captureFormationAutomationMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureFormationAutomationMutationIngress', arguments: arguments_ })) as never,
        captureTopologyPublicationMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureTopologyPublicationMutationIngress', arguments: arguments_ })) as never,
        captureSessionSeatDeadlineMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureSessionSeatDeadlineMutationIngress', arguments: arguments_ })) as never,
        captureTimelineDeadlineMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureTimelineDeadlineMutationIngress', arguments: arguments_ })) as never,
        captureGuestMembershipMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureGuestMembershipMutationIngress', arguments: arguments_ })) as never,
        captureActivationStatusMutationIngress: async (...arguments_) =>
            (await record({ operation: 'captureActivationStatusMutationIngress', arguments: arguments_ })) as never,
        captureSessionCleanupMutationIngresses: async (...arguments_) =>
            (await record({ operation: 'captureSessionCleanupMutationIngresses', arguments: arguments_ })) as never
    };
}

function createQueryFake(
    record: RecordTimedOperation
): Pick<
    GroupStateService,
    | 'listSnapshots'
    | 'listSnapshotsPage'
    | 'readSnapshot'
    | 'readCausalRevision'
    | 'readGroupSessionTopicSubscriptions'
    | 'readGroupTopicSubscriptionAuthority'
    | 'readIssuedAuthSession'
    | 'listEvents'
    | 'listRecentEvents'
    | 'listEventPage'
    | 'observeSnapshot'
> {
    return {
        listSnapshots: async (...arguments_) => (await record({ operation: 'listSnapshots', arguments: arguments_ })) as never,
        listSnapshotsPage: async (...arguments_) => (await record({ operation: 'listSnapshotsPage', arguments: arguments_ })) as never,
        readSnapshot: async (...arguments_) => (await record({ operation: 'readSnapshot', arguments: arguments_ })) as never,
        readCausalRevision: async (...arguments_) => (await record({ operation: 'readCausalRevision', arguments: arguments_ })) as never,
        readGroupSessionTopicSubscriptions: async (...arguments_) =>
            (await record({ operation: 'readGroupSessionTopicSubscriptions', arguments: arguments_ })) as never,
        readGroupTopicSubscriptionAuthority: async (...arguments_) =>
            (await record({ operation: 'readGroupTopicSubscriptionAuthority', arguments: arguments_ })) as never,
        readIssuedAuthSession: async (...arguments_) => (await record({ operation: 'readIssuedAuthSession', arguments: arguments_ })) as never,
        listEvents: async (...arguments_) => (await record({ operation: 'listEvents', arguments: arguments_ })) as never,
        listRecentEvents: async (...arguments_) => (await record({ operation: 'listRecentEvents', arguments: arguments_ })) as never,
        listEventPage: async (...arguments_) => (await record({ operation: 'listEventPage', arguments: arguments_ })) as never,
        observeSnapshot: async (...arguments_) => (await record({ operation: 'observeSnapshot', arguments: arguments_ })) as never
    };
}

function createMutationFake(
    record: RecordTimedOperation,
    calls: string[],
    computeSentinel: TimingSentinel<'compute'>
): Pick<GroupStateService, 'read' | 'readWithSnapshot' | 'compute' | 'validate' | 'write'> {
    return {
        read: async (...arguments_) => (await record({ operation: 'read', arguments: arguments_ })) as never,
        readWithSnapshot: async (...arguments_) => (await record({ operation: 'readWithSnapshot', arguments: arguments_ })) as never,
        compute: () => {
            calls.push('compute');
            return computeSentinel as never;
        },
        validate: () => {
            calls.push('validate');
            return [];
        },
        write: async (...arguments_) => (await record({ operation: 'write', arguments: arguments_ })) as never
    };
}

export type TimedOperationResults = {
    readonly [Operation in TimedAsyncOperation]: GroupStateServiceOperationResult<Operation>;
};

export async function invokeEveryTimedGroupStateOperation(
    service: GroupStateService
): Promise<TimedOperationResults> {
    const results: Partial<TimedOperationResults> = {};
    for (const operation of TIMED_ASYNC_OPERATIONS) {
        Object.assign(results, {
            [operation]: await invokeTimedGroupStateOperation(service, operation)
        });
    }
    return results as TimedOperationResults;
}

export async function invokeTimedGroupStateOperation<Operation extends TimedAsyncOperation>(
    service: GroupStateService,
    operation: Operation
): Promise<GroupStateServiceOperationResult<Operation>> {
    return await TIMED_OPERATION_INVOCATIONS[operation](service);
}

export function invokeUntimedGroupStateOperations(service: GroupStateService): ReturnType<GroupStateService['compute']> {
    const command = timingCommand;
    const read = {} as never;
    const computed = service.compute(command, read);
    assertTimedGroupStateMutationValid({ service, command, read, computed });
    return computed;
}

interface AssertTimedGroupStateMutationValidInput {
    readonly service: GroupStateService;
    readonly command: Parameters<GroupStateService['compute']>[0];
    readonly read: Parameters<GroupStateService['compute']>[1];
    readonly computed: ReturnType<GroupStateService['compute']>;
}

function assertTimedGroupStateMutationValid(
    input: AssertTimedGroupStateMutationValidInput
): void {
    const issue = input.service.validate(input.command, input.read, input.computed)[0];
    if (issue !== undefined) {
        throw issue.cause;
    }
}

const timingScope = { applicationId: 'timing-app', workspaceId: 'timing-workspace' };
const timingGroupRef = { ...timingScope, groupId: 'timing-group' };
const timingDescriptor = {
    operation: 'updateGroup' as const,
    scope: timingScope,
    groupId: 'timing-group',
    targetPrincipalId: null,
    sessionId: null,
    request: { requestId: 'timing-prepare-request' }
} as never;
const timingCommand = {
    command: {
        requestId: 'timing-read-request',
        aggregateRef: timingGroupRef
    },
    facts: { traceId: 'trace-timing-read' }
} as never;
const timingAuthority = {} as never;
const timingCleanup = {
    scope: timingScope,
    authSession: {} as never,
    principalId: 'cleanup-principal',
    connectionGenerationId: 'cleanup-ws-generation',
    disconnectedAtEpochMs: 1_000,
    reason: 'socket-closed'
};
const timingSnapshotPageOptions = { limit: 1 };
const timingRecentEventsQuery = { limit: 1 };
const timingEventPageQuery = { limit: 1 };
const timingSnapshot = { marker: 'snapshot' } as never;
const timingTransaction = (() => undefined) as never;
const timingComputed = {} as never;

type TimedOperationArgumentsByOperation = {
    readonly [Operation in TimedAsyncOperation]: GroupStateServiceOperationArguments<Operation>;
};

export const TIMED_OPERATION_ARGUMENTS: TimedOperationArgumentsByOperation = {
    authorizeMutation: [timingDescriptor, timingAuthority],
    captureMutationIngress: [timingDescriptor, timingAuthority],
    captureAppInboxMutationIngress: [timingDescriptor, timingAuthority],
    captureExpiredPresenceMutationIngresses: [1_000],
    captureSessionCleanupMutationIngresses: [timingCleanup],
    captureFormationCriterionMutationIngress: [{} as never, 1_000],
    captureFormationAutomationMutationIngress: [{} as never, 1_000],
    captureTopologyPublicationMutationIngress: [{} as never, 1_000],
    captureSessionSeatDeadlineMutationIngress: [{} as never, 1_000],
    captureTimelineDeadlineMutationIngress: [{} as never, 1_000],
    captureGuestMembershipMutationIngress: [{} as never, 1_000],
    captureActivationStatusMutationIngress: [{} as never, 1_000],
    listSnapshots: [timingScope],
    listSnapshotsPage: [timingScope, timingSnapshotPageOptions],
    readSnapshot: [timingGroupRef],
    readCausalRevision: [timingGroupRef],
    readGroupSessionTopicSubscriptions: [timingGroupRef, 'timing-session'],
    readGroupTopicSubscriptionAuthority: [{ group: timingGroupRef } as never, 'room.timing'],
    readIssuedAuthSession: ['timing-session'],
    listEvents: [timingGroupRef],
    listRecentEvents: [timingGroupRef, timingRecentEventsQuery],
    listEventPage: [timingGroupRef, timingEventPageQuery],
    observeSnapshot: [timingSnapshot],
    read: [timingCommand],
    readWithSnapshot: [timingCommand]
};

export const UNTIMED_WRITE_ARGUMENTS: Parameters<GroupStateService['write']> = [
    timingTransaction,
    timingComputed
];

type TimedOperationInvocations = {
    readonly [Operation in TimedAsyncOperation]: (
        service: GroupStateService
    ) => Promise<GroupStateServiceOperationResult<Operation>>;
};

const TIMED_OPERATION_INVOCATIONS: TimedOperationInvocations = {
    authorizeMutation: async (service) => await service.authorizeMutation(...TIMED_OPERATION_ARGUMENTS.authorizeMutation),
    captureMutationIngress: async (service) => await service.captureMutationIngress(...TIMED_OPERATION_ARGUMENTS.captureMutationIngress),
    captureAppInboxMutationIngress: async (service) =>
        await service.captureAppInboxMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureAppInboxMutationIngress
        ),
    captureExpiredPresenceMutationIngresses: async (service) =>
        await service.captureExpiredPresenceMutationIngresses(
            ...TIMED_OPERATION_ARGUMENTS.captureExpiredPresenceMutationIngresses
        ),
    captureSessionCleanupMutationIngresses: async (service) =>
        await service.captureSessionCleanupMutationIngresses(
            ...TIMED_OPERATION_ARGUMENTS.captureSessionCleanupMutationIngresses
        ),
    captureFormationCriterionMutationIngress: async (service) =>
        await service.captureFormationCriterionMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureFormationCriterionMutationIngress
        ),
    captureFormationAutomationMutationIngress: async (service) =>
        await service.captureFormationAutomationMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureFormationAutomationMutationIngress
        ),
    captureTopologyPublicationMutationIngress: async (service) =>
        await service.captureTopologyPublicationMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureTopologyPublicationMutationIngress
        ),
    captureSessionSeatDeadlineMutationIngress: async (service) =>
        await service.captureSessionSeatDeadlineMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureSessionSeatDeadlineMutationIngress
        ),
    captureTimelineDeadlineMutationIngress: async (service) =>
        await service.captureTimelineDeadlineMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureTimelineDeadlineMutationIngress
        ),
    captureGuestMembershipMutationIngress: async (service) =>
        await service.captureGuestMembershipMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureGuestMembershipMutationIngress
        ),
    captureActivationStatusMutationIngress: async (service) =>
        await service.captureActivationStatusMutationIngress(
            ...TIMED_OPERATION_ARGUMENTS.captureActivationStatusMutationIngress
        ),
    listSnapshots: async (service) => await service.listSnapshots(...TIMED_OPERATION_ARGUMENTS.listSnapshots),
    listSnapshotsPage: async (service) => await service.listSnapshotsPage(...TIMED_OPERATION_ARGUMENTS.listSnapshotsPage),
    readSnapshot: async (service) => await service.readSnapshot(...TIMED_OPERATION_ARGUMENTS.readSnapshot),
    readCausalRevision: async (service) => await service.readCausalRevision(...TIMED_OPERATION_ARGUMENTS.readCausalRevision),
    readGroupSessionTopicSubscriptions: async (service) =>
        await service.readGroupSessionTopicSubscriptions(
            ...TIMED_OPERATION_ARGUMENTS.readGroupSessionTopicSubscriptions
        ),
    readGroupTopicSubscriptionAuthority: async (service) =>
        await service.readGroupTopicSubscriptionAuthority(
            ...TIMED_OPERATION_ARGUMENTS.readGroupTopicSubscriptionAuthority
        ),
    readIssuedAuthSession: async (service) => await service.readIssuedAuthSession(...TIMED_OPERATION_ARGUMENTS.readIssuedAuthSession),
    listEvents: async (service) => await service.listEvents(...TIMED_OPERATION_ARGUMENTS.listEvents),
    listRecentEvents: async (service) => await service.listRecentEvents(...TIMED_OPERATION_ARGUMENTS.listRecentEvents),
    listEventPage: async (service) => await service.listEventPage(...TIMED_OPERATION_ARGUMENTS.listEventPage),
    observeSnapshot: async (service) => await service.observeSnapshot(...TIMED_OPERATION_ARGUMENTS.observeSnapshot),
    read: async (service) => await service.read(...TIMED_OPERATION_ARGUMENTS.read),
    readWithSnapshot: async (service) => await service.readWithSnapshot(...TIMED_OPERATION_ARGUMENTS.readWithSnapshot)
};

export async function invokeUntimedGroupStateWrite(
    service: GroupStateService
): ReturnType<GroupStateService['write']> {
    return await service.write(...UNTIMED_WRITE_ARGUMENTS);
}

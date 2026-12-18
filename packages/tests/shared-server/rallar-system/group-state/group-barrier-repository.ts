import type { RuntimeStateReadBatchSelection, RuntimeStateReadBatchSelector } from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import type {
    RuntimeStateConditionalDeleteResult,
    RuntimeStateConditionalWriteResult,
    RuntimeStateEntry,
    RuntimeStateOptimisticTransactionalRepositoryLike,
    RuntimeStateOptimisticTransactionRepositoryLike,
    RuntimeStateRevisionWriteInput,
    RuntimeStateWriteInput
} from '@shared-server/runtime-state/runtime-state-repository.ts';
import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';

export class GroupBarrierRepository extends FakeRuntimeStateRepository {
    entryReadKeys: string[] = [];
    groupGuards = 0;
    presenceGuards = 0;
    presenceSummaryGuards = 0;
    conditionalOperations: string[] = [];
    hotPathListReads = 0;
    snapshotListReads = 0;
    serializeGroupTestTransactions = true;
    private groupReads = new ReadBarrier(0);
    private presenceReads = new ReadBarrier(0);
    private admissionReads = new ReadBarrier(0);
    private barrierTransactionTail: Promise<void> = Promise.resolve();
    private presenceSummaryConflictsRemaining = 0;
    private groupConflictsRemaining = 0;
    private presenceDeleteConflictsRemaining = 0;
    private conflictingGroupDisplayName: string | undefined;
    private heldGroupRead: ManualRepositoryGate | undefined;
    private heldGroupGuard: ManualRepositoryGate | undefined;

    failNextPresenceSummaryCas(): void {
        this.presenceSummaryConflictsRemaining = 1;
    }

    failNextGroupCas(count: number): void {
        this.groupConflictsRemaining = count;
    }

    failNextPresenceDelete(count: number): void {
        this.presenceDeleteConflictsRemaining = count;
    }

    conflictNextGroupDisplayName(displayName: string): void {
        this.conflictingGroupDisplayName = displayName;
    }

    armGroupReadBarrier(readers: number): void {
        this.groupReads = new ReadBarrier(readers);
    }

    armPresenceReadBarrier(readers: number): void {
        this.presenceReads = new ReadBarrier(readers);
    }

    armAdmissionReadBarrier(readers: number): void {
        this.admissionReads = new ReadBarrier(readers);
    }

    holdGroupReadsFor(key: string): ManualRepositoryGateControl {
        const gate = createManualRepositoryGate(key);
        this.heldGroupRead = gate;
        return gate.control(() => {
            if (this.heldGroupRead === gate) {
                this.heldGroupRead = undefined;
            }
        });
    }

    holdGroupGuardFor(key: string): ManualRepositoryGateControl {
        const gate = createManualRepositoryGate(key);
        this.heldGroupGuard = gate;
        return gate.control(() => {
            if (this.heldGroupGuard === gate) {
                this.heldGroupGuard = undefined;
            }
        });
    }

    /** Holds the next group-row read of `key` after it is served, so a writer that reads later commits first. */
    holdNextGroupReadFor(key: string): ManualRepositoryGateControl {
        const control = this.holdGroupReadsFor(key);
        void control.firstArrival.then(() => {
            if (this.heldGroupRead?.key === key) {
                this.heldGroupRead = undefined;
            }
        });
        return control;
    }

    resetGuards(): void {
        this.groupGuards = 0;
        this.presenceGuards = 0;
        this.presenceSummaryGuards = 0;
        this.conditionalOperations = [];
        this.hotPathListReads = 0;
        this.snapshotListReads = 0;
    }

    override findEntriesByPrefix(
        namespace: string,
        keyPrefix: string
    ): Promise<readonly RuntimeStateEntry[]> {
        if (
            (namespace === 'group-state:members' || namespace === 'group-state:sessions') &&
            new Error().stack?.includes('readGroupMutation')
        ) {
            this.hotPathListReads += 1;
        }
        return super.findEntriesByPrefix(namespace, keyPrefix);
    }

    override async findEntry(namespace: string, key: string): Promise<RuntimeStateEntry | undefined> {
        this.entryReadKeys.push(key);
        const value = await super.findEntry(namespace, key);
        if (namespace === 'group-state:groups' && this.heldGroupRead?.key === key) {
            await this.heldGroupRead.arrive();
        }
        if (namespace === 'group-state:groups' && this.groupReads.remaining > 0) {
            await this.groupReads.arrive();
        }
        if (namespace === 'group-state:sessions' && this.presenceReads.remaining > 0) {
            await this.presenceReads.arrive();
        }
        if (namespace === 'group-state:presence-admissions' && this.admissionReads.remaining > 0) {
            await this.admissionReads.arrive();
        }
        return value;
    }

    override async readRuntimeStateBatch(
        selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly RuntimeStateReadBatchSelection[]> {
        const prefixSelectors = selectors.filter(
            (selector) =>
                selector.kind === 'prefix' &&
                (selector.namespace === 'group-state:members' ||
                    selector.namespace === 'group-state:sessions')
        );
        if (prefixSelectors.length > 0) {
            await this.barrierTransactionTail;
        }
        const selections = await super.readRuntimeStateBatch(selectors);
        const stack = new Error().stack;
        if (stack?.includes('readGroupMutation')) {
            this.hotPathListReads += prefixSelectors.length;
        }
        if (stack?.includes('readGroupStateAuthorityBatch')) {
            this.snapshotListReads += prefixSelectors.length;
        }

        const keySelectors = selectors.filter(
            (selector): selector is Extract<RuntimeStateReadBatchSelector, { kind: 'key'; }> => selector.kind === 'key'
        );
        this.entryReadKeys.push(...keySelectors.map((selector) => selector.key));
        const groupSelector = keySelectors.find(
            (selector) => selector.namespace === 'group-state:groups'
        );
        if (groupSelector && this.heldGroupRead?.key === groupSelector.key) {
            await this.heldGroupRead.arrive();
        }
        if (groupSelector && this.groupReads.remaining > 0) {
            await this.groupReads.arrive();
        }
        if (
            keySelectors.some((selector) => selector.namespace === 'group-state:sessions') &&
            this.presenceReads.remaining > 0
        ) {
            await this.presenceReads.arrive();
        }
        if (
            keySelectors.some(
                (selector) => selector.namespace === 'group-state:presence-admissions'
            ) &&
            this.admissionReads.remaining > 0
        ) {
            await this.admissionReads.arrive();
        }
        return selections;
    }

    override async begin<T>(
        fn: (repository: RuntimeStateOptimisticTransactionRepositoryLike) => Promise<T>
    ): Promise<T> {
        if (!this.serializeGroupTestTransactions) {
            return await super.begin(fn);
        }
        const pending = Promise.withResolvers<void>();
        const previous = this.barrierTransactionTail;
        this.barrierTransactionTail = pending.promise;
        await previous;
        try {
            return await super.begin(fn);
        }
        finally {
            pending.resolve();
        }
    }

    override insertIfAbsent(
        { namespace, key, value, expireAtTimestamp }: RuntimeStateWriteInput
    ): Promise<RuntimeStateConditionalWriteResult> {
        this.conditionalOperations.push(`insert:${namespace}`);
        this.recordGuard(namespace);
        return super.insertIfAbsent({ namespace, key, value, expireAtTimestamp });
    }

    override async upsertIfRevision(
        { namespace, key, value, expireAtTimestamp, expectedRevision }: RuntimeStateRevisionWriteInput
    ): Promise<RuntimeStateConditionalWriteResult> {
        this.conditionalOperations.push(`update:${namespace}`);
        this.recordGuard(namespace);
        if (namespace === 'group-state:groups' && this.heldGroupGuard?.key === key) {
            await this.heldGroupGuard.arrive();
        }
        if (
            namespace === 'group-state:groups' &&
            this.conflictingGroupDisplayName !== undefined &&
            JSON.parse(value).displayName === this.conflictingGroupDisplayName
        ) {
            this.conflictingGroupDisplayName = undefined;
            return { status: 'conflict' };
        }
        if (namespace === 'group-state:groups' && this.groupConflictsRemaining > 0) {
            this.groupConflictsRemaining -= 1;
            return { status: 'conflict' };
        }
        if (
            namespace === 'group-state:presence-summaries' &&
            this.presenceSummaryConflictsRemaining > 0
        ) {
            this.presenceSummaryConflictsRemaining -= 1;
            return { status: 'conflict' };
        }
        return await super.upsertIfRevision({ namespace, key, value, expireAtTimestamp, expectedRevision });
    }

    override deleteIfRevision(
        namespace: string,
        key: string,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalDeleteResult> {
        this.conditionalOperations.push(`delete:${namespace}`);
        this.recordGuard(namespace);
        if (namespace === 'group-state:sessions' && this.presenceDeleteConflictsRemaining > 0) {
            this.presenceDeleteConflictsRemaining -= 1;
            return Promise.resolve({ status: 'conflict' });
        }
        return super.deleteIfRevision(namespace, key, expectedRevision);
    }

    private recordGuard(namespace: string): void {
        if (namespace === 'group-state:groups') {
            this.groupGuards += 1;
        }
        if (namespace === 'group-state:sessions') {
            this.presenceGuards += 1;
        }
        if (namespace === 'group-state:presence-summaries') {
            this.presenceSummaryGuards += 1;
        }
    }
}

/** The last reader proceeds immediately. Earlier readers resume on the next task, after transaction entry. */
class ReadBarrier {
    private readonly release = Promise.withResolvers<void>();
    remaining: number;

    constructor(readers: number) {
        this.remaining = readers;
    }

    async arrive(): Promise<void> {
        this.remaining--;
        if (this.remaining === 0) {
            setTimeout(this.release.resolve, 0);
            return;
        }
        await this.release.promise;
    }
}

interface ManualRepositoryGateControl {
    readonly firstArrival: Promise<void>;
    arrivalCount(): number;
    release(): void;
}

interface ManualRepositoryGate {
    readonly key: string;
    arrive(): Promise<void>;
    control(onRelease: () => void): ManualRepositoryGateControl;
}

function createManualRepositoryGate(key: string): ManualRepositoryGate {
    let arrivals = 0;
    const firstArrival = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    return {
        key,
        arrive: async () => {
            arrivals += 1;
            firstArrival.resolve();
            await released.promise;
        },
        control: (onRelease) => ({
            firstArrival: firstArrival.promise,
            arrivalCount: () => arrivals,
            release: () => {
                onRelease();
                released.resolve();
            }
        })
    };
}

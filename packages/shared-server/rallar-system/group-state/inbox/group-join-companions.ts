import type { ResourceInboxAttempt } from '@shared/queuebox/resource-inbox/resource-inbox-attempt-telemetry.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { BoundedConcurrencyAdmission } from '@shared/resilience/bounded-concurrency-admission.ts';
import { QueueMessageReader } from '@shared/services/queue-message-reader.ts';

import { validateAppInboxCommandIdentity } from '../../app-inbox/app-inbox-command-identity.ts';
import { AppInboxType } from '../../app-inbox/app-inbox-contracts.ts';
import { classifyAppInboxError } from '../../app-inbox/app-inbox-error-classification.ts';
import type { GroupStateMutationService } from '../group-state-service-contracts.ts';
import type { GroupJoinCompanionComputed, GroupJoinCompanionRead } from './compute-group-join-companions.ts';
import { decodeGroupStateAppInboxCommand } from './decode-group-state-app-inbox-command.ts';
import { decodeGroupStateInboxAuthority } from './decode-group-state-inbox-authority.ts';
import { toGroupStateMutationCommand } from './to-group-state-mutation-command.ts';

/** The most joins of one room that one transaction lets in, the running one included. */
const MAX_JOINS_PER_TRANSACTION = 16;
/** A join still unwritten after this many attempts runs alone, so no other join can use up the attempts it has left. */
const MAX_ATTEMPTS_WITH_COMPANIONS = 10;
/** How many waiting joins are read at once, so a batch leaves connections of the pool to the other commands. */
const MAX_CONCURRENT_READS = 4;

export namespace GroupJoinCompanions {
    export interface Dependencies {
        readonly mutationService: Pick<GroupStateMutationService, 'read'>;
        /** The claimed rows that wait, with the running row's exclusion key, for it to settle, oldest first. */
        readonly getAttemptsWaitingBehind: (running: ResourceInboxAttempt) => readonly ResourceInboxAttempt[];
        readonly nowEpochMs: () => number;
    }
}

/** The joins of a room this server has claimed that wait for the one that is running, which its transaction can take. */
export class GroupJoinCompanions {
    private readonly dependencies: GroupJoinCompanions.Dependencies;
    /** Claimed joins whose batch failed for a reason one of them may have given: each waits for its own attempt. */
    private readonly ownAttemptOnly = new WeakSet<ResourceEntry>();

    constructor(dependencies: GroupJoinCompanions.Dependencies) {
        this.dependencies = dependencies;
    }

    /**
     * Reads each waiting join for its own caller, which verifies that caller's session again. They end at the first
     * waiting command that is no join, which keeps the order of the room's commands. One that cannot be read is left out.
     */
    async read(running: ResourceInboxAttempt): Promise<readonly GroupJoinCompanionRead[]> {
        if (!this.canShareTransaction(running.entry)) {
            return [];
        }
        const joins = toJoinsInTurn(this.dependencies.getAttemptsWaitingBehind(running))
            .filter((entry) => this.canShareTransaction(entry))
            .slice(0, MAX_JOINS_PER_TRANSACTION - 1);
        const admission = new BoundedConcurrencyAdmission({ maxConcurrent: MAX_CONCURRENT_READS });
        const reads = await Promise.all(
            joins.map((entry) => admission.admit(() => this.readJoin(entry)).catch(() => undefined))
        );
        return reads.filter((read) => read !== undefined);
    }

    /**
     * The error the running join's attempt ends with. A lost compare-and-set says nothing about the companions, and the
     * next attempt reads them again. Any other failure may be one companion's own, so each of them then waits for its
     * own attempt, and a failure no attempt would retry becomes a retry of the running join, which may not have caused it.
     */
    toRunningJoinError(error: Error, companions: readonly GroupJoinCompanionComputed[]): Error {
        if (companions.length === 0 || classifyAppInboxError(error).code === 'runtime-state-write-conflict') {
            return error;
        }
        for (const { entry } of companions) {
            this.ownAttemptOnly.add(entry);
        }
        return classifyAppInboxError(error).kind === 'retryable' ? error : new GroupJoinBatchFailedError(error);
    }

    private canShareTransaction(entry: ResourceEntry): boolean {
        return entry.dequeueAudit.attempts <= MAX_ATTEMPTS_WITH_COMPANIONS && !this.ownAttemptOnly.has(entry);
    }

    private async readJoin(entry: ResourceEntry): Promise<GroupJoinCompanionRead> {
        const identity = validateAppInboxCommandIdentity(entry);
        if (!identity.valid || identity.command.type !== AppInboxType.GROUP_JOIN) {
            throw new TypeError('A waiting join must carry a readable join command');
        }
        decodeGroupStateAppInboxCommand(identity.command.type, identity.command.data);
        const command = toGroupStateMutationCommand(
            decodeGroupStateInboxAuthority(identity.command.authority),
            {
                attemptCount: entry.dequeueAudit.attempts,
                traceId: QueueMessageReader.decodeQueuedMessage(entry).id.traceId
            },
            this.dependencies.nowEpochMs()
        );
        return { entry, command, read: await this.dependencies.mutationService.read(command) };
    }
}

function toJoinsInTurn(waiting: readonly ResourceInboxAttempt[]): readonly ResourceEntry[] {
    const end = waiting.findIndex(({ entry }) => toCommandType(entry) !== AppInboxType.GROUP_JOIN);
    return waiting.slice(0, end < 0 ? undefined : end).map(({ entry }) => entry);
}

function toCommandType(entry: ResourceEntry): AppInboxType | undefined {
    const identity = validateAppInboxCommandIdentity(entry);
    return identity.valid ? identity.command.type : undefined;
}

/** Joins that no attempt would retry together, which each of them retries alone. */
class GroupJoinBatchFailedError extends Error {
    readonly code = 'app-inbox-transient';

    constructor(cause: Error) {
        super('Joins of one room could not be written together', { cause });
        this.name = 'GroupJoinBatchFailedError';
    }
}

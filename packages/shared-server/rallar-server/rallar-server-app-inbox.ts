import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { EntityStatus, type Key, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import type { PSqlSql, PSqlTransactionWrite } from '../postgres/p-sql-sql.ts';
import {
    AppInboxCommandIdentityError,
    validateAppInboxCommandIdentity
} from '../rallar-system/app-inbox/app-inbox-command-identity.ts';
import {
    AppInboxCommandTooLargeError,
    AppInboxIdempotencyConflictError,
    isAppInboxType,
    type AppInboxEnqueue,
    type AppInboxEnqueueInput,
    type AppInboxMessageContext
} from '../rallar-system/app-inbox/app-inbox-contracts.ts';
import { toTerminalAppInboxFailure, type AppInboxFailure } from '../rallar-system/app-inbox/app-inbox-failure.ts';
import type { AppInboxOptions } from '../rallar-system/app-inbox/app-inbox-options.ts';
import type {
    AppInboxEntryRepository,
    AppInboxResultRepository
} from '../rallar-system/app-inbox/app-inbox-persistence-ports.ts';
import { encodeAppInboxCommand } from '../rallar-system/app-inbox/app-inbox-registration-codecs.ts';
import type { AppInboxResultWaiter } from '../rallar-system/app-inbox/client/app-inbox-result-waiter.ts';
import {
    createAppInboxClientRuntime,
    type AppInboxClientRuntime
} from '../rallar-system/app-inbox/client/create-app-inbox-client-runtime.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion
} from '../rallar-system/app-inbox/handler/app-inbox-completion-computation.ts';
import {
    createAppInboxHandlerRuntime,
    type AppInboxHandlerRuntime
} from '../rallar-system/app-inbox/handler/app-inbox-handler-runtime.ts';
import {
    timeRallarAsync,
    type RallarTimingEventInput,
    type RallarTimingSink
} from '../rallar-system/observability/timing.ts';
import {
    computeMutationCommandDigest,
    decodeJsonWireText,
    encodeJsonWireValue,
    serializeCanonicalMutationCommand,
    type JsonWireValue
} from '../rallar-system/protocol/json-wire-identity.ts';

export namespace RallarServerAppInbox {
    export interface EntryRepository extends AppInboxEntryRepository {
        findByKey(key: Key): Promise<ResourceEntry | null | undefined>;
    }

    export interface Dependencies {
        readonly inboxQueueReader: InboxQueueReader;
        readonly resourceInboxRepository: EntryRepository;
        readonly resourceInboxResultsRepository: AppInboxResultRepository;
        readonly database: PSqlSql;
        /**
         * Announces queue rows this inbox made durable: the command row at admission, and the outbox rows of each
         * commit, whose owners otherwise answer from a remembered empty queue until their idle ceiling. Synchronous;
         * a failure propagates without rolling back what is already durable.
         */
        readonly wakeOwningQueue: () => void;
    }

    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly options: AppInboxOptions;
        readonly timing?: RallarTimingSink;
    }

    export interface Binding {
        readonly contextId: string;
        readonly resourceId: string;
    }

    /** A deadline lost during a write rolls the entire attempt back for a fresh delivery. */
    export interface ConditionalWrite {
        readonly validBeforeEpochMs: number | null;
        readonly write: PSqlTransactionWrite<void>;
        readonly timing: {
            readonly sink: RallarTimingSink | undefined;
            readonly event: RallarTimingEventInput;
        } | null;
    }

    /** Existing canonical application envelope; optional fields follow the persisted AppInbox wire contract. */
    export interface Envelope {
        readonly data: JsonWireValue;
        readonly authority?: JsonWireValue;
        readonly senderId?: string;
    }

    export interface Registration<Command, Result> {
        readonly type: `app:${string}:${string}`;
        /** Owns the canonical data/authority/sender representation, including cross-field binding validation. */
        readonly decodeEnvelope: (envelope: Envelope) => Command;
        readonly encodeEnvelope: (command: Command) => Envelope;
        readonly toBinding: (command: Command) => Binding;
        /** Logical caller semantics and authorization identity, independent of captured envelope facts. */
        readonly toLogicalCommand: (command: Command) => JsonWireValue;
        /**
         * Exactly once for the reservation winner. Bounded clock/ID capture and row construction only;
         * synchronous, no external I/O, scheduling, caller mutation or nested transactions.
         * External proposals must already be present in the command, computed after readReplay misses.
         */
        readonly materialize: (command: Command) => Command;
        readonly encodeResult: (result: Result) => JsonWireValue;
        /** Validates the exact stored result against the validated retained winner, including its captured facts. */
        readonly decodeResult: (value: JsonWireValue, command: Command) => Result;
        /** One delivery, one full read -> compute -> validate -> commit attempt. QueueBox owns retries. */
        readonly writeQueuedCommand: (command: Command, context: AppInboxMessageContext<Result>) => Promise<Result>;
    }

    /** The trace travels on the admitted envelope only; the retained command and its identity never carry it. */
    export interface EnqueueInput<Command> {
        readonly command: Command;
        readonly traceId: string;
    }

    /** Wait is bound to the actual validated retained winner; callers cannot supply or replace its command. */
    export interface Admission<Result> {
        wait(): Promise<Either<AppInboxFailure, Result>>;
    }

    /** Admission/idempotency policy failures are Left values; corrupt invariants and unexpected exceptions remain distinct. */
    export interface Operation<Command, Result> {
        /** Returns validated durable admission after waking its owning queue; execution is not awaited. */
        enqueue(input: EnqueueInput<Command>): Promise<Either<AppInboxFailure, Admission<Result>>>;
        /** Returns retained pending/completed admission immediately; only a validated miss permits proposal work. */
        readAdmission(command: Command): Promise<Either<AppInboxFailure, Admission<Result>> | undefined>;
        submit(input: EnqueueInput<Command>): Promise<Either<AppInboxFailure, Result>>;
        /** A validated miss permits external proposal work; concurrent misses may each compute a proposal. */
        readReplay(command: Command): Promise<Either<AppInboxFailure, Result> | undefined>;
    }
}

/** Application registration/admission policy over the existing AppInbox reservation, worker and transaction owners. */
export class RallarServerAppInbox {
    private readonly entries: RallarServerAppInbox.EntryRepository;
    private readonly wakeOwningQueue: () => void;
    private readonly client: AppInboxClientRuntime;
    private readonly handlers: AppInboxHandlerRuntime;
    private readonly activeContexts = new WeakSet<object>();
    private state: 'registering' | 'running' | 'stopped' = 'registering';

    constructor(dependencies: RallarServerAppInbox.Dependencies, config: RallarServerAppInbox.Config) {
        this.entries = dependencies.resourceInboxRepository;
        this.wakeOwningQueue = dependencies.wakeOwningQueue;
        const results: AppInboxResultRepository = {
            replace: (entry) => dependencies.resourceInboxResultsRepository.replace(entry),
            findByKey: (key) => readBoundResult(dependencies.resourceInboxResultsRepository, key)
        };
        this.client = createAppInboxClientRuntime({
            ...dependencies,
            ...config,
            resourceInboxResultsRepository: results,
            defaultTopicId: ''
        });
        this.handlers = createAppInboxHandlerRuntime({
            ...dependencies,
            ...config,
            resultRepository: results
        });
    }

    register<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>
    ): RallarServerAppInbox.Operation<Command, Result> {
        if (this.state !== 'registering') {
            throw new Error('Application AppInbox registration is sealed');
        }
        if (
            !registration.type.startsWith('app:') || !isAppInboxType(registration.type) || registration.type.length > 36
        ) {
            throw new TypeError('Application AppInbox operation must be a namespaced topic of at most 36 characters');
        }
        const registered = Object.freeze({ ...registration });
        this.handlers.registry.registerHandler({
            type: registered.type,
            decodeCommand: (data: JsonWireValue) => data,
            encodeResult: registered.encodeResult,
            writeQueuedCommand: (_data, context) => this.runRegisteredAttempt(registered, context)
        });
        return Object.freeze({
            enqueue: (input: RallarServerAppInbox.EnqueueInput<Command>) => this.enqueue(registered, input),
            readAdmission: (command: Command) => this.readAdmission(registered, command),
            submit: (input: RallarServerAppInbox.EnqueueInput<Command>) => this.submit(registered, input),
            readReplay: (command: Command) => this.readReplay(registered, command)
        });
    }

    /** Seals every local registration before the existing runtime starts its workers. */
    start(): void {
        if (this.state === 'stopped') {
            throw new Error('Application AppInbox is stopped');
        }
        this.handlers.registry.sealRegistrations();
        this.state = 'running';
    }

    /** Closes admission; existing runtime shutdown owns draining/stopping workers and closing persistence. */
    stop(): void {
        this.state = 'stopped';
    }

    /**
     * Encodes the exact result before entry; resolves only after domain writes and durable completion commit together,
     * and after the owning queue has been told of the rows that commit wrote.
     */
    async commit<Result>(
        context: AppInboxMessageContext<Result>,
        result: Result,
        mutation: PSqlTransactionWrite<void> | RallarServerAppInbox.ConditionalWrite
    ): Promise<Result> {
        if (!this.activeContexts.has(context)) {
            throw new TypeError('Application AppInbox commit requires its active registered attempt');
        }
        const { write, validBeforeEpochMs, timing }: RallarServerAppInbox.ConditionalWrite =
            typeof mutation === 'function'
                ? { write: mutation, validBeforeEpochMs: null, timing: null }
                : mutation;
        const completionInput = {
            ...this.handlers.transactionWriter.readCompletionFacts(context),
            validBeforeEpochMs,
            status: EntityStatus.COMPLETED,
            durableResult: encodeJsonWireValue(context.encodeResult(result), 'Application AppInbox result')
        } as const;
        const completion = computeAppInboxCompletion(completionInput);
        const issues = validateAppInboxCompletion(completionInput, completion);
        if (issues[0]) {
            throw issues[0].cause;
        }
        const persist = () => this.handlers.transactionWriter.writeComputedMutation(context, completion, write);
        if (timing) {
            await timeRallarAsync(timing.sink, timing.event, persist);
        }
        else {
            await persist();
        }
        this.wakeOwningQueue();
        return result;
    }

    private async runRegisteredAttempt<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>,
        context: AppInboxMessageContext<Result>
    ): Promise<Result> {
        const command = registration.decodeEnvelope(context.enqueue);
        const enqueue = toRegisteredEnqueue(registration, command);
        assertRegisteredEntry(registration, context.entry, enqueue);
        Object.freeze(context);
        this.activeContexts.add(context);
        try {
            const result = await registration.writeQueuedCommand(command, context);
            if (this.handlers.transactionWriter.read(context).state !== 'transaction-finalized') {
                throw new TypeError('Application AppInbox handler returned without committing its mutation');
            }
            return result;
        }
        finally {
            this.activeContexts.delete(context);
        }
    }

    private async submit<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>,
        input: RallarServerAppInbox.EnqueueInput<Command>
    ): Promise<Either<AppInboxFailure, Result>> {
        const admission = await this.enqueue(registration, input);
        return admission.left ? Either.ofLeft(admission.left) : await admission.right!.wait();
    }

    private async readReplay<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>,
        command: Command
    ): Promise<Either<AppInboxFailure, Result> | undefined> {
        const admission = await this.readAdmission(registration, command);
        if (!admission) {
            return undefined;
        }
        return admission.left ? Either.ofLeft(admission.left) : await admission.right!.wait();
    }

    private async enqueue<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>,
        input: RallarServerAppInbox.EnqueueInput<Command>
    ): Promise<Either<AppInboxFailure, RallarServerAppInbox.Admission<Result>>> {
        const admission = this.getAdmissionFailure();
        if (admission) {
            return Either.ofLeft(admission);
        }
        try {
            const received = toRegisteredEnqueue(registration, input.command);
            const retained = await this.readRetained(registration, received);
            if (retained) {
                this.wakeOwningQueue();
                return Either.ofRight(this.createAdmission(registration, { ...retained, traceId: input.traceId }));
            }
            const stopped = this.getAdmissionFailure();
            if (stopped) {
                return Either.ofLeft(stopped);
            }
            const placeholder = { ...received, traceId: input.traceId };
            const reservation = await this.client.reservationClient.reserveMaterializedEntry(placeholder, async () => {
                const decoded = registration.decodeEnvelope(received);
                const materialized = toRegisteredEnqueue(registration, registration.materialize(decoded));
                assertMatchingRegisteredCommand(registration, received, materialized);
                return materialized;
            });
            assertRegisteredEntry(registration, reservation.entry, received);
            this.wakeOwningQueue();
            return Either.ofRight(this.createAdmission(registration, reservation));
        }
        catch (error) {
            return Either.ofLeft(toRefusedCommandFailure(toError(error)));
        }
    }

    private async readAdmission<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>,
        command: Command
    ): Promise<Either<AppInboxFailure, RallarServerAppInbox.Admission<Result>> | undefined> {
        const admission = this.getAdmissionFailure();
        if (admission) {
            return Either.ofLeft(admission);
        }
        try {
            const retained = await this.readRetained(registration, toRegisteredEnqueue(registration, command));
            return retained ? Either.ofRight(this.createAdmission(registration, retained)) : undefined;
        }
        catch (error) {
            return Either.ofLeft(toRefusedCommandFailure(toError(error)));
        }
    }

    private createAdmission<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>,
        retained: AppInboxResultWaiter.Wait
    ): RallarServerAppInbox.Admission<Result> {
        const command = registration.decodeEnvelope(retained.enqueue);
        // Enqueue owns queue wakes. Subscribe then read: retained work may have completed before this wait begins.
        const observed = { enqueue: retained.enqueue, key: retained.key, traceId: retained.traceId, winner: false };
        return Object.freeze({
            wait: () =>
                this.client.resultWaiter.waitForResult(observed, (value) => registration.decodeResult(value, command))
        });
    }

    /** The wait names the retained message's trace, since a replay read brings none; an enqueue names its own. */
    private async readRetained<Command, Result>(
        registration: RallarServerAppInbox.Registration<Command, Result>,
        received: AppInboxEnqueue
    ): Promise<AppInboxResultWaiter.Wait | undefined> {
        const key = toRegisteredKey(received);
        const entry = await this.entries.findByKey(key);
        if (!entry) {
            return undefined;
        }
        const { traceId, ...enqueue } = assertRegisteredEntry(registration, entry, received);
        return { enqueue, key, traceId, winner: false };
    }

    private getAdmissionFailure(): AppInboxFailure | undefined {
        return this.state === 'running' ? undefined : toTerminalAppInboxFailure({
            code: 'app-inbox-lifecycle-rejected',
            status: 503,
            message: 'Application AppInbox is not accepting commands'
        });
    }
}

function toRegisteredEnqueue<Command, Result>(
    registration: RallarServerAppInbox.Registration<Command, Result>,
    command: Command
): AppInboxEnqueue {
    const encoded = registration.encodeEnvelope(command);
    const envelope: RallarServerAppInbox.Envelope = {
        data: detachWireValue(encoded.data),
        ...(encoded.authority === undefined ? {} : { authority: detachWireValue(encoded.authority) }),
        ...(encoded.senderId === undefined ? {} : { senderId: encoded.senderId })
    };
    if (envelope.senderId !== undefined && typeof envelope.senderId !== 'string') {
        throw new TypeError('Application AppInbox sender must be a string');
    }
    const decoded = registration.decodeEnvelope(envelope);
    const binding = registration.toBinding(decoded);
    for (const value of [binding.contextId, binding.resourceId]) {
        if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
            throw new TypeError('Application AppInbox scope and request keys must contain 1 to 128 characters');
        }
    }
    return {
        type: registration.type,
        topicId: registration.type,
        contextId: binding.contextId,
        resourceId: binding.resourceId,
        ...envelope
    };
}

function toRegisteredKey(enqueue: AppInboxEnqueue): Key {
    if (!enqueue.resourceId || !enqueue.topicId) {
        throw new AppInboxCommandIdentityError('corrupt');
    }
    return { topicId: enqueue.topicId, resourceId: enqueue.resourceId, contextId: enqueue.contextId };
}

function assertRegisteredEntry<Command, Result>(
    registration: RallarServerAppInbox.Registration<Command, Result>,
    entry: ResourceEntry,
    received: AppInboxEnqueue
): AppInboxEnqueueInput {
    const identity = validateAppInboxCommandIdentity(entry);
    const message = decodePersistedALMessage(entry.resource);
    if (!identity.valid || entry.typeId !== 'APP_INBOX') {
        throw new AppInboxCommandIdentityError('corrupt');
    }
    const stored = identity.command;
    let projected: AppInboxEnqueue;
    try {
        projected = toRegisteredEnqueue(registration, registration.decodeEnvelope(stored));
    }
    catch {
        throw new AppInboxCommandIdentityError('corrupt');
    }
    const key = toRegisteredKey(projected);
    const route = message.route;
    if (
        !sameKey(entry.key, key) || !sameKey(entry.key, toRegisteredKey(received)) ||
        stored.type !== registration.type || !sameKey(toRegisteredKey(stored), key) ||
        route?.topicId !== key.topicId || route.contextId !== key.contextId || route.resourceId !== key.resourceId ||
        serializeCanonicalMutationCommand(stored.authority ?? null) !==
            serializeCanonicalMutationCommand(projected.authority ?? null) ||
        serializeCanonicalMutationCommand(stored.data) !== serializeCanonicalMutationCommand(projected.data) ||
        stored.senderId !== projected.senderId
    ) {
        throw new AppInboxCommandIdentityError('corrupt');
    }
    assertMatchingRegisteredCommand(registration, received, projected);
    return { ...stored, traceId: message.id.traceId };
}

function assertMatchingRegisteredCommand<Command, Result>(
    registration: RallarServerAppInbox.Registration<Command, Result>,
    received: AppInboxEnqueue,
    existing: AppInboxEnqueue
): void {
    const receivedIdentity = {
        type: received.type,
        ...toRegisteredKey(received),
        logical: registration.toLogicalCommand(registration.decodeEnvelope(received))
    };
    const existingIdentity = {
        type: existing.type,
        ...toRegisteredKey(existing),
        logical: registration.toLogicalCommand(registration.decodeEnvelope(existing))
    };
    if (serializeCanonicalMutationCommand(receivedIdentity) !== serializeCanonicalMutationCommand(existingIdentity)) {
        throw new AppInboxIdempotencyConflictError(
            received.resourceId ?? '',
            computeMutationCommandDigest(existingIdentity),
            computeMutationCommandDigest(receivedIdentity)
        );
    }
}

function sameKey(left: Key, right: Key): boolean {
    return left.topicId === right.topicId && left.contextId === right.contextId && left.resourceId === right.resourceId;
}

async function readBoundResult(repository: AppInboxResultRepository, key: Key): Promise<ResourceEntry | undefined> {
    const result = await repository.findByKey(key);
    if (result && (!sameKey(result.key, key) || result.typeId !== 'APP_INBOX')) {
        throw new AppInboxCommandIdentityError('corrupt');
    }
    return result;
}

/** The answer to a command that is refused before it is stored; throws any other error again. */
function toRefusedCommandFailure(error: Error): AppInboxFailure {
    if (error instanceof AppInboxIdempotencyConflictError || error instanceof AppInboxCommandTooLargeError) {
        return toTerminalAppInboxFailure(error);
    }
    throw error;
}

function detachWireValue(value: JsonWireValue): JsonWireValue {
    return decodeJsonWireText(JSON.stringify(encodeAppInboxCommand(value, 'Application AppInbox command')));
}

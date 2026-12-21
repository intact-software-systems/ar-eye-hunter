import { requireEpoch, requireExactKeys, requireString } from '@shared/api/exact-object-decoding.ts';
import type {
    RuntimeStateGuardedBatchInsert,
    RuntimeStateGuardedBatchUpdate
} from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import type { JsonWireObject, JsonWireValue } from '../protocol/json-wire-identity.ts';

export type WsSessionHighWaterScope =
    | Readonly<{
        kind: 'client';
        applicationId: string;
        workspaceId: string;
        principalId: string;
        clientInstanceId: string;
    }>
    | Readonly<{
        kind: 'group';
        applicationId: string;
        workspaceId: string;
        principalId: string;
    }>;

export interface WsSessionHighWaterIdentity {
    readonly scope: WsSessionHighWaterScope;
    readonly sessionId: string;
}

export interface WsSessionGenerationFacts extends WsSessionHighWaterIdentity {
    readonly generationId: string;
    readonly generationStartedAtEpochMs: number;
}

export interface WsSessionGenerationCloseFacts extends WsSessionGenerationFacts {
    readonly disconnectedAtEpochMs: number;
    readonly reason: string;
    readonly expireAtEpochMs: number;
}

/** A session observed at an instant, on a WebSocket generation whose start is known, or `null` when it is not. */
export interface WsSessionObservation extends WsSessionHighWaterIdentity {
    readonly observedAtEpochMs: number;
    readonly generation: WsSessionGenerationStart | null;
}

export type WsSessionGenerationStart = Pick<WsSessionGenerationFacts, 'generationId' | 'generationStartedAtEpochMs'>;

export interface WsSessionGenerationGuardFacts extends WsSessionGenerationFacts {
    readonly expireAtEpochMs: number;
}

type WsSessionOpenGuardState = Readonly<
    WsSessionGenerationGuardFacts & {
        version: 3;
        status: 'open';
    }
>;

type WsSessionClosedHighWaterState = Readonly<
    WsSessionGenerationCloseFacts & {
        version: 3;
        status: 'closed';
    }
>;

export type WsSessionCloseHighWaterState =
    | WsSessionOpenGuardState
    | WsSessionClosedHighWaterState;

export interface WsSessionGenerationLifecycleRead {
    readonly identity: WsSessionHighWaterIdentity;
    readonly key: string;
    readonly revision: number | null;
    readonly persistedExpireAtEpochMs: number | null;
    readonly state: WsSessionCloseHighWaterState | null;
}

export const WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE = 'ws-session-close-high-water';

/**
 * The lifecycle row's conditional write, the one encoding both write paths execute: a guarded batch takes the
 * descriptor, and the standalone write binds the descriptor with its expiry already as a timestamp.
 */
export interface WsSessionGenerationLifecycleRow {
    readonly descriptor: RuntimeStateGuardedBatchInsert | RuntimeStateGuardedBatchUpdate;
    readonly expireAtIsoTimestamp: string;
}

type WsSessionGenerationLifecycleComputedValue = Readonly<{
    readonly key: string;
    readonly state: WsSessionCloseHighWaterState;
    readonly value: string;
}>;

export type WsSessionGenerationLifecycleComputed =
    & WsSessionGenerationLifecycleComputedValue
    & (
        | Readonly<{ outcome: 'none'; expectedRevision: number | null; row: null; }>
        | Readonly<{ outcome: 'insert'; expectedRevision: null; row: WsSessionGenerationLifecycleRow; }>
        | Readonly<{ outcome: 'update'; expectedRevision: number; row: WsSessionGenerationLifecycleRow; }>
    );

/** Orders generations by start, then id: negative when `left` is the older, zero only for the same generation. */
export function compareWsSessionGeneration(
    left: WsSessionGenerationStart,
    right: WsSessionGenerationStart
): number {
    return left.generationStartedAtEpochMs - right.generationStartedAtEpochMs ||
        left.generationId.localeCompare(right.generationId);
}

export function isWsSessionGenerationClosed(
    facts: WsSessionGenerationFacts,
    read: WsSessionGenerationLifecycleRead
): boolean {
    requireGenerationFacts(facts);
    requireLifecycleRead(facts, read);
    return read.state?.status === 'closed' && compareWsSessionGeneration(facts, read.state) <= 0;
}

/**
 * An observation of a generation that started after the closed one is not refused by its time: that generation never
 * closed. Without its start no generation is exempt, and an observation at or before the close is refused.
 */
export function isWsSessionObservedAtClosed(
    observation: WsSessionObservation,
    read: WsSessionGenerationLifecycleRead
): boolean {
    requireObservation(observation);
    requireLifecycleRead(observation, read);
    return read.state?.status === 'closed' &&
        observation.observedAtEpochMs <= read.state.disconnectedAtEpochMs &&
        (observation.generation === null || !isNewerGeneration(observation.generation, read.state));
}

/**
 * The generation the session's close row records as closed, named by id: that socket has closed whatever instant a
 * later command carries. An open guard, or a close row of another generation, records no close of it.
 */
export function isWsSessionGenerationRecordedClosed(
    generationId: string,
    read: WsSessionGenerationLifecycleRead
): boolean {
    requireString(generationId, 'WebSocket generation id');
    requireLifecycleRead(read.identity, read);
    return read.state?.status === 'closed' && read.state.generationId === generationId;
}

/**
 * A close always records over an open guard. Over a closed one, a close of the generation it already names is a no-op:
 * the first close's instant, reason and expiry stand. Between closes of two generations the newer generation's close is
 * kept, with the later of their expiries.
 */
export function computeWsSessionGenerationClosed(
    facts: WsSessionGenerationCloseFacts,
    read: WsSessionGenerationLifecycleRead
): WsSessionGenerationLifecycleComputed {
    requireCloseFacts(facts);
    requireLifecycleRead(facts, read);
    const incoming = toClosedHighWaterState(facts);
    if (!read.state) {
        return toComputed('insert', read, incoming);
    }
    if (read.state.status === 'open') {
        return toComputed('update', read, incoming);
    }
    if (read.state.generationId === facts.generationId) {
        return toComputed('none', read, read.state);
    }
    const selected = selectClosedHighWater(read.state, incoming);
    return sameHighWaterState(read.state, selected)
        ? toComputed('none', read, read.state)
        : toComputed('update', read, selected);
}

export function computeWsSessionConnectGuard(
    facts: WsSessionGenerationGuardFacts,
    read: WsSessionGenerationLifecycleRead
): WsSessionGenerationLifecycleComputed {
    requireGuardFacts(facts);
    requireLifecycleRead(facts, read);
    if (!read.state) {
        return toComputed('insert', read, toOpenGuardState(facts));
    }
    const expireAtEpochMs = Math.max(read.state.expireAtEpochMs, facts.expireAtEpochMs);
    const state = read.state.status === 'closed'
        ? { ...read.state, expireAtEpochMs }
        : toOpenGuardState(
            compareWsSessionGeneration(facts, read.state) >= 0
                ? { ...facts, expireAtEpochMs }
                : { ...read.state, expireAtEpochMs }
        );
    return toComputed('update', read, state);
}

export function validateWsSessionGenerationClosed(
    facts: WsSessionGenerationCloseFacts,
    read: WsSessionGenerationLifecycleRead,
    computed: WsSessionGenerationLifecycleComputed
): void {
    validateWsSessionGenerationLifecycleComputed(
        computeWsSessionGenerationClosed(facts, read),
        computed
    );
}

export function validateWsSessionConnectGuard(
    facts: WsSessionGenerationGuardFacts,
    read: WsSessionGenerationLifecycleRead,
    computed: WsSessionGenerationLifecycleComputed
): void {
    validateWsSessionGenerationLifecycleComputed(
        computeWsSessionConnectGuard(facts, read),
        computed
    );
}

const HIGH_WATER_FIELDS = [
    'version',
    'status',
    'scope',
    'sessionId',
    'generationId',
    'generationStartedAtEpochMs',
    'expireAtEpochMs'
];

/** SCRATCH: a row the order-value prototypes wrote keeps its order and closed ids beside main's exact fields. */
export function decodeWsSessionCloseHighWaterState(
    value: JsonWireValue,
    identity: WsSessionHighWaterIdentity
): WsSessionCloseHighWaterState {
    const { scratchOrder, scratchClosedIds, ...main } = requireJsonWireObject(
        value,
        'WebSocket session close high-water state'
    );
    const decoded = decodeMainWsSessionCloseHighWaterState(main, identity);
    return scratchOrder === undefined && scratchClosedIds === undefined
        ? decoded
        : { ...decoded, scratchOrder, scratchClosedIds } as unknown as WsSessionCloseHighWaterState;
}

function decodeMainWsSessionCloseHighWaterState(
    value: JsonWireValue,
    identity: WsSessionHighWaterIdentity
): WsSessionCloseHighWaterState {
    const state = requireJsonWireObject(value, 'WebSocket session close high-water state');
    if (state.version !== 3 || (state.status !== 'open' && state.status !== 'closed')) {
        throw invalidHighWaterState();
    }
    requireExactKeys(
        state,
        state.status === 'closed' ? [...HIGH_WATER_FIELDS, 'disconnectedAtEpochMs', 'reason'] : HIGH_WATER_FIELDS,
        'WebSocket session close high-water state'
    );
    const decodedIdentity = decodeHighWaterIdentity(state, identity);
    requireString(state.generationId, 'WebSocket generation id');
    const generationStartedAtEpochMs = decodeEpoch(
        state.generationStartedAtEpochMs,
        'WebSocket generation start'
    );
    const expireAtEpochMs = decodeEpoch(
        state.expireAtEpochMs,
        'WebSocket session high-water expiry'
    );
    const generation: WsSessionGenerationFacts = {
        ...decodedIdentity,
        generationId: state.generationId,
        generationStartedAtEpochMs
    };

    if (state.status === 'closed') {
        return decodeClosedHighWater(state, generation, expireAtEpochMs);
    }
    return decodeOpenHighWater(generation, expireAtEpochMs);
}

/** The row's own scope and session, which must be the identity it was read for. */
function decodeHighWaterIdentity(
    state: JsonWireObject,
    identity: WsSessionHighWaterIdentity
): WsSessionHighWaterIdentity {
    const scope = decodeWsSessionHighWaterScope(state.scope);
    requireString(state.sessionId, 'WebSocket session id');
    const decodedIdentity: WsSessionHighWaterIdentity = {
        scope,
        sessionId: state.sessionId
    };
    if (!sameIdentity(decodedIdentity, identity)) {
        throw invalidHighWaterState();
    }
    return decodedIdentity;
}

function decodeOpenHighWater(generation: WsSessionGenerationFacts, expireAtEpochMs: number): WsSessionOpenGuardState {
    const decoded: WsSessionOpenGuardState = {
        version: 3,
        status: 'open',
        ...generation,
        expireAtEpochMs
    };
    requireGuardFacts(decoded);
    return decoded;
}

export function toWsSessionLifecycleKey(identity: WsSessionHighWaterIdentity): string {
    requireIdentity(identity);
    const scope = identity.scope;
    const values = scope.kind === 'client'
        ? [
            scope.kind,
            scope.applicationId,
            scope.workspaceId,
            scope.principalId,
            scope.clientInstanceId,
            identity.sessionId
        ]
        : [scope.kind, scope.applicationId, scope.workspaceId, scope.principalId, identity.sessionId];
    return values.map(encodeURIComponent).join(':');
}

function decodeWsSessionHighWaterScope(value: JsonWireValue): WsSessionHighWaterScope {
    const scope = requireJsonWireObject(value, 'WebSocket session high-water scope');
    if (scope.kind !== 'client' && scope.kind !== 'group') {
        throw invalidHighWaterState();
    }
    requireExactKeys(
        scope,
        scope.kind === 'client'
            ? ['kind', 'applicationId', 'workspaceId', 'principalId', 'clientInstanceId']
            : ['kind', 'applicationId', 'workspaceId', 'principalId'],
        'WebSocket session high-water scope'
    );
    requireString(scope.applicationId, 'WebSocket session application id');
    requireString(scope.workspaceId, 'WebSocket session workspace id');
    requireString(scope.principalId, 'WebSocket session principal id');
    if (scope.kind === 'client') {
        requireString(scope.clientInstanceId, 'WebSocket session client instance id');
        return {
            kind: 'client',
            applicationId: scope.applicationId,
            workspaceId: scope.workspaceId,
            principalId: scope.principalId,
            clientInstanceId: scope.clientInstanceId
        };
    }
    return {
        kind: 'group',
        applicationId: scope.applicationId,
        workspaceId: scope.workspaceId,
        principalId: scope.principalId
    };
}

function selectClosedHighWater(
    current: WsSessionClosedHighWaterState,
    incoming: WsSessionClosedHighWaterState
): WsSessionClosedHighWaterState {
    const winner = compareWsSessionGeneration(incoming, current) > 0 ? incoming : current;
    const expireAtEpochMs = Math.max(current.expireAtEpochMs, incoming.expireAtEpochMs);
    return expireAtEpochMs === winner.expireAtEpochMs ? winner : { ...winner, expireAtEpochMs };
}

function isNewerGeneration(
    left: WsSessionGenerationStart,
    right: WsSessionGenerationStart
): boolean {
    return left.generationId !== right.generationId && compareWsSessionGeneration(left, right) > 0;
}

/** SCRATCH: the order-value prototypes encode their rows as main does. */
export function toScratchLifecycleComputed(
    outcome: WsSessionGenerationLifecycleComputed['outcome'],
    read: WsSessionGenerationLifecycleRead,
    state: WsSessionCloseHighWaterState
): WsSessionGenerationLifecycleComputed {
    return toComputed(outcome, read, state);
}

function toComputed(
    outcome: WsSessionGenerationLifecycleComputed['outcome'],
    read: WsSessionGenerationLifecycleRead,
    state: WsSessionCloseHighWaterState
): WsSessionGenerationLifecycleComputed {
    const value = {
        key: read.key,
        state,
        value: JSON.stringify(state)
    };
    if (outcome === 'insert') {
        return { ...value, outcome, expectedRevision: null, row: toLifecycleRow(value, { operation: 'insert' }) };
    }
    if (outcome === 'update') {
        if (read.revision === null) {
            throw new TypeError('WebSocket session close high-water update revision is missing');
        }
        const expectedRevision = read.revision;
        return {
            ...value,
            outcome,
            expectedRevision,
            row: toLifecycleRow(value, { operation: 'update', expectedRevision })
        };
    }
    return { ...value, outcome, expectedRevision: read.revision, row: null };
}

function toLifecycleRow(
    value: WsSessionGenerationLifecycleComputedValue,
    guard: Readonly<{ operation: 'insert'; }> | Readonly<{ operation: 'update'; expectedRevision: number; }>
): WsSessionGenerationLifecycleRow {
    return {
        descriptor: {
            ...guard,
            namespace: WS_SESSION_CLOSE_HIGH_WATER_NAMESPACE,
            key: value.key,
            value: value.value,
            expireAtTimestamp: value.state.expireAtEpochMs
        },
        expireAtIsoTimestamp: new Date(value.state.expireAtEpochMs).toISOString()
    };
}

function validateWsSessionGenerationLifecycleComputed(
    expected: WsSessionGenerationLifecycleComputed,
    computed: WsSessionGenerationLifecycleComputed
): void {
    const projectionIssue = validateComputedProjection(expected, computed, 'computed')[0];
    if (projectionIssue !== undefined) {
        throw new TypeError('WebSocket session lifecycle computed result differs');
    }
}

function toClosedHighWaterState(
    facts: WsSessionGenerationCloseFacts
): WsSessionClosedHighWaterState {
    return { version: 3, status: 'closed', ...facts };
}

function toOpenGuardState(
    facts: WsSessionGenerationGuardFacts
): WsSessionOpenGuardState {
    return { version: 3, status: 'open', ...facts };
}

function requireLifecycleRead(
    identity: WsSessionHighWaterIdentity,
    read: WsSessionGenerationLifecycleRead
): void {
    requireIdentity(identity);
    if (
        read.key !== toWsSessionLifecycleKey(identity) ||
        !sameIdentity(read.identity, identity) ||
        (read.revision === null) !== (read.state === null) ||
        (read.persistedExpireAtEpochMs === null) !== (read.state === null)
    ) {
        throw new TypeError('WebSocket session close high-water read is invalid');
    }
}

function requireGenerationFacts(facts: WsSessionGenerationFacts): void {
    requireIdentity(facts);
    requireString(facts.generationId, 'WebSocket generation id');
    requireEpoch(facts.generationStartedAtEpochMs, 'WebSocket generation start');
}

function requireObservation(observation: WsSessionObservation): void {
    requireIdentity(observation);
    requireEpoch(observation.observedAtEpochMs, 'WebSocket session observation');
    if (observation.generation !== null) {
        requireString(observation.generation.generationId, 'WebSocket generation id');
        requireEpoch(observation.generation.generationStartedAtEpochMs, 'WebSocket generation start');
    }
}

function requireGuardFacts(facts: WsSessionGenerationGuardFacts): void {
    requireGenerationFacts(facts);
    requireEpoch(facts.expireAtEpochMs, 'WebSocket session guard expiry');
    if (facts.expireAtEpochMs < facts.generationStartedAtEpochMs) {
        throw new TypeError('WebSocket session guard facts are invalid');
    }
}

function requireCloseFacts(facts: WsSessionGenerationCloseFacts): void {
    requireGenerationFacts(facts);
    requireEpoch(facts.disconnectedAtEpochMs, 'WebSocket disconnect');
    requireEpoch(facts.expireAtEpochMs, 'WebSocket close high-water expiry');
    requireString(facts.reason, 'WebSocket disconnect reason');
    if (
        facts.disconnectedAtEpochMs < facts.generationStartedAtEpochMs ||
        facts.expireAtEpochMs < facts.disconnectedAtEpochMs
    ) {
        throw new TypeError('WebSocket session close facts are invalid');
    }
}

function requireIdentity(identity: WsSessionHighWaterIdentity): void {
    requireString(identity.sessionId, 'WebSocket session id');
    requireString(identity.scope.applicationId, 'WebSocket session application id');
    requireString(identity.scope.workspaceId, 'WebSocket session workspace id');
    requireString(identity.scope.principalId, 'WebSocket session principal id');
    if (identity.scope.kind === 'client') {
        requireString(identity.scope.clientInstanceId, 'WebSocket session client instance id');
    }
}

function sameIdentity(
    left: WsSessionHighWaterIdentity,
    right: WsSessionHighWaterIdentity
): boolean {
    return toWsSessionLifecycleKey(left) === toWsSessionLifecycleKey(right);
}

function sameHighWaterState(
    left: WsSessionCloseHighWaterState,
    right: WsSessionCloseHighWaterState
): boolean {
    return JSON.stringify(left) === JSON.stringify(right);
}

function invalidHighWaterState(): TypeError {
    return new TypeError('WebSocket session close high-water state is invalid');
}

function decodeEpoch(value: JsonWireValue, label: string): number {
    requireEpoch(value, label);
    return value as number;
}

function requireJsonWireObject(value: JsonWireValue, label: string): JsonWireObject {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError(`${label} must be an exact object`);
    }
    return value as JsonWireObject;
}

function decodeClosedHighWater(
    state: JsonWireObject,
    generation: WsSessionGenerationFacts,
    expireAtEpochMs: number
): WsSessionClosedHighWaterState {
    const disconnectedAtEpochMs = decodeEpoch(
        state.disconnectedAtEpochMs,
        'WebSocket disconnect'
    );
    requireString(state.reason, 'WebSocket disconnect reason');
    const decoded: WsSessionClosedHighWaterState = {
        version: 3,
        status: 'closed',
        ...generation,
        disconnectedAtEpochMs,
        reason: state.reason,
        expireAtEpochMs
    };
    requireCloseFacts(decoded);
    return decoded;
}

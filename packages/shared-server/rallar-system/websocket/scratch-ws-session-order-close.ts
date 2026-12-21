// SCRATCH evidence, never merged: the client close-guard row ordered by an order value instead of a clock.
//
// The one row keeps its one current generation (open guard or closed), now with that generation's order value, plus a
// bounded list of generation ids closed without an order value it could compare ("closed ids").
// - A connect of generation g with order o is refused when g is a closed id, when the row's closed generation is g,
//   or when the row's closed generation has an order above o (a newer generation already closed).
// - A connect guard over an open row takes g only when o is above the open generation's order; over a closed row it
//   keeps the close, as main does.
// - A close of the row's own generation closes it. A close with an order above the row's replaces the row; the
//   replaced generation joins the closed ids only when it had no order. Any other close (older, or without an order)
//   leaves the row and adds its id to the closed ids.
import {
    toScratchLifecycleComputed,
    type WsSessionCloseHighWaterState,
    type WsSessionGenerationCloseFacts,
    type WsSessionGenerationGuardFacts,
    type WsSessionGenerationLifecycleComputed,
    type WsSessionGenerationLifecycleRead
} from './ws-session-generation-computation.ts';

export interface ScratchClosedId {
    readonly generationId: string;
    readonly expireAtEpochMs: number;
}

export type ScratchOrderedState = WsSessionCloseHighWaterState & {
    readonly scratchOrder: number | null;
    readonly scratchClosedIds: readonly ScratchClosedId[];
};

/** At most this many ids closed without an order value stay in the row; the soonest to expire leave first. */
export const SCRATCH_CLOSED_ID_LIMIT = 16;

export function isScratchOrderedConnectClosed(
    generationId: string,
    order: number,
    read: WsSessionGenerationLifecycleRead
): boolean {
    const state = toOrderedState(read.state);
    if (state === null) {
        return false;
    }
    if (state.scratchClosedIds.some((closed) => closed.generationId === generationId)) {
        return true;
    }
    return state.status === 'closed' &&
        (state.generationId === generationId || (state.scratchOrder !== null && state.scratchOrder > order));
}

export function computeScratchOrderedConnectGuard(
    facts: WsSessionGenerationGuardFacts,
    order: number,
    read: WsSessionGenerationLifecycleRead
): WsSessionGenerationLifecycleComputed {
    const state = toOrderedState(read.state);
    if (state === null) {
        return toScratchLifecycleComputed('insert', read, openState(facts, order, []));
    }
    const expireAtEpochMs = Math.max(state.expireAtEpochMs, facts.expireAtEpochMs);
    if (state.status === 'closed' || (state.scratchOrder !== null && state.scratchOrder >= order)) {
        return toScratchLifecycleComputed('update', read, { ...state, expireAtEpochMs });
    }
    return toScratchLifecycleComputed(
        'update',
        read,
        openState({ ...facts, expireAtEpochMs }, order, state.scratchClosedIds)
    );
}

export function computeScratchOrderedClosed(
    facts: WsSessionGenerationCloseFacts,
    order: number | null,
    read: WsSessionGenerationLifecycleRead
): WsSessionGenerationLifecycleComputed {
    const state = toOrderedState(read.state);
    if (state === null) {
        return toScratchLifecycleComputed('insert', read, closedState(facts, order, []));
    }
    const closedIds = state.scratchClosedIds.filter((closed) => closed.expireAtEpochMs > facts.disconnectedAtEpochMs);
    const expireAtEpochMs = Math.max(state.expireAtEpochMs, facts.expireAtEpochMs);
    if (state.generationId === facts.generationId) {
        return state.status === 'closed'
            ? toScratchLifecycleComputed('none', read, state)
            : toScratchLifecycleComputed(
                'update',
                read,
                closedState({ ...facts, expireAtEpochMs }, order ?? state.scratchOrder, closedIds)
            );
    }
    if (order !== null && (state.scratchOrder === null || order > state.scratchOrder)) {
        const replaced = state.scratchOrder === null
            ? withClosedId(closedIds, { generationId: state.generationId, expireAtEpochMs: state.expireAtEpochMs })
            : closedIds;
        return toScratchLifecycleComputed('update', read, closedState({ ...facts, expireAtEpochMs }, order, replaced));
    }
    if (closedIds.some((closed) => closed.generationId === facts.generationId)) {
        return toScratchLifecycleComputed('none', read, state);
    }
    const kept: ScratchOrderedState = {
        ...state,
        expireAtEpochMs,
        scratchClosedIds: withClosedId(closedIds, {
            generationId: facts.generationId,
            expireAtEpochMs: facts.expireAtEpochMs
        })
    };
    return toScratchLifecycleComputed('update', read, kept);
}

function withClosedId(closedIds: readonly ScratchClosedId[], added: ScratchClosedId): readonly ScratchClosedId[] {
    return [...closedIds, added]
        .sort((left, right) => right.expireAtEpochMs - left.expireAtEpochMs)
        .slice(0, SCRATCH_CLOSED_ID_LIMIT);
}

function openState(
    facts: WsSessionGenerationGuardFacts,
    order: number,
    closedIds: readonly ScratchClosedId[]
): ScratchOrderedState {
    return {
        version: 3,
        status: 'open',
        scope: facts.scope,
        sessionId: facts.sessionId,
        generationId: facts.generationId,
        generationStartedAtEpochMs: facts.generationStartedAtEpochMs,
        expireAtEpochMs: facts.expireAtEpochMs,
        scratchOrder: order,
        scratchClosedIds: closedIds
    };
}

function closedState(
    facts: WsSessionGenerationCloseFacts,
    order: number | null,
    closedIds: readonly ScratchClosedId[]
): ScratchOrderedState {
    return {
        version: 3,
        status: 'closed',
        scope: facts.scope,
        sessionId: facts.sessionId,
        generationId: facts.generationId,
        generationStartedAtEpochMs: facts.generationStartedAtEpochMs,
        disconnectedAtEpochMs: facts.disconnectedAtEpochMs,
        reason: facts.reason,
        expireAtEpochMs: facts.expireAtEpochMs,
        scratchOrder: order,
        scratchClosedIds: closedIds
    };
}

export function toOrderedState(state: WsSessionCloseHighWaterState | null): ScratchOrderedState | null {
    if (state === null) {
        return null;
    }
    const ordered = state as Partial<ScratchOrderedState>;
    return { ...state, scratchOrder: ordered.scratchOrder ?? null, scratchClosedIds: ordered.scratchClosedIds ?? [] };
}

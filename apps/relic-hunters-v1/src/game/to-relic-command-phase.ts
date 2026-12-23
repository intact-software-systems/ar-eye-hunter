import type {
    RelicHuntersRuntimePhase
} from './relic-hunters-runtime.ts';
import type { RelicRuntimeDiagnostics } from './relic-runtime-diagnostics.ts';

import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import { RelicCommandRefusedError } from './api.ts';
import type { RelicCommandDraft } from './runtime/relic-command-draft.ts';
import type { RelicWsCommandDelivery } from './send-relic-ws-command.ts';

export type RelicCommandOutcome =
    | { readonly transport: 'ws'; readonly delivery: RelicWsCommandDelivery; }
    | {
        readonly transport: 'rest';
        readonly operation: 'command' | 'reset';
        readonly snapshot: RelicPublicSnapshot | undefined;
    };

export interface RelicCommandPhase {
    readonly phase: RelicHuntersRuntimePhase;
    readonly patch: Partial<RelicRuntimeDiagnostics>;
    /** The text the hunter sees; undefined when the command landed. */
    readonly error: string | undefined;
}

/**
 * What the UI shows after a command: a WS receipt says the server admitted it, and the applied snapshot arrives on the
 * snapshot channel (D57 as applied); a REST reply carries its snapshot. A rule error the server met is not shown
 * after a WS command until a reply channel exists — the stated regression (D72).
 */
export function toRelicCommandPhase(
    outcome: RelicCommandOutcome,
    snapshotReady: boolean
): RelicCommandPhase {
    if (outcome.transport === 'rest') {
        return {
            phase: snapshotReady ? 'ready' : 'degraded',
            patch: {
                snapshotReady,
                commandTransport: 'rest',
                lastCommandDelivery: undefined,
                lastError: outcome.snapshot ? undefined : `No relic snapshot returned for ${outcome.operation}.`
            },
            error: undefined
        };
    }
    const { state, reason, unanswered } = outcome.delivery;
    const unconfirmedText = 'The server did not confirm the command';
    const unconfirmed = `${unconfirmedText} (${state})`;
    const failure = state === 'acknowledged'
        ? undefined
        : reason === undefined
        ? `${unconfirmed}.`
        : `${unconfirmed}: ${reason}`;
    return {
        phase: failure === undefined && snapshotReady ? 'ready' : 'degraded',
        patch: {
            snapshotReady,
            commandTransport: 'ws',
            lastCommandDelivery: state,
            lastError: failure
        },
        error: failure !== undefined && unanswered
            ? `${unconfirmedText}. If the game is being updated, wait a minute, then reload the page.`
            : failure
    };
}

/** What the UI shows after a command that ended in an error; a rule's refusal came over a working connection. */
export function toFailedRelicCommandPhase(
    kind: RelicCommandDraft['kind'],
    error: Error,
    snapshot: RelicPublicSnapshot | undefined
): RelicCommandPhase {
    if (
        kind === 'continue-review' && error.message.includes('There is no review to continue') &&
        snapshot?.phase !== 'review'
    ) {
        return { phase: 'ready', patch: { snapshotReady: !!snapshot, lastError: undefined }, error: undefined };
    }
    const refusedByRules = error instanceof RelicCommandRefusedError && error.code === 'rule-refused';
    return {
        phase: refusedByRules && snapshot ? 'ready' : 'degraded',
        patch: { lastError: error.message },
        error: error.message
    };
}

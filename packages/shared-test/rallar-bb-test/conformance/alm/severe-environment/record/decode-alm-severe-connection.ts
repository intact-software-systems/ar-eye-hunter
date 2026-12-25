import { Either } from '@shared/resilience/Either.ts';

import { decodeNonBlankText, decodeRecord } from '../../../../runtime/decode-runtime-result-values.ts';
import type {
    AlmSevereDisconnection,
    AlmSeverePlayerRecord,
    AlmSevereReturn,
    AlmSevereTimeSpan
} from '../measures/alm-severe-run-record.ts';
import { ALM_SEVERE_REJOIN_TOPIC_PREFIX, type AlmSeverePageEvent } from './decode-alm-severe-page-events.ts';

export interface DecodeAlmSevereConnectionInput {
    readonly playerId: string;
    /** The player's page, in the order it logged them. */
    readonly events: readonly AlmSeverePageEvent[];
    /** The end of the record, where an interval still open ends. */
    readonly recordEndsAtEpochMs: number;
}

export interface AlmSevereConnection extends Pick<AlmSeverePlayerRecord, 'connected' | 'disconnections'> {
    /** The one session the page kept through every connection, which names it to the other players and to the API. */
    readonly sessionId: string;
}

/** The state of the connection from one lifecycle event of the page to the next. */
interface ConnectionState {
    readonly atEpochMs: number;
    readonly connected: boolean;
    readonly reason: string;
}

const WS_LIFECYCLE_TOPIC = 'rallar.browser.ws.lifecycle';

/**
 * A page is connected while its last lifecycle event states an open socket and a connect that completed: the page ends
 * that connect, with an event, when its server clock ends. Each gap between two connections is one disconnection, with
 * the steps of the way back that fall in it. The left names what the page's events do not settle.
 */
export function decodeAlmSevereConnection(
    { playerId, events, recordEndsAtEpochMs }: DecodeAlmSevereConnectionInput
): Either<readonly string[], AlmSevereConnection> {
    const recorded = events.filter(({ atEpochMs }) => atEpochMs < recordEndsAtEpochMs);
    const lifecycle = recorded.filter(({ topic }) => topic === WS_LIFECYCLE_TOPIC);
    const sessionIds = new Set(
        lifecycle.flatMap(({ data }) => decodeNonBlankText(decodeRecord(data.status).sessionId) ?? [])
    );
    const changes = toChanges(lifecycle.map(toConnectionState));
    const firstConnect = changes.findIndex(({ connected }) => connected);
    const [sessionId] = sessionIds;
    if (sessionIds.size !== 1 || firstConnect === -1) {
        return Either.ofLeft([
            ...(sessionIds.size === 1 ? [] : [
                `the page of ${playerId} had ${sessionIds.size} sessions, so its messages cannot be told as one player's`
            ]),
            ...(firstConnect === -1 ? [`the page of ${playerId} never connected`] : [])
        ]);
    }
    const spans = changes.slice(firstConnect).map((change, index, all) => ({
        ...change,
        startsAtEpochMs: change.atEpochMs,
        endsAtEpochMs: all[index + 1]?.atEpochMs ?? recordEndsAtEpochMs
    }));
    const steps = recorded.filter(({ topic }) => topic.startsWith(ALM_SEVERE_REJOIN_TOPIC_PREFIX));
    const disconnections = spans.filter(({ connected }) => !connected).map((gap) =>
        toDisconnection(gap, gap.endsAtEpochMs < recordEndsAtEpochMs, steps)
    );
    return Either.ofRight({
        sessionId,
        connected: spans.filter(({ connected }) => connected)
            .map(({ startsAtEpochMs, endsAtEpochMs }) => ({ startsAtEpochMs, endsAtEpochMs })),
        disconnections
    });
}

function toConnectionState({ atEpochMs, data }: AlmSeverePageEvent): ConnectionState {
    const { isOpen, connectState } = decodeRecord(data.status);
    const reason = decodeNonBlankText(data.reason);
    return {
        atEpochMs,
        connected: isOpen === true && connectState === 'connected',
        reason: reason ?? `socket ${String(data.kind)}${data.code === undefined ? '' : ` ${String(data.code)}`}`
    };
}

/** The states that differ from the one before them. */
function toChanges(states: readonly ConnectionState[]): readonly ConnectionState[] {
    return states.filter(({ connected }, index) => index === 0 || connected !== states[index - 1].connected);
}

function toDisconnection(
    gap: AlmSevereTimeSpan & Pick<ConnectionState, 'reason'>,
    cameBack: boolean,
    steps: readonly AlmSeverePageEvent[]
): AlmSevereDisconnection {
    // The page states its own `connected` step just after the lifecycle event that ends the gap.
    const followingSteps = steps.filter(({ atEpochMs }) => atEpochMs >= gap.startsAtEpochMs);
    const within = followingSteps.filter(({ atEpochMs }) => atEpochMs <= gap.endsAtEpochMs);
    const findStep = (candidates: readonly AlmSeverePageEvent[], step: string): AlmSeverePageEvent | undefined =>
        candidates.find(({ topic }) => topic === `${ALM_SEVERE_REJOIN_TOPIC_PREFIX}${step}`);
    const triggeredAtEpochMs = findStep(within, 'resume_requested')?.atEpochMs;
    const connectedBy = within.length === 0
        ? undefined
        : decodeNonBlankText(findStep(followingSteps, 'connected')?.data.connectedBy);
    return {
        atEpochMs: gap.startsAtEpochMs,
        reason: gap.reason,
        // The attempts a trigger starts are the player's, not the page's own.
        attempts:
            within.filter(({ topic, atEpochMs }) =>
                topic === `${ALM_SEVERE_REJOIN_TOPIC_PREFIX}attempt_started` &&
                atEpochMs < (triggeredAtEpochMs ?? Infinity)
            ).length,
        gaveUpAtEpochMs: findStep(within, 'gave_up')?.atEpochMs,
        triggeredAtEpochMs,
        back: cameBack
            ? { atEpochMs: gap.endsAtEpochMs, by: resolveReturn(connectedBy, triggeredAtEpochMs !== undefined) }
            : undefined
    };
}

/** A socket that opened again by itself is no step of the way back, so nothing else brought the page back. */
function resolveReturn(connectedBy: string | undefined, triggered: boolean): AlmSevereReturn['by'] {
    if (connectedBy === 'operation') {
        return 'send';
    }
    return triggered ? 'trigger' : 'itself';
}

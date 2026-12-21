import { requireEpoch, requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { Try, type Either } from '@shared/resilience/Either.ts';

/** One line the measurement preload of an API process appends, timed by that process's own clock. */
export type ReconnectProcessEvent =
    | Readonly<{ kind: 'renewal-answered'; atEpochMs: number; sentAtEpochMs: number; leaseExpiresAtEpochMs: number; }>
    | Readonly<{ kind: 'renewal-failed'; atEpochMs: number; sentAtEpochMs: number; outcome: string; }>
    | Readonly<{ kind: 'renewal-sent' | 'renewal-held' | 'health-shutdown'; atEpochMs: number; }>
    | Readonly<{ kind: 'socket-open' | 'socket-close'; atEpochMs: number; sessionId: string; }>;

export function decodeReconnectProcessEvent(line: string): Either<Error, ReconnectProcessEvent> {
    return Try.compute(() => decodeReconnectProcessEventValue(JSON.parse(line)));
}

function decodeReconnectProcessEventValue(json: unknown): ReconnectProcessEvent {
    const value = requireRecord(json, 'reconnect process event');
    const { kind, atEpochMs } = value;
    requireEpoch(atEpochMs, 'reconnect process event time');
    switch (kind) {
        case 'renewal-answered': {
            requireExactKeys(value, ['kind', 'atEpochMs', 'sentAtEpochMs', 'leaseExpiresAtEpochMs'], 'renewal');
            const { sentAtEpochMs, leaseExpiresAtEpochMs } = value;
            requireEpoch(sentAtEpochMs, 'renewal send time');
            requireEpoch(leaseExpiresAtEpochMs, 'renewal lease expiry');
            return { kind, atEpochMs, sentAtEpochMs, leaseExpiresAtEpochMs };
        }
        case 'renewal-failed': {
            requireExactKeys(value, ['kind', 'atEpochMs', 'sentAtEpochMs', 'outcome'], 'failed renewal');
            const { sentAtEpochMs, outcome } = value;
            requireEpoch(sentAtEpochMs, 'failed renewal send time');
            requireString(outcome, 'failed renewal outcome');
            return { kind, atEpochMs, sentAtEpochMs, outcome };
        }
        case 'renewal-sent':
        case 'renewal-held':
        case 'health-shutdown':
            requireExactKeys(value, ['kind', 'atEpochMs'], kind);
            return { kind, atEpochMs };
        case 'socket-open':
        case 'socket-close': {
            requireExactKeys(value, ['kind', 'atEpochMs', 'sessionId'], kind);
            const { sessionId } = value;
            requireString(sessionId, 'socket session');
            return { kind, atEpochMs, sessionId };
        }
        default:
            throw new TypeError(`Unknown reconnect process event kind ${String(kind)}`);
    }
}

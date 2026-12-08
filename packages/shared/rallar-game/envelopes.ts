import { isApiJsonObject, type ApiJsonObject } from '../api/api-json-value.ts';
import { Either } from '../resilience/Either.ts';
import type {
    RallarGameAuthorityEnvelope,
    RallarGameAuthorityEnvelopeCreateInput,
    RallarGameAuthorityEnvelopeDecodeIssue,
    RallarGameAuthorityEnvelopeHeader,
    RallarGameAuthorityEnvelopeKind,
    RallarGameAuthorityEnvelopeRejectReason,
    RallarGameAuthorityKind,
    RallarGameAuthorityRef,
    RallarGameAuthoritySequenceAcceptConstraints,
    RallarGameAuthoritySequenceAcceptResult,
    RallarGameAuthoritySequenceTracker
} from './types.ts';

const RALLAR_GAME_AUTHORITY_ENVELOPE_KINDS = new Set<RallarGameAuthorityEnvelopeKind>([
    'command',
    'command-result',
    'event',
    'snapshot',
    'sync-request',
    'presence'
]);

const RALLAR_GAME_AUTHORITY_KINDS = new Set<RallarGameAuthorityKind>([
    'server',
    'browser-director'
]);

export function createRallarGameAuthorityEnvelope<T>(
    input: RallarGameAuthorityEnvelopeCreateInput<T>
): RallarGameAuthorityEnvelope<T> {
    return {
        protocol: input.protocol,
        kind: input.kind,
        roomId: input.roomId,
        senderId: input.senderId,
        seq: input.seq,
        sentAtEpochMs: input.sentAtEpochMs ?? Date.now(),
        authority: input.authority,
        payload: input.payload
    };
}

/**
 * Checks an envelope's header against `protocol` and requires a payload. The payload keeps the type the input
 * already had; deciding what it holds is the receiver's (the server's `decodeCommand`, the client's listeners).
 */
export function decodeRallarGameAuthorityEnvelope<TValue>(
    value: TValue,
    protocol: string
): Either<RallarGameAuthorityEnvelopeDecodeIssue, TValue & RallarGameAuthorityEnvelopeHeader> {
    if (!isApiJsonObject(value)) {
        return Either.ofLeft('not-an-object');
    }

    const issue = findRallarGameAuthorityEnvelopeIssue(value, protocol);
    return issue === undefined
        ? Either.ofRight(value as TValue & RallarGameAuthorityEnvelopeHeader)
        : Either.ofLeft(issue);
}

export function createRallarGameAuthoritySequenceTracker(): RallarGameAuthoritySequenceTracker {
    const lastSeqByKey = new Map<string, number>();

    return {
        accept<T>(
            envelope: RallarGameAuthorityEnvelope<T>,
            constraints: RallarGameAuthoritySequenceAcceptConstraints = {}
        ): RallarGameAuthoritySequenceAcceptResult<T> {
            const rejected = rejectByConstraints(envelope, constraints);
            if (rejected) {
                return {
                    accepted: false,
                    reason: rejected,
                    envelope
                };
            }

            const key = sequenceKey(envelope);
            const previous = lastSeqByKey.get(key);
            if (previous !== undefined) {
                if (envelope.seq === previous) {
                    return {
                        accepted: false,
                        reason: 'duplicate-sequence',
                        envelope
                    };
                }

                if (envelope.seq < previous) {
                    return {
                        accepted: false,
                        reason: 'stale-sequence',
                        envelope
                    };
                }
            }

            lastSeqByKey.set(key, envelope.seq);
            return { accepted: true, envelope };
        },
        reset(): void {
            lastSeqByKey.clear();
        }
    };
}

function findRallarGameAuthorityEnvelopeIssue(
    envelope: ApiJsonObject,
    protocol: string
): RallarGameAuthorityEnvelopeDecodeIssue | undefined {
    if (envelope.protocol !== protocol) {
        return 'wrong-protocol';
    }
    if (
        typeof envelope.kind !== 'string' ||
        !RALLAR_GAME_AUTHORITY_ENVELOPE_KINDS.has(envelope.kind as RallarGameAuthorityEnvelopeKind)
    ) {
        return 'unknown-kind';
    }
    if (typeof envelope.roomId !== 'string' || envelope.roomId.length === 0) {
        return 'invalid-room-id';
    }
    if (typeof envelope.senderId !== 'string' || envelope.senderId.length === 0) {
        return 'invalid-sender-id';
    }
    if (typeof envelope.seq !== 'number' || !Number.isSafeInteger(envelope.seq) || envelope.seq < 0) {
        return 'invalid-seq';
    }
    if (typeof envelope.sentAtEpochMs !== 'number' || !Number.isFinite(envelope.sentAtEpochMs)) {
        return 'invalid-sent-at';
    }
    if (!isRallarGameAuthorityRef(envelope.authority)) {
        return 'invalid-authority';
    }
    return 'payload' in envelope ? undefined : 'missing-payload';
}

function isRallarGameAuthorityRef(value: unknown): value is RallarGameAuthorityRef {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return false;
    }

    const authority = value as Partial<RallarGameAuthorityRef>;
    return typeof authority.kind === 'string' &&
        RALLAR_GAME_AUTHORITY_KINDS.has(authority.kind) &&
        typeof authority.id === 'string' &&
        authority.id.length > 0 &&
        typeof authority.epoch === 'number' &&
        Number.isSafeInteger(authority.epoch) &&
        authority.epoch >= 0;
}

function rejectByConstraints<T>(
    envelope: RallarGameAuthorityEnvelope<T>,
    constraints: RallarGameAuthoritySequenceAcceptConstraints
): RallarGameAuthorityEnvelopeRejectReason | undefined {
    if (constraints.protocol && envelope.protocol !== constraints.protocol) {
        return 'wrong-protocol';
    }

    if (constraints.roomId && envelope.roomId !== constraints.roomId) {
        return 'wrong-room';
    }

    if (constraints.senderId && envelope.senderId !== constraints.senderId) {
        return 'wrong-sender';
    }

    if (constraints.kinds && !constraints.kinds.includes(envelope.kind)) {
        return 'wrong-kind';
    }

    if (
        constraints.authorityKind &&
        envelope.authority.kind !== constraints.authorityKind
    ) {
        return 'wrong-authority-kind';
    }

    if (constraints.authorityId && envelope.authority.id !== constraints.authorityId) {
        return 'wrong-authority-id';
    }

    if (
        constraints.minAuthorityEpoch !== undefined &&
        envelope.authority.epoch < constraints.minAuthorityEpoch
    ) {
        return 'stale-authority-epoch';
    }

    return undefined;
}

function sequenceKey<T>(envelope: RallarGameAuthorityEnvelope<T>): string {
    return [
        envelope.roomId,
        envelope.authority.kind,
        envelope.authority.id,
        envelope.authority.epoch,
        envelope.senderId,
        envelope.kind
    ].join('\u001f');
}

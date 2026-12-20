import { decodePersistedALMessageRow } from '../../../al-contracts/al-message-persistence-validation.ts';

import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { hasSameResourceEntryValue } from '../../../queuebox/resource-entry-observations.ts';
import { EntityStatus, type Key, type ResourceEntry } from '../../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../../repository/state-utils.ts';
import { toError } from '../../../resilience/to-error.ts';
import { ALAdmissionCorruptionError } from '../../al-admission-decoder.ts';
import { decodeALAdmissionRecord } from '../../al-admission-value-validation.ts';
import type {
    ALAdmissionReadSession,
    ALAdmissionWorkBackend,
    ALAdmissionWorkWriteContext
} from '../../al-admission-work-backend.ts';
import type { NormalizedALRuntimeStoreRetentionConfig } from '../../ALStoreRetention.ts';
import {
    captureALOutboundCreationExpiry,
    decodeALOutboundCanonicalMessage,
    decodeALOutboundMessageReference,
    toALOutboundIdentityEntry,
    toALOutboundIdentityKey,
    type ALOutboundMessageReference
} from '../al-outbound-canonical-message.ts';
import { decodeALOutboundEffectPayload } from '../al-outbound-effect-validation.ts';
import {
    computeALOutboundWorkEntry,
    decodeALOutboundWorkEntry,
    toALOutboundWorkKey
} from '../al-outbound-work-entry.ts';
import type {
    ALOutboundDurableEffectWrite,
    ALOutboundEffectSnapshot,
    ALOutboundPreparedMessageDecoder
} from './al-outbound-admission-store.ts';
import type { ALOutboundEndedSend } from './sequencing/to-al-outbound-priors-past-superseded.ts';

export interface ALOutboundEffectIssue {
    readonly code: string;
    readonly effectId: string;
    readonly message: string;
}

export interface ALOutboundEffectObservation<TPrepared> {
    readonly effect: ALOutboundDurableEffectWrite<TPrepared>;
    readonly existing: ResourceEntry | undefined;
    readonly message: ALMessage | undefined;
    readonly existingPayload: ALOutboundEffectSnapshot<TPrepared>['payload'] | undefined;
}

/** A work row as a read found it, absent for none: a commit that depends on it re-reads it. */
interface ALOutboundObservedWork {
    readonly key: Key;
    readonly observed: ResourceEntry | undefined;
}

/** Re-reads each observed work row inside the write at once: whether each moved since its read. */
async function readALOutboundMovedWork(
    tx: ALAdmissionWorkWriteContext,
    rows: readonly ALOutboundObservedWork[]
): Promise<readonly boolean[]> {
    const current = await Promise.all(rows.map((row) => tx.readWork(row.key)));
    return rows.map(({ observed }, index) => {
        const existing = current[index];
        return existing === undefined || observed === undefined
            ? existing !== observed
            : !hasSameResourceEntryValue(existing, observed);
    });
}

export interface ALOutboundEffectCandidate<TPrepared> {
    readonly read: ALOutboundEffectObservation<TPrepared>;
    readonly entry: ResourceEntry;
    readonly write: boolean;
}

export interface CreateALOutboundAdmissionEffectStoreInput<TPrepared> {
    readonly nowMs: () => number;
    readonly backend: ALAdmissionWorkBackend;
    readonly namespace: string;
    readonly canonicalScope: string;
    readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
}

/** Owns the durable-effect rows of one admission scope: their observation, candidacy and write. */
export class ALOutboundAdmissionEffectStore<TPrepared> {
    private readonly backend: ALAdmissionWorkBackend;
    private readonly nowMs: () => number;
    private readonly namespace: string;
    private readonly canonicalScope: string;
    private readonly retention: NormalizedALRuntimeStoreRetentionConfig;
    private readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;

    constructor(input: CreateALOutboundAdmissionEffectStoreInput<TPrepared>) {
        this.backend = input.backend;
        this.nowMs = input.nowMs;
        this.namespace = input.namespace;
        this.canonicalScope = input.canonicalScope;
        this.retention = input.retention;
        this.decodePrepared = input.decodePrepared;
    }

    async readEffects(
        session: ALAdmissionReadSession,
        effects: readonly ALOutboundDurableEffectWrite<TPrepared>[],
        canonicalEntry?: ResourceEntry
    ): Promise<readonly ALOutboundEffectObservation<TPrepared>[]> {
        return await Promise.all(effects.map(async (effect) => {
            const message = (effect.payload.kind === 'send-prepared' || effect.payload.kind === 'admit-message')
                ? await this.readReferencedMessage(session, effect.payload.message, canonicalEntry)
                : undefined;
            const existing = await session.readWork(toALOutboundWorkKey(this.namespace, effect.effectId));
            const preparedRead = { decodePrepared: this.decodePrepared, message };
            decodeALOutboundEffectPayload(effect.payload, effect.effectId, preparedRead);
            const existingPayload = existing
                ? decodeALOutboundWorkEntry(existing, this.namespace, preparedRead).payload
                : undefined;
            return { effect, message, existing, existingPayload };
        }));
    }

    /** Decodes one claimed queue row with the canonical message its payload references. */
    async readWorkSnapshot(
        entry: ResourceEntry,
        handedOffCanonical: ResourceEntry | undefined
    ): Promise<ALOutboundEffectSnapshot<TPrepared>> {
        return decodeALOutboundWorkEntry(entry, this.namespace, {
            decodePrepared: this.decodePrepared,
            message: await this.readWorkCanonicalMessage(entry, handedOffCanonical)
        });
    }

    computeEffects(
        observations: readonly ALOutboundEffectObservation<TPrepared>[],
        observedAtMs: number
    ): readonly ALOutboundEffectCandidate<TPrepared>[] {
        return observations.map((read) => ({
            read,
            write: read.existing === undefined,
            entry: computeALOutboundWorkEntry({
                namespace: this.namespace,
                effectId: read.effect.effectId,
                payload: read.effect.payload,
                observedAtMs,
                expireAtTimestamp: read.effect.expireAtTimestamp ??
                    ((read.effect.payload.kind === 'send-prepared' || read.effect.payload.kind === 'admit-message')
                        ? read.effect.payload.message.expiresAtMs
                        : observedAtMs + this.retention.durableEffectTtlMs),
                retryAtMs: read.effect.retryAtMs ?? observedAtMs
            })
        }));
    }

    validateEffects(
        candidates: readonly ALOutboundEffectCandidate<TPrepared>[]
    ): readonly ALOutboundEffectIssue[] {
        const issues: ALOutboundEffectIssue[] = [];
        for (const candidate of candidates) {
            const effectId = candidate.read.effect.effectId;
            if (
                candidate.read.existingPayload &&
                !jsonEquals(candidate.read.existingPayload, candidate.read.effect.payload)
            ) {
                issues.push({
                    code: 'conflicting-content',
                    effectId,
                    message: 'Outbound action identity has conflicting content'
                });
            }
            if (candidate.entry.audit.expiryTs.epochMilliseconds <= 0) {
                issues.push({ code: 'invalid-deadline', effectId, message: 'Outbound action deadline is invalid' });
            }
        }
        return issues;
    }

    /** Re-reads every candidate's queue slot inside the write at once; a moved row is a conflict, never a throw. */
    async readObservedWorkIssues(
        tx: ALAdmissionWorkWriteContext,
        candidates: readonly ALOutboundEffectCandidate<TPrepared>[]
    ): Promise<readonly ALOutboundEffectIssue[]> {
        const moved = await readALOutboundMovedWork(
            tx,
            candidates.map((candidate) => ({ key: candidate.entry.key, observed: candidate.read.existing }))
        );
        return candidates.flatMap((candidate, index): readonly ALOutboundEffectIssue[] =>
            moved[index]
                ? [{
                    code: 'observation-changed',
                    effectId: candidate.read.effect.effectId,
                    message: 'Outbound queue observation changed'
                }]
                : []
        );
    }

    /**
     * Re-reads the superseded sends a commit ends inside the write at once. One a carrier holds under its lease, or one
     * that moved since the read, is a conflict, never a throw: the admission retries until the send settles, and so keeps
     * its place, or its lease is reclaimed.
     */
    async readEndedSendIssues(
        tx: ALAdmissionWorkWriteContext,
        sends: readonly ALOutboundEndedSend[]
    ): Promise<readonly ALOutboundEffectIssue[]> {
        const moved = await readALOutboundMovedWork(
            tx,
            sends.map((send) => ({ key: send.observed.key, observed: send.observed }))
        );
        return sends.flatMap((send, index): readonly ALOutboundEffectIssue[] =>
            moved[index] || send.observed.status === EntityStatus.RESERVED
                ? [{
                    code: 'ended-send-taken',
                    effectId: send.effectId,
                    message: 'A superseded send a commit ends moved or is held by a carrier'
                }]
                : []
        );
    }

    writeEffects(
        tx: ALAdmissionWorkWriteContext,
        candidates: readonly ALOutboundEffectCandidate<TPrepared>[]
    ): void {
        for (const candidate of candidates) {
            if (candidate.write) {
                tx.writeWork(candidate.entry);
            }
        }
    }

    /**
     * A canonical row the lane's own commit handed over answers only while it is live. Past its deadline
     * the stored pair may already be evicted and this read throws; the lane's deadline catch
     * (`readExpirableOutboundWork`) settles that as expiry, since a work row expires no later than the
     * message it references, exactly as without a hand-off.
     */
    private async readWorkCanonicalMessage(
        entry: ResourceEntry,
        handedOffCanonical: ResourceEntry | undefined
    ): Promise<ALMessage | undefined> {
        const reference = readALOutboundWorkMessageReference(entry);
        if (reference === undefined) {
            return undefined;
        }
        if (handedOffCanonical !== undefined && reference.expiresAtMs > this.nowMs()) {
            return this.decodeCandidateMessage(reference, handedOffCanonical);
        }
        return await this.backend.readWithin((session) => this.readReferencedMessage(session, reference));
    }

    private async readReferencedMessage(
        session: ALAdmissionReadSession,
        reference: ALOutboundMessageReference,
        candidate?: ResourceEntry
    ): Promise<ALMessage> {
        if (candidate !== undefined) {
            return this.decodeCandidateMessage(reference, candidate);
        }
        this.assertOwnCanonicalScope(reference);
        const canonical = await session.readWork(reference.key);
        const identity = await session.readWork(toALOutboundIdentityKey(reference.key));
        return decodeALOutboundCanonicalMessage(reference, canonical, identity);
    }

    /** A canonical row already in hand, checked against the reference exactly as a stored pair is. */
    private decodeCandidateMessage(reference: ALOutboundMessageReference, candidate: ResourceEntry): ALMessage {
        this.assertOwnCanonicalScope(reference);
        const creationExpiry = captureALOutboundCreationExpiry(decodePersistedALMessageRow(candidate));
        return decodeALOutboundCanonicalMessage(
            reference,
            candidate,
            toALOutboundIdentityEntry(reference, candidate, creationExpiry)
        );
    }

    private assertOwnCanonicalScope(reference: ALOutboundMessageReference): void {
        if (reference.scope !== this.canonicalScope) {
            throw new ALAdmissionCorruptionError(
                JSON.stringify(reference.key),
                new TypeError('Outbound reference belongs to another local scope')
            );
        }
    }
}

/** An unreadable row cannot name the message it owes: that is corruption, never a retryable failure. */
export function readALOutboundWorkMessageReference(entry: ResourceEntry): ALOutboundMessageReference | undefined {
    try {
        const stored = decodeALAdmissionRecord(JSON.parse(entry.resource), ['namespace', 'effectId', 'payload']);
        const payload = decodeALAdmissionRecord(stored.payload, ['kind'], [
            'message',
            'prepared',
            'preparedFingerprint',
            'attemptIdentity',
            'phase',
            'sentPositions',
            'servedRecipientPeerIds',
            'receiptless',
            'msgId',
            'msg',
            'source',
            'expiresAtMs',
            'queueTypeId',
            'request',
            'reason',
            'policy',
            'preparedMessages',
            'endedReason',
            'admissionEffectId'
        ]);
        return payload.kind === 'send-prepared' || payload.kind === 'admit-message'
            ? decodeALOutboundMessageReference(payload.message)
            : undefined;
    }
    catch (error) {
        throw new ALAdmissionCorruptionError(JSON.stringify(entry.key), toError(error));
    }
}

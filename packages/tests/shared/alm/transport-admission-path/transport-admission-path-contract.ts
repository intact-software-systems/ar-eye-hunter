import { Temporal } from '@js-temporal/polyfill';
import { describe, expect } from 'vitest';

import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { decodeALAdmissionNumber, decodeALAdmissionString } from '@shared/alm/al-admission-value-validation.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { EntityStatus, NEVER_EXPIRE_TS, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

/**
 * The stores the registry holds `approved` on the transport admission path ("The transport admission path" in
 * `convergent-service-writing.md`). A store joins the path only with a contract run: every run supplies a subject for
 * each id, and the registry test compares this list with the approved stores.
 */
export const TRANSPORT_ADMISSION_PATH_STORE_IDS = [
    'alm-inbound-admission',
    'alm-outbound-admission',
    'alm-receipt-record'
] as const;

export type TransportAdmissionPathStoreId = (typeof TRANSPORT_ADMISSION_PATH_STORE_IDS)[number];

export namespace TransportAdmissionPathContract {
    /** Two backends of one store's namespace over one storage, as two server instances hold them. */
    export interface Subject {
        readonly namespace: string;
        readonly first: ALAdmissionWorkBackend;
        readonly second: ALAdmissionWorkBackend;
        readonly expireAtMs: number;
    }

    export interface Input {
        /** The backend the run covers, named in each test title. */
        readonly backendName: string;
        /** `it`, or `it.skip` where the run's storage is not available. */
        readonly test: (name: string, run: () => Promise<void>, timeoutMs: number) => void;
        /** Builds the store's subject, runs one case on it, then removes every row the case wrote. */
        readonly withSubject: Record<TransportAdmissionPathStoreId, (run: (subject: Subject) => Promise<void>) => Promise<void>>;
    }
}

const RACING_WRITERS = 6;
const CONTRACT_TIMEOUT_MS = 60_000;

/**
 * The requirements of the transport admission path that a store's backend shows at its own boundary: conditional
 * writes lose no update, a commit is all or nothing, a work row written alone is insert-if-absent, and a corrupt row
 * fails closed. The departures the doctrine rules (the in-call loops, the intermediate work row, one authorization per
 * arrival, insert-if-absent outbox rows, in-memory results, the row lock and the receipt record's lost count) are not
 * pinned here: each store's `departures` in `docs/app-inbox-direct-write-registry.md` names the tests that pin them.
 */
export function describeTransportAdmissionPathContract(input: TransportAdmissionPathContract.Input): void {
    for (const storeId of TRANSPORT_ADMISSION_PATH_STORE_IDS) {
        const withSubject = input.withSubject[storeId];
        describe(`transport admission path contract: ${storeId} on ${input.backendName}`, () => {
            input.test('loses no update when concurrent writes race on one row', async () => {
                await withSubject(expectNoLostUpdate);
            }, CONTRACT_TIMEOUT_MS);
            input.test('writes nothing of a commit whose callback reports a conflict', async () => {
                await withSubject(expectConflictWritesNothing);
            }, CONTRACT_TIMEOUT_MS);
            input.test('commits state rows and their work row together', async () => {
                await withSubject(expectStateAndWorkCommitTogether);
            }, CONTRACT_TIMEOUT_MS);
            input.test('writes a work row alone only if it is absent', async () => {
                await withSubject(expectWorkRowInsertIfAbsent);
            }, CONTRACT_TIMEOUT_MS);
            input.test('fails closed on a row it cannot decode', async () => {
                await withSubject(expectCorruptRowFailsClosed);
            }, CONTRACT_TIMEOUT_MS);
        });
    }
}

/** Each writer reads the counter and writes it one higher with a row of its own; a loser is a conflict and writes neither. */
async function expectNoLostUpdate(subject: TransportAdmissionPathContract.Subject): Promise<void> {
    const counterKey = `${subject.namespace}:contract:counter`;
    const settled = await Promise.allSettled(
        Array.from({ length: RACING_WRITERS }, async (_, writer) => {
            const backend = writer % 2 === 0 ? subject.first : subject.second;
            await backend.write(async (write) => {
                const counter = await write.read(counterKey, decodeALAdmissionNumber) ?? 0;
                await write.set(counterKey, counter + 1, subject.expireAtMs);
                await write.set(toWriterKey(subject, writer), writer, subject.expireAtMs);
            });
        })
    );
    const committed = settled.flatMap((result, writer) => result.status === 'fulfilled' ? [writer] : []);
    const rejections = settled.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);

    expect(rejections.every((reason) => reason instanceof ALAdmissionBackendConflictError)).toBe(true);
    expect(committed.length).toBeGreaterThan(0);
    expect(await subject.first.read(counterKey, decodeALAdmissionNumber)).toBe(committed.length);
    const written = await subject.second.list(`${subject.namespace}:contract:writer:`, decodeALAdmissionNumber);
    expect(written.map((entry) => entry.value).toSorted()).toEqual(committed);
}

async function expectConflictWritesNothing(subject: TransportAdmissionPathContract.Subject): Promise<void> {
    const entry = toContractWorkEntry(subject, 'conflicted', 'first');
    const stateKey = `${subject.namespace}:contract:conflicted`;

    await expect(subject.first.write(async (write) => {
        await write.set(stateKey, 'written', subject.expireAtMs);
        await write.readWork(entry.key);
        write.writeWork(entry);
        throw new ALAdmissionBackendConflictError('The contract case reports its guard lost');
    })).rejects.toBeInstanceOf(ALAdmissionBackendConflictError);

    expect(await subject.second.read(stateKey, decodeALAdmissionString)).toBeUndefined();
    expect(await subject.second.readWithin(async (session) => await session.readWork(entry.key))).toBeUndefined();
}

async function expectStateAndWorkCommitTogether(subject: TransportAdmissionPathContract.Subject): Promise<void> {
    const entry = toContractWorkEntry(subject, 'committed', 'first');
    const stateKey = `${subject.namespace}:contract:committed`;

    await subject.first.write(async (write) => {
        await write.set(stateKey, 'written', subject.expireAtMs);
        await write.readWork(entry.key);
        write.writeWork(entry);
    });

    expect(await subject.second.read(stateKey, decodeALAdmissionString)).toBe('written');
    const stored = await subject.second.readWithin(async (session) => await session.readWork(entry.key));
    expect(stored?.resource).toBe('first');
}

async function expectWorkRowInsertIfAbsent(subject: TransportAdmissionPathContract.Subject): Promise<void> {
    const first = toContractWorkEntry(subject, 'retained', 'first');
    const second = toContractWorkEntry(subject, 'retained', 'second');

    expect((await subject.first.workQueue.enqueueIfAbsent(first)).resource).toBe('first');
    expect((await subject.second.workQueue.enqueueIfAbsent(second)).resource).toBe('first');
    expect((await subject.second.workQueue.getItem(first.key))?.resource).toBe('first');
}

async function expectCorruptRowFailsClosed(subject: TransportAdmissionPathContract.Subject): Promise<void> {
    const key = `${subject.namespace}:contract:corrupt`;
    await subject.first.write(async (write) => await write.set(key, 'not a counter', subject.expireAtMs));

    await expect(subject.second.read(key, decodeALAdmissionNumber)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    await expect(subject.second.write(async (write) => {
        await write.read(key, decodeALAdmissionNumber);
    })).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
}

function toWriterKey(subject: TransportAdmissionPathContract.Subject, writer: number): string {
    return `${subject.namespace}:contract:writer:${writer}`;
}

/** Keyed as the stores key their own work rows: the namespace in the resource id, the effect id in the context. */
function toContractWorkEntry(
    subject: TransportAdmissionPathContract.Subject,
    effectId: string,
    resource: string
): ResourceEntry {
    return {
        key: { topicId: 'AL_TRANSPORT_CONTRACT', resourceId: encodeURIComponent(subject.namespace), contextId: effectId },
        typeId: 'AL_TRANSPORT_CONTRACT',
        resource,
        status: EntityStatus.NEW,
        audit: {
            date: Temporal.PlainTime.from('12:00:00'),
            createdBy: 'contract',
            createdTs: Temporal.PlainDateTime.from('2026-11-29T12:00:00'),
            expiryTs: NEVER_EXPIRE_TS
        },
        dequeueAudit: { attempts: 0 }
    };
}

import { newALMulticastMessage, type ALMessage } from '../../packages/shared/al-contracts/al-contract.ts';
import { signALPublicationProof } from '../../packages/shared/al-contracts/publication-proof/al-publication-proof.ts';
import type { GroupRef, GroupSnapshot } from '../../packages/shared/api/group-types.ts';
import { RtcPublicationProofVerifier } from '../../packages/shared/multicast/publication/rtc-publication-proof-verifier.ts';
import { createSigningKeyPair, type SigningKeyPair } from '../../packages/shared/signature/ecdsa-p256-signature.ts';

/**
 * The cost of signing an ordinary RTC room send, measured through the production signer and verifier: one sign at the
 * origin, one verify at each hop and recipient, and the cached verdict a repeated copy reads. Each case is a frozen
 * room multicast, the shape every signed room send has on the wire.
 */
export interface RtcSigningCostInput {
    readonly subtle: SubtleCrypto;
    /** Signs and verifies per case, timed in batches of 25. */
    readonly iterations: number;
    /** A monotonic clock in milliseconds, such as `performance.now`. */
    readonly nowMs: () => number;
    readonly onCase?: (label: string) => void;
}

/**
 * Per-operation time, in microseconds. Browsers coarsen `performance.now` (to 100 µs in Chromium and 1 ms in WebKit,
 * phones included), so operations are timed in sequential batches: the mean is the whole run's, and the percentiles
 * are of the batch means.
 */
export interface RtcSigningCostSample {
    readonly meanUs: number;
    readonly p50Us: number;
    readonly p95Us: number;
    readonly maxUs: number;
}

export interface RtcSigningCostCase {
    readonly label: string;
    readonly payloadBytes: number;
    readonly recipients: number;
    readonly unsignedFrameBytes: number;
    readonly signedFrameBytes: number;
    readonly sign: RtcSigningCostSample;
    /** A copy whose signature this page has not verified: digest, verify, and the verdict stored. */
    readonly verify: RtcSigningCostSample;
    /** A repeated copy of a verified send, a repair or a relayed duplicate: signing input and digest only. */
    readonly verifyRepeated: RtcSigningCostSample;
    /** The first frame from a sender: the key's thumbprint check and import, then the verify. */
    readonly verifyFirstFromSender: RtcSigningCostSample;
}

export interface RtcSigningCostReport {
    readonly iterations: number;
    readonly batchSize: number;
    readonly cases: readonly RtcSigningCostCase[];
}

interface RtcSigningCostShape {
    readonly payloadBytes: number;
    readonly recipients: number;
}

const ROOM: GroupRef = { applicationId: 'ar-eye-hunter', workspaceId: 'default', groupId: crypto.randomUUID() };
const SHAPES: readonly RtcSigningCostShape[] = [
    { payloadBytes: 96, recipients: 2 },
    { payloadBytes: 96, recipients: 7 },
    { payloadBytes: 1024, recipients: 7 },
    { payloadBytes: 8192, recipients: 7 },
    { payloadBytes: 96, recipients: 31 }
];
const UTF8_ENCODER = new TextEncoder();
const BATCH_SIZE = 25;

export async function runRtcSigningCost(input: RtcSigningCostInput): Promise<RtcSigningCostReport> {
    const keyPair = (await createSigningKeyPair(input.subtle)).fold(
        (failure) => {
            throw new Error(failure.message);
        },
        (created) => created
    );
    const cases: RtcSigningCostCase[] = [];
    for (const shape of SHAPES) {
        const label = `${shape.payloadBytes} B payload, ${shape.recipients} recipients`;
        input.onCase?.(label);
        cases.push(await measureShape(input, keyPair, shape, label));
    }
    return { iterations: input.iterations, batchSize: BATCH_SIZE, cases };
}

async function measureShape(
    input: RtcSigningCostInput,
    keyPair: SigningKeyPair,
    shape: RtcSigningCostShape,
    label: string
): Promise<RtcSigningCostCase> {
    const senderId = crypto.randomUUID();
    const recipientPeerIds = Array.from({ length: shape.recipients }, () => crypto.randomUUID());
    const snapshot = createSnapshot(senderId, keyPair);
    const unsigned = Array.from(
        { length: input.iterations },
        (_, seq) => createSend(shape, senderId, recipientPeerIds, seq)
    );
    const signed: ALMessage[] = [];
    const signTimes = await timeBatches(input, unsigned, async (message) => {
        signed.push(await sign(input.subtle, keyPair, message));
    });
    const verifier = createVerifier(input.subtle, snapshot);
    const verifyTimes = await timeVerifies(input, () => verifier, signed);
    const verifyRepeatedTimes = await timeVerifies(input, () => verifier, signed);
    const verifyFirstTimes = await timeVerifies(input, () => createVerifier(input.subtle, snapshot), signed);
    return {
        label,
        payloadBytes: shape.payloadBytes,
        recipients: shape.recipients,
        unsignedFrameBytes: toFrameBytes(unsigned[0]!),
        signedFrameBytes: toFrameBytes(signed[0]!),
        sign: toSample(signTimes),
        verify: toSample(verifyTimes),
        verifyRepeated: toSample(verifyRepeatedTimes),
        verifyFirstFromSender: toSample(verifyFirstTimes)
    };
}

/** Each copy is a fresh object, as a frame decoded off the wire is, so no per-object verdict is read. */
async function timeVerifies(
    input: RtcSigningCostInput,
    readVerifier: () => RtcPublicationProofVerifier,
    signed: readonly ALMessage[]
): Promise<number[]> {
    const clock = { nowMs: () => Date.now() };
    const copies = signed.map((message) => ({ copy: structuredClone(message), verifier: readVerifier() }));
    return await timeBatches(input, copies, async ({ copy, verifier }) => {
        if (!await verifier.verifyPublicationProof(copy, clock)) {
            throw new Error(`The production verifier refused send ${copy.id.msgId}.`);
        }
    });
}

/** The per-operation mean of each sequential batch, in milliseconds. */
async function timeBatches<T>(
    input: RtcSigningCostInput,
    items: readonly T[],
    run: (item: T) => Promise<void>
): Promise<number[]> {
    const batchMeans: number[] = [];
    for (let start = 0; start < items.length; start += BATCH_SIZE) {
        const batch = items.slice(start, start + BATCH_SIZE);
        const startedAt = input.nowMs();
        for (const item of batch) {
            await run(item);
        }
        batchMeans.push((input.nowMs() - startedAt) / batch.length);
    }
    return batchMeans;
}

function createSend(
    shape: RtcSigningCostShape,
    senderId: string,
    recipientPeerIds: readonly string[],
    seq: number
): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: { topicId: 'game.pose', resourceId: senderId, contextId: ROOM.groupId },
        groupRef: ROOM,
        typeId: 'game.pose.v1',
        resource: { pose: 'x'.repeat(shape.payloadBytes) },
        options: { ack: 'none', reliability: 'best-effort', ttlMs: 60_000, seq, orderingKey: `pose:${senderId}` }
    });
    return {
        ...message,
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds, snapshotVersion: 7, rosterVersion: 7 }
    };
}

async function sign(subtle: SubtleCrypto, keyPair: SigningKeyPair, message: ALMessage): Promise<ALMessage> {
    return (await signALPublicationProof({ subtle, keyPair, message })).fold(
        (failure) => {
            throw new Error(failure.message);
        },
        (signed) => signed
    );
}

function createVerifier(subtle: SubtleCrypto, snapshot: GroupSnapshot): RtcPublicationProofVerifier {
    return new RtcPublicationProofVerifier({
        crypto: { kind: 'available', subtle },
        findGroupSnapshot: () => snapshot
    });
}

/** Only the fields the verifier reads: the sender's live session and the key it registered. */
function createSnapshot(senderId: string, keyPair: SigningKeyPair): GroupSnapshot {
    const session = {
        sessionId: senderId,
        status: 'active',
        expiresAtEpochMs: Date.now() + 3_600_000,
        publicationKey: { keyId: keyPair.keyId, publicJwk: keyPair.publicJwk }
    };
    return { activeSessions: [session] } as unknown as GroupSnapshot;
}

function toFrameBytes(message: ALMessage): number {
    return UTF8_ENCODER.encode(JSON.stringify(message)).length;
}

/** The first tenth of the batches is a warm-up and is not counted. */
function toSample(batchMeansMs: readonly number[]): RtcSigningCostSample {
    const counted = batchMeansMs.slice(Math.floor(batchMeansMs.length / 10)).map((ms) => ms * 1000);
    const sorted = [...counted].sort((a, b) => a - b);
    const at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!;
    return {
        meanUs: counted.reduce((sum, us) => sum + us, 0) / counted.length,
        p50Us: at(0.5),
        p95Us: at(0.95),
        maxUs: sorted[sorted.length - 1]!
    };
}

import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { decodeALMessageValue } from '../../al-contracts/al-message-persistence-validation.ts';
import { resolveALMessageEffectiveExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { toError } from '../../resilience/to-error.ts';
import type { InMemoryAdmissionBackend } from '../al-admission-backend.ts';
import { readALAdmissionVerdict, type ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionString
} from '../al-admission-value-validation.ts';
import { DEFAULT_AL_REPOSITORY_TTL_MS } from '../ALStoreRetention.ts';
import type { ALCheckpointPort } from '../checkpoint/al-checkpoint.ts';
import type { EdgeSenderLedger } from './edge-sender-ledger.ts';

/** An open send as the page that sent it last saved it. */
export interface EdgeSavedSend {
    /** As it was frozen when it was sent. */
    readonly message: ALMessage;
    /** Who of its audience has confirmed, so that it goes again to the others alone. */
    readonly confirmed: readonly string[];
    readonly hasFallback: boolean;
    /** Whether a copy of it left that page, so that its time over this carrier runs. */
    readonly hasLeft: boolean;
    /** When its time over this carrier ends, if the page had stayed. */
    readonly endsAtMs: number;
    readonly savedAtMs: number;
}

export namespace EdgeSavedSends {
    /** What the page before this one left, and each row of it that cannot be read. */
    export interface Restored {
        readonly sends: readonly EdgeSavedSend[];
        readonly refused: readonly ALAdmissionCorruptionError[];
    }

    export interface Dependencies {
        /** The memory pair of the carrier's checkpoint, which saves every row in it and restores them after a reload. */
        readonly memory: Pick<InMemoryAdmissionBackend, 'peekKeys' | 'read' | 'write'>;
        readonly checkpoint: Pick<ALCheckpointPort, 'isOwned' | 'restore' | 'onTakenOverDo'>;
        /** The pair's own namespace, as its checkpoint restores the rows under it alone. */
        readonly namespace: string;
    }
}

/** One row for each open `local-checkpoint` send whose delivery its two ends own, in the store of the carrier's other saved sends. */
export class EdgeSavedSends {
    private readonly dependencies: EdgeSavedSends.Dependencies;
    private readonly keyPrefix: string;

    constructor(dependencies: EdgeSavedSends.Dependencies) {
        this.dependencies = dependencies;
        this.keyPrefix = `${dependencies.namespace}:edge-send:`;
    }

    /** Whether the page saves its rows, so that they outlive it; else they are in memory until it owns the session's work. */
    isOwned(): boolean {
        return this.dependencies.checkpoint.isOwned();
    }

    /** Replaces the row of a saved send that somebody has not confirmed, and removes that of one that everybody has. */
    acceptReceipt(receipt: EdgeSenderLedger.Receipt<ALMessage>, nowMs: number): void {
        const { message, confirmed, missing, hasFallback, isSaved, endAfterMs } = receipt;
        const hasLeft = receipt.endsAtMs !== undefined;
        const endsAtMs = receipt.endsAtMs ?? nowMs + endAfterMs;
        if (missing.length === 0) {
            this.acceptEnd(receipt);
        }
        else if (isSaved) {
            const row: EdgeSavedSend = { message, confirmed, hasFallback, hasLeft, endsAtMs, savedAtMs: nowMs };
            const expireAtMs = resolveALMessageEffectiveExpireAtMs(message) ?? nowMs + DEFAULT_AL_REPOSITORY_TTL_MS;
            this.write(async (rows) => await rows.set(this.toKey(message.id.msgId), row, expireAtMs));
        }
    }

    /** The send ended and nobody takes it over. */
    acceptEnd({ msgId, isSaved }: EdgeSenderLedger.Receipt<ALMessage>): void {
        if (isSaved) {
            this.remove(msgId);
        }
    }

    /** Also for a send that the page does not know as saved, of which there is no row. */
    remove(msgId: string): void {
        this.write(async (rows) => await rows.remove(this.toKey(msgId)));
    }

    /** Hands `resume` the restored rows, once this page owns the session's work. A page that does not yet is not waited for. */
    async onRestoredDo(resume: (restored: EdgeSavedSends.Restored) => void): Promise<void> {
        const { checkpoint } = this.dependencies;
        if (checkpoint.isOwned()) {
            await checkpoint.restore();
            resume(await this.readAll());
            return;
        }
        checkpoint.onTakenOverDo(() => {
            this.readAll().then(resume).catch((error) =>
                console.error('The saved sends of edge delivery could not be resumed', toError(error))
            );
        });
    }

    private async readAll(): Promise<EdgeSavedSends.Restored> {
        const { memory } = this.dependencies;
        const keys = memory.peekKeys().filter((key) => key.startsWith(this.keyPrefix));
        const rows = await Promise.all(
            keys.map((key) => readALAdmissionVerdict(() => memory.read(key, decodeEdgeSavedSend)))
        );
        return {
            sends: rows.flatMap(({ right }) => right ?? []),
            refused: rows.flatMap(({ left }) => left ?? [])
        };
    }

    /** The pair applies its writes in the order they were given. */
    private write(change: Parameters<InMemoryAdmissionBackend['write']>[0]): void {
        this.dependencies.memory.write(change).catch((error) =>
            console.error('An open send of edge delivery could not be saved', toError(error))
        );
    }

    private toKey(msgId: string): string {
        return `${this.keyPrefix}${msgId}`;
    }
}

function decodeEdgeSavedSend(value: unknown): EdgeSavedSend {
    const row = decodeALAdmissionRecord(value, [
        'message',
        'confirmed',
        'hasFallback',
        'hasLeft',
        'endsAtMs',
        'savedAtMs'
    ]);
    const message = decodeALMessageValue(row.message);
    if (message.left || typeof row.hasFallback !== 'boolean' || typeof row.hasLeft !== 'boolean') {
        throw new TypeError(
            `A saved send of edge delivery is invalid: ${message.left?.message ?? 'hasFallback or hasLeft'}`
        );
    }
    return {
        message: message.right!,
        confirmed: decodeALAdmissionArray(row.confirmed, decodeALAdmissionString),
        hasFallback: row.hasFallback,
        hasLeft: row.hasLeft,
        endsAtMs: decodeALAdmissionNumber(row.endsAtMs),
        savedAtMs: decodeALAdmissionNumber(row.savedAtMs)
    };
}

import { readFile } from 'node:fs/promises';

/** One stored client-state row an API process sent to its own sockets, as its log times it. */
export interface OwnClientStateSend {
    readonly atEpochMs: number;
    readonly topicId: string;
    /** `sent-live` when a socket of the process took the row, `no-recipients` when none was let. */
    readonly deliveryStatus: string;
}

/** The part of a timing line of the log that is read here; a line of another kind lacks any of it. */
interface LoggedSendTiming {
    readonly operation?: string;
    readonly serviceId?: string;
    readonly atEpochMs?: number;
    readonly details?: {
        readonly topicId?: string;
        readonly localPublisherId?: string;
        readonly deliveryStatus?: string;
    };
}

/**
 * The stored client-state rows a process took from the queue and sent itself, from the `outbox-direct-send` timings
 * of its log: those whose publisher is the process that logs them, since a process logs the same line for a row it
 * only heard of. The line names the row's session by the row's stored key alone, a hash of a key this proof does not
 * build, so a caller tells whose rows they are by the time and by what else was written then.
 */
export async function readOwnClientStateSends(logPath: string): Promise<readonly OwnClientStateSend[]> {
    const sends: OwnClientStateSend[] = [];
    for (const line of (await readFile(logPath, 'utf8')).split('\n')) {
        if (!line.startsWith('{') || !line.includes('"outbox-direct-send"')) {
            continue;
        }
        const timing: LoggedSendTiming = JSON.parse(line);
        const topicId = timing.details?.topicId;
        const own = timing.serviceId !== undefined && timing.serviceId === timing.details?.localPublisherId;
        if (timing.operation === 'outbox-direct-send' && own && topicId?.startsWith('client-state.')) {
            sends.push({
                atEpochMs: Number(timing.atEpochMs),
                topicId,
                deliveryStatus: String(timing.details?.deliveryStatus)
            });
        }
    }
    return sends;
}

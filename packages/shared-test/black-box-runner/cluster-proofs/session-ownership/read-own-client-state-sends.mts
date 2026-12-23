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
    readonly atEpochMs?: number;
    readonly details?: { readonly topicId?: string; readonly deliveryStatus?: string; };
}

/**
 * The stored client-state rows a process dispatched itself, from the `outbox-direct-send` timings of its log. The
 * line names the row's session only by a shortened id, so a caller tells whose rows they are by the log and the time.
 */
export async function readOwnClientStateSends(logPath: string): Promise<readonly OwnClientStateSend[]> {
    const sends: OwnClientStateSend[] = [];
    for (const line of (await readFile(logPath, 'utf8')).split('\n')) {
        if (!line.startsWith('{') || !line.includes('"outbox-direct-send"')) {
            continue;
        }
        const timing: LoggedSendTiming = JSON.parse(line);
        const topicId = timing.details?.topicId;
        if (timing.operation === 'outbox-direct-send' && topicId?.startsWith('client-state.')) {
            sends.push({
                atEpochMs: Number(timing.atEpochMs),
                topicId,
                deliveryStatus: String(timing.details?.deliveryStatus)
            });
        }
    }
    return sends;
}

import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

export interface ServerConnectionEnd {
    readonly page: string;
    readonly isOfSlowedPage: boolean;
    /** After the start of the sending. */
    readonly endedAtMs: number;
    readonly code: number;
    readonly reason: string;
    /** Whether the page's own code closed it; else the server or the network did. */
    readonly closedByPage: boolean;
    /** Until the page's next connection opened; undefined when none did. */
    readonly withoutConnectionMs: number | undefined;
}

/** The connections to the server that ended while their page was in the room, in the order of the pages. */
export function computeServerConnectionEnds(
    { participants, slowPage, startedAtMs }: EdgeTrialRun
): readonly ServerConnectionEnd[] | undefined {
    if (participants.some(({ serverConnections }) => serverConnections === undefined)) {
        return undefined;
    }
    return participants.flatMap(({ name, serverConnections = [] }) =>
        serverConnections.flatMap(({ closedByPage, end }) => {
            if (end === undefined) {
                return [];
            }
            const next = serverConnections.find(({ openedAtMs }) => openedAtMs !== undefined && openedAtMs > end.atMs);
            return [{
                page: name,
                isOfSlowedPage: name === slowPage?.name,
                endedAtMs: end.atMs - startedAtMs,
                code: end.code,
                reason: end.reason || closedByPage?.reason || '',
                closedByPage: closedByPage !== undefined,
                withoutConnectionMs: next && next.openedAtMs! - end.atMs
            }];
        })
    );
}

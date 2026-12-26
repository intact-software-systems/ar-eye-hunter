import type { EdgeTrialRun } from '../run/run-edge-trial.ts';

/** What the busiest page and the server carry in one run. */
export interface RoomLoad {
    /** RTC frames and bytes that the page with the most of them put on its channels, a second of its stay. */
    readonly busiestFramesPerSecond: number;
    readonly busiestBytesPerSecond: number;
    /** Copies of data the server sent on, for each message of the room. */
    readonly serverCopiesPerMessage: number;
}

export function computeRoomLoad(run: EdgeTrialRun): RoomLoad {
    return {
        busiestFramesPerSecond: computeBusiestRate(run, 'frames'),
        busiestBytesPerSecond: computeBusiestRate(run, 'bytes'),
        serverCopiesPerMessage: computeServerCopies(run)
    };
}

export function computeMeanLoad(loads: readonly RoomLoad[]): RoomLoad {
    const mean = (figure: keyof RoomLoad) => loads.reduce((sum, load) => sum + load[figure], 0) / loads.length;
    return {
        busiestFramesPerSecond: mean('busiestFramesPerSecond'),
        busiestBytesPerSecond: mean('busiestBytesPerSecond'),
        serverCopiesPerMessage: mean('serverCopiesPerMessage')
    };
}

/** Each figure as a multiple of the baseline's; undefined where the baseline carries nothing. */
export function computeLoadRatios(
    load: RoomLoad,
    baseline: RoomLoad
): Readonly<Record<keyof RoomLoad, number | undefined>> {
    const toRatio = (figure: keyof RoomLoad) => baseline[figure] === 0 ? undefined : load[figure] / baseline[figure];
    return {
        busiestFramesPerSecond: toRatio('busiestFramesPerSecond'),
        busiestBytesPerSecond: toRatio('busiestBytesPerSecond'),
        serverCopiesPerMessage: toRatio('serverCopiesPerMessage')
    };
}

/** A page keeps sending confirmations and resends in the drain, so its frames are spread over that time too. */
function computeBusiestRate({ participants, input }: EdgeTrialRun, unit: 'frames' | 'bytes'): number {
    return Math.max(...participants.map(({ sentFrames, measuredMs, leftAtMs }) => {
        const total = Object.values(sentFrames).reduce((sum, count) => sum + count[unit], 0);
        return total / (measuredMs + (leftAtMs === undefined ? input.drainMs : 0)) * 1_000;
    }));
}

function computeServerCopies({ participants }: EdgeTrialRun): number {
    const messages = participants.flatMap(({ sends }) => sends).filter(({ audience }) => audience.length > 0).length;
    return participants.reduce((sum, { webSocket }) => sum + (webSocket?.received.data.frames ?? 0), 0) / messages;
}

import type { EdgeTrialFigures } from '../run/compute-edge-trial-figures.ts';

/** What the busiest page and the server carry in one run. */
export interface RoomLoad {
    /** RTC frames and bytes that the page with the most of them put on its channels, a second of its stay. */
    readonly busiestFramesPerSecond: number;
    readonly busiestBytesPerSecond: number;
    /** Copies of data the server sent on, for each message of the room. */
    readonly serverCopiesPerMessage: number;
}

export function toRoomLoad(figures: EdgeTrialFigures): RoomLoad {
    return {
        busiestFramesPerSecond: figures.busiestPageFramesPerSecond,
        busiestBytesPerSecond: figures.busiestPageBytesPerSecond,
        serverCopiesPerMessage: figures.webSocket?.received.dataFramesPerMessage ?? 0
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

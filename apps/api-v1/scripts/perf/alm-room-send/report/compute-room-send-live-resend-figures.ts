import type {
    RoomSendCellCountSample,
    RoomSendCellInstanceLiveResend
} from '../room-send-cell-observations.ts';
import type { ObservedRoomSend } from './to-observed-room-sends.ts';

/**
 * What one instance's WS server did of its live resend, beside the sends it handed on: the instance that handed a
 * send to its router is the one that remembers it and publishes it again to the recipients still owed it.
 */
export interface RoomSendLiveResendInstanceFigures {
    readonly instanceIndex: number;
    /** Sends the cell knows that the instance handed to its application at least once. */
    readonly sendsHandedOn: number;
    /**
     * The largest rise in republications between two consecutive readings, taken at least a second apart; null for an
     * instance read fewer than twice. A reading interval longer than a second, and the rate limiter's starting burst of
     * 50, can put it above the allowance of 50 a second.
     */
    readonly peakRepublishedPerSecond: number | null;
    readonly wsLiveResend: RoomSendCellInstanceLiveResend['wsLiveResend'];
}

/** One for each instance the run recorded, in its order. */
export function computeRoomSendLiveResendFigures(
    liveResendByInstance: readonly RoomSendCellInstanceLiveResend[],
    observedSends: readonly ObservedRoomSend[]
): readonly RoomSendLiveResendInstanceFigures[] {
    return liveResendByInstance.map(({ instanceIndex, wsLiveResend, republishedSamples }) => ({
        instanceIndex,
        sendsHandedOn: observedSends
            .filter(({ handOffs }) => handOffs.some((handOff) => handOff.instanceIndex === instanceIndex)).length,
        peakRepublishedPerSecond: computePeakIncrease(republishedSamples),
        wsLiveResend
    }));
}

function computePeakIncrease(samples: readonly RoomSendCellCountSample[]): number | null {
    const increases = samples.slice(1).map((sample, index) => sample.count - samples[index].count);
    return increases.length === 0 ? null : Math.max(...increases);
}

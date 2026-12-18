import type { ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';

export interface SocketActivity {
    readonly ageMs: number | null;
    readonly afterPressureMs: number | null;
    readonly quietMs: number | null;
    readonly atEpochMs: number;
}

export interface ActivitySecond {
    readonly secondStartAfterPressureMs: number;
    browserSent: number;
    browserReceived: number;
    apiSent: number;
    apiReceived: number;
}

// Count active sockets, never infer delivery. Include the entire UTC second containing onset,
// so the first bin can start before pressure. Clip the last bin strictly at first cleanup.
export class SocketTimeline {
    readonly cutoff: number;
    readonly seconds: ActivitySecond[] | null = null;
    private readonly first: number;
    private readonly pressure: number | null;
    private readonly lastApiSend = new Map<number, number>();

    constructor(pressure: number | null, cutoff: number) {
        this.cutoff = cutoff;
        this.pressure = pressure;
        this.first = Math.floor((pressure ?? cutoff) / 1000);
        if (pressure === null || pressure >= cutoff) {
            return;
        }
        const length = Math.ceil(cutoff / 1000) - this.first;
        if (!Number.isSafeInteger(length) || length > 3600) {
            throw new Error('Unexpected socket pressure window');
        }
        this.seconds = Array.from({ length }, (_, index) => ({
            secondStartAfterPressureMs: (this.first + index) * 1000 - pressure,
            browserSent: 0,
            browserReceived: 0,
            apiSent: 0,
            apiReceived: 0
        }));
    }

    browser(sent: readonly number[], received: readonly number[]): void {
        for (const at of sent) {
            this.count(at, 'browserSent');
        }
        for (const at of received) {
            this.count(at, 'browserReceived');
        }
    }

    api(socket: number, at: number, direction: 'apiSent' | 'apiReceived'): void {
        // Backpressure reports may repeat in one second even though ordinary sends are sampled.
        if (direction === 'apiSent') {
            const second = Math.floor(at / 1000);
            if (this.lastApiSend.get(socket) === second) {
                return;
            }
            this.lastApiSend.set(socket, second);
        }
        this.count(at, direction);
    }

    private count(at: number, direction: Exclude<keyof ActivitySecond, 'secondStartAfterPressureMs'>): void {
        const bin = this.seconds?.[Math.floor(at / 1000) - this.first];
        if (bin && at < this.cutoff) {
            bin[direction]++;
        }
    }

    activity(
        at: number,
        last: ApiJsonValue | undefined,
        opened: number | null
    ): SocketActivity {
        return {
            atEpochMs: at,
            ageMs: elapsedMs(at, opened),
            quietMs: elapsedMs(at, last),
            afterPressureMs: this.pressure === null ? null : at - this.pressure
        };
    }
}

function elapsedMs(at: number, since: ApiJsonValue | undefined): number | null {
    return typeof since === 'number' && since <= at ? at - since : null;
}

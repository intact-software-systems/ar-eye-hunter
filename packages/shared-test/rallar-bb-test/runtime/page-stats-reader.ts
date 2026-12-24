import type { ALCongestionCounters } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import { BoundedPageReading } from './bounded-page-reading.ts';
import type { RallarBlackBoxRtcPaths, RallarBlackBoxTestAlmUsage } from './runtime-stats-contracts.ts';
import type { RallarBlackBoxPageReadings } from './to-runtime-stats.ts';

export namespace PageStatsReader {
    /** Each reading is absent on a runtime that drives no Rallar page. */
    export interface Input {
        /** Reads the page's session ledger and ordering snapshots. */
        readonly readAlmUsage?: () => Promise<RallarBlackBoxTestAlmUsage | undefined>;
        /** Reads the page's congestion counters. */
        readonly readCongestionCounters?: () => Promise<ALCongestionCounters | undefined>;
        /** Reads how the page reaches each RTC peer. */
        readonly readRtcPaths?: () => Promise<RallarBlackBoxRtcPaths | undefined>;
    }

    export interface Report {
        readonly readings: RallarBlackBoxPageReadings;
        /** Why a reading is missing, one text for each that failed or did not settle in time. */
        readonly failures: readonly string[];
    }
}

/** The page's readings for a stats. */
export class PageStatsReader {
    private readonly input: PageStatsReader.Input;
    private readonly alm: BoundedPageReading<RallarBlackBoxTestAlmUsage>;
    private readonly congestion: BoundedPageReading<ALCongestionCounters>;
    private readonly rtcPaths: BoundedPageReading<RallarBlackBoxRtcPaths>;

    constructor(input: PageStatsReader.Input) {
        this.input = input;
        this.alm = new BoundedPageReading({ block: 'alm', read: input.readAlmUsage });
        this.congestion = new BoundedPageReading({ block: 'congestion', read: input.readCongestionCounters });
        this.rtcPaths = new BoundedPageReading({ block: 'rtcPaths', read: input.readRtcPaths });
    }

    /** A recipe asserts on the ledger and the counters, so the command fails with them; the RTC paths only record. */
    async readForCommand(): Promise<PageStatsReader.Report> {
        const reachedPeers = this.rtcPaths.read();
        const alm = await this.input.readAlmUsage?.();
        const congestion = await this.input.readCongestionCounters?.();
        const { value: rtcPaths, failure } = await reachedPeers;
        return { readings: { alm, congestion, rtcPaths }, failures: failure === undefined ? [] : [failure] };
    }

    /** Beside a running recipe every reading only records, so each stands or falls alone. */
    async readBesideRecipe(): Promise<PageStatsReader.Report> {
        const [alm, congestion, rtcPaths] = await Promise.all([
            this.alm.read(),
            this.congestion.read(),
            this.rtcPaths.read()
        ]);
        return {
            readings: { alm: alm.value, congestion: congestion.value, rtcPaths: rtcPaths.value },
            failures: [alm, congestion, rtcPaths].flatMap(({ failure }) => failure === undefined ? [] : [failure])
        };
    }
}

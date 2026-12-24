import type { RallarEdgeOrderUsage } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { ALInboundOrderingCounters } from '@shared/alm/inbound/admission/al-inbound-ordering-counters.ts';
import type { ALCongestionCounters } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundCongestionEpisodes } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import type { ALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import type { ALVolatileSessionReport } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type {
    RallarBlackBoxTestLoopPacingSummary,
    RallarBlackBoxTestLoopSendSummary,
    RallarBlackBoxTestLoopThresholdFailure
} from '../loop/loop-result-contracts.ts';
import type {
    RallarBlackBoxTestRtcStreamResultValue,
    RallarBlackBoxTestRuntimeStatus,
    RallarBlackBoxTestTransport
} from '../rallar-black-box-test-contracts.ts';
import type { RallarBlackBoxEventHistory } from './event-history.ts';

/**
 * The page's session ledger report (D180) beside `orderingTracks` and `deliveredMarkers`, the ordering snapshots
 * and the delivered markers its inbound stores state they hold, each store's latest statement since the page's last
 * `close`, summed; `repliesHeld` and `replyWaitsOpen`, the replies its retained deliveries hold and the reply
 * waits in flight; `publication`, its connect's publication stage report (D480); `ordering`, the ordering
 * positions its connect's arrivals stated, by status (S4ii-R6); `congestionEpisodes`, how long each message a
 * carrier of its connect deferred waited for it (D665); and `edgeOrder`, what the page's edge-ordered channels keep
 * and gave up.
 */
export interface RallarBlackBoxTestAlmUsage extends ALVolatileSessionReport {
    readonly orderingTracks: number;
    readonly deliveredMarkers: number;
    readonly repliesHeld: number;
    readonly replyWaitsOpen: number;
    readonly publication: ALOutboundPublicationStageReport;
    readonly ordering: ALInboundOrderingCounters;
    readonly congestionEpisodes: ALOutboundCongestionEpisodes.Figures;
    readonly edgeOrder: RallarEdgeOrderUsage;
}

/**
 * How the page reaches one peer over RTC, as its connection's own statistics say. Each optional field is absent where
 * the browser states none: before a candidate pair is selected, and once the connection is gone. It holds no address,
 * port or server name.
 */
export interface RallarBlackBoxRtcPeerPath {
    readonly peerId: string;
    readonly connectionState?: string;
    /** The byte counts below are this pair's own: another pair counts from its own zero. */
    readonly candidatePairId?: string;
    readonly localCandidateType?: string;
    readonly remoteCandidateType?: string;
    readonly bytesSent?: number;
    readonly bytesReceived?: number;
}

/** Every peer the page knows at the reading; none on a page that knows no RTC peer. */
export interface RallarBlackBoxRtcPaths {
    /** The page's own id among its peers; absent on a page whose session is gone. */
    readonly sessionId?: string;
    readonly peers: readonly RallarBlackBoxRtcPeerPath[];
}

export interface RallarBlackBoxIndexedDbStoreCensus {
    readonly name: string;
    readonly rows: number;
}

export interface RallarBlackBoxIndexedDbDatabaseCensus {
    readonly name: string;
    readonly version: number;
    readonly stores: readonly RallarBlackBoxIndexedDbStoreCensus[];
}

export interface RallarBlackBoxIndexedDbCensus {
    readonly databases: readonly RallarBlackBoxIndexedDbDatabaseCensus[];
    /** Databases the page listed but could not count: deleted since the listing, or failing to open or count. */
    readonly uncounted: readonly string[];
}

/**
 * Chromium's `performance.memory`, quantized unless the browser runs with `--enable-precise-memory-info`, read after
 * the page's collector ran where it exposes one (`--js-flags=--expose-gc`).
 */
export interface RallarBlackBoxPageHeap {
    readonly usedJSHeapSize: number;
    readonly totalJSHeapSize: number;
    readonly jsHeapSizeLimit: number;
    /** Whether a full collection ran immediately before the reading: the same field the API's heap sample carries. */
    readonly forcedGc: boolean;
}

/**
 * The page's storage and heap. Two readings can be absent: `indexedDb` where the page has no IndexedDB or no
 * `indexedDB.databases()` to list it, and `pageHeap` outside Chromium, the one runtime with `performance.memory`.
 * Chromium without `--enable-precise-memory-info` still answers, but in coarse buckets no heap slope can be read from.
 */
export interface RallarBlackBoxBrowserCensus {
    /** Every database of the page's origin, which the headless worker gives each agent a browser context of its own for. */
    readonly indexedDb?: RallarBlackBoxIndexedDbCensus;
    readonly pageHeap?: RallarBlackBoxPageHeap;
}

export interface RallarBlackBoxTestStatsSnapshot {
    readonly resultRetention: { readonly retainedResults: number; readonly releasedResults: number; };
    readonly eventHistory: RallarBlackBoxEventHistory;
    readonly atEpochMs: number;
    readonly runId?: string;
    readonly agentId?: string;
    readonly status: RallarBlackBoxTestRuntimeStatus;
    readonly counters: Readonly<{
        commands: number;
        events: number;
        failures: number;
        messages: number;
        diagnostics: number;
        reconnects?: number;
    }>;
    readonly lastCommandId?: string;
    readonly lastEventAtEpochMs?: number;
    readonly commandLatency?: Readonly<{
        count: number;
        minMs?: number;
        maxMs?: number;
        averageMs?: number;
        lastMs?: number;
    }>;
    readonly rallar?: Readonly<{
        connected?: boolean;
        actor?: string;
        sessionId?: string;
        roomId?: string;
        transport?: RallarBlackBoxTestTransport;
        peerCount?: number;
        laneHealth?: ApiJsonValue;
        /**
         * The page's session ledger, read through `rallar.messages.readUsage()` (D180), and its ordering snapshots.
         * The `stats` command reads it, and so do the control client's periodic stats while a recipe runs. Absent before
         * the page connects, on a runtime that drives no Rallar page, in a periodic stats whose ledger reading failed or
         * did not settle in time, and in every other stats and the final report, which read no page.
         */
        alm?: RallarBlackBoxTestAlmUsage;
        /**
         * The congestion decisions the page counted since its last `close` (D186). It is read where `alm` is, and absent
         * by its own failure.
         */
        congestion?: ALCongestionCounters;
        /**
         * How the page reaches each RTC peer. It is read where `alm` is, and absent by its own failure, which fails no
         * `stats` command.
         */
        rtcPaths?: RallarBlackBoxRtcPaths;
    }>;
    /**
     * The page's census, present only in the stats the control client sends every `browserCensusIntervalMs` while the
     * census is on; absent from every other stats, from the `stats` command's result and from the final report.
     */
    readonly browser?: RallarBlackBoxBrowserCensus;
    readonly load?: Readonly<{
        loopCount: number;
        latestLoopCommandId?: string;
        latestPacing?: Omit<RallarBlackBoxTestLoopPacingSummary, 'iterations'>;
        latestSends?: Omit<RallarBlackBoxTestLoopSendSummary, 'observations'>;
        thresholdFailures?: readonly RallarBlackBoxTestLoopThresholdFailure[];
        streamCount?: number;
        latestStreamCommandId?: string;
        latestStream?: Omit<RallarBlackBoxTestRtcStreamResultValue, 'observations'>;
    }>;
}

/** The stats beside a running recipe, with why a page reading is missing from it: one text for each. */
export interface RallarBlackBoxRecipeStats {
    readonly stats: RallarBlackBoxTestStatsSnapshot;
    readonly readingFailures: readonly string[];
}

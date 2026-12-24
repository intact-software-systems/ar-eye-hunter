import type { ALCongestionCounters } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { decodeALCongestionCounters } from '../../../../../alm/decode-al-congestion-counters.ts';
import { decodeRallarBlackBoxTestAlmUsage } from '../../../../../alm/decode-rallar-black-box-test-alm-usage.ts';
import { decodeRallarBlackBoxRtcPaths } from '../../../../../runtime/decode-rallar-black-box-rtc-paths.ts';
import { decodeFiniteNumber, decodeRecord } from '../../../../../runtime/decode-runtime-result-values.ts';
import type {
    RallarBlackBoxRtcPaths,
    RallarBlackBoxTestAlmUsage
} from '../../../../../runtime/runtime-stats-contracts.ts';
import { STATS_TOPIC } from '../../../../../runtime/stats-topics.ts';

/** One stats of an agent's page. A reading is `undefined` where the page gave none or it is not whole. */
export interface PublicationWorkloadStatsSample {
    readonly agentId: string;
    readonly atEpochMs: number;
    readonly alm: RallarBlackBoxTestAlmUsage | undefined;
    readonly congestion: ALCongestionCounters | undefined;
    readonly rtcPaths: RallarBlackBoxRtcPaths | undefined;
}

/** Every stats with a page reading, periodic or of a `stats` command, each page's by its own clock. */
export function decodePublicationWorkloadStatsSamples(
    eventRows: readonly ApiJsonValue[]
): readonly PublicationWorkloadStatsSample[] {
    return eventRows.flatMap(decodeStatsSample).toSorted((left, right) => left.atEpochMs - right.atEpochMs);
}

function decodeStatsSample(row: ApiJsonValue): readonly PublicationWorkloadStatsSample[] {
    const { agentId, value } = decodeRecord(row);
    const { topic, payload } = decodeRecord(value);
    if (topic !== STATS_TOPIC || typeof agentId !== 'string') {
        return [];
    }
    const stats = decodeRecord(payload);
    const readings = decodeRecord(stats.rallar);
    const atEpochMs = decodeFiniteNumber(stats.atEpochMs);
    const alm = decodeRallarBlackBoxTestAlmUsage(readings.alm).right;
    const congestion = decodeALCongestionCounters(readings.congestion).right;
    const rtcPaths = decodeRallarBlackBoxRtcPaths(readings.rtcPaths).right;
    return atEpochMs === undefined || (alm === undefined && congestion === undefined && rtcPaths === undefined)
        ? []
        : [{ agentId, atEpochMs, alm, congestion, rtcPaths }];
}

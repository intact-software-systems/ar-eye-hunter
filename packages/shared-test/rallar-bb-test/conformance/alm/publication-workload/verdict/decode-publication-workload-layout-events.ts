import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { RallarBlackBoxTestRecord } from '../../../../rallar-black-box-test-contracts.ts';
import {
    decodeFiniteNumber,
    decodeNonNegativeInteger,
    decodeRecord
} from '../../../../runtime/decode-runtime-result-values.ts';

export const PUBLICATION_WORKLOAD_LAYOUT_TOPIC = 'rallar.browser.formation.layout';

/** One page's log that a layout of its room was planned, that it routes by it from then on, or that it no longer does. */
export interface PublicationWorkloadLayoutEvent {
    readonly agentId: string;
    readonly kind: 'layoutPlanned' | 'layoutAccepted' | 'layoutRemoved';
    /** The layout's whole identity: two layouts of one room can share a version. */
    readonly layoutKey: string;
    readonly version: number;
    readonly atEpochMs: number;
}

/** The layout events of the agents `offsetsMs` names, which puts each agent's own clock on the point's. */
export function decodePublicationWorkloadLayoutEvents(
    eventRows: readonly ApiJsonValue[],
    offsetsMs: ReadonlyMap<string, number>
): readonly PublicationWorkloadLayoutEvent[] {
    return eventRows.flatMap((row) => {
        const { agentId, atEpochMs, value } = decodeRecord(row);
        const { topic, payload } = decodeRecord(value);
        if (topic !== PUBLICATION_WORKLOAD_LAYOUT_TOPIC || typeof agentId !== 'string') {
            return [];
        }
        const { kind, role, identity } = decodeRecord(decodeRecord(payload).data);
        const version = decodeNonNegativeInteger(decodeRecord(identity).version);
        const loggedAtEpochMs = decodeFiniteNumber(atEpochMs);
        const offsetMs = offsetsMs.get(agentId);
        // A page logs a planned layout removed too, each time it accepts one.
        const isRemoved = kind === 'layoutRemoved' && role === 'accepted';
        return (kind === 'layoutPlanned' || kind === 'layoutAccepted' || isRemoved) && version !== undefined &&
                loggedAtEpochMs !== undefined && offsetMs !== undefined
            ? [{
                agentId,
                kind,
                layoutKey: toPublicationWorkloadLayoutKey(decodeRecord(identity)),
                version,
                atEpochMs: loggedAtEpochMs + offsetMs
            }]
            : [];
    });
}

export function toPublicationWorkloadLayoutKey(
    { groupRevision, presenceRevision, version }: RallarBlackBoxTestRecord
): string {
    return JSON.stringify([groupRevision, presenceRevision, version]);
}

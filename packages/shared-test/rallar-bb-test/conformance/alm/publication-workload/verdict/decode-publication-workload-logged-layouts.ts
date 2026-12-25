import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { isNonEmptyText } from '../../../../distributed-artifact-analysis/artifact-json-value-guards.ts';
import type { RallarBlackBoxTestRecord } from '../../../../rallar-black-box-test-contracts.ts';
import { decodeRecord } from '../../../../runtime/decode-runtime-result-values.ts';

import { toPublicationWorkloadLayoutKey } from './decode-publication-workload-layout-events.ts';

export const PUBLICATION_WORKLOAD_FORMATION_TOPIC = 'rallar.browser.formation.changed';

/** The layouts one formation row can state, each with its edges. */
const LAYOUT_ROLES = ['accepted', 'planned'] as const;

/** The sessions each session of a layout hands a frame on to. */
export type PublicationWorkloadNextHops = Readonly<Record<string, readonly string[]>>;

export interface PublicationWorkloadFormationRow {
    readonly agentId: string;
    /** What the page logged under the formation topic. */
    readonly detail: RallarBlackBoxTestRecord;
}

/** A layout as one page logged it with its edges. */
export interface PublicationWorkloadLoggedLayout {
    readonly agentId: string;
    readonly layoutKey: string;
    readonly nextHops: PublicationWorkloadNextHops;
}

/** Every layout the rows state with edges that can be read, as often as they do. */
export function decodePublicationWorkloadLoggedLayouts(
    rows: readonly PublicationWorkloadFormationRow[]
): readonly PublicationWorkloadLoggedLayout[] {
    return rows.flatMap(({ agentId, detail }) =>
        LAYOUT_ROLES.flatMap((role) => {
            const { identity, overlay } = decodeRecord(detail[role]);
            const { nextHopsBySessionId } = decodeRecord(overlay);
            return isNextHops(nextHopsBySessionId)
                ? [{
                    agentId,
                    layoutKey: toPublicationWorkloadLayoutKey(decodeRecord(identity)),
                    nextHops: nextHopsBySessionId
                }]
                : [];
        })
    );
}

/** The fields of a formation row that hold edges, none of which is read where one hop cannot be. */
export function toPublicationWorkloadUnreadableEdgeFields(detail: RallarBlackBoxTestRecord): readonly string[] {
    return LAYOUT_ROLES.filter((role) => {
        const { nextHopsBySessionId } = decodeRecord(decodeRecord(detail[role]).overlay);
        return nextHopsBySessionId !== undefined && !isNextHops(nextHopsBySessionId);
    }).map((role) => `${role}.overlay.nextHopsBySessionId`);
}

/** One layout has the same edges at every page, so of two readings of it one is wrong, and which is not on record. */
export function validatePublicationWorkloadLoggedLayouts(
    layouts: readonly PublicationWorkloadLoggedLayout[]
): readonly string[] {
    return [...Map.groupBy(layouts, ({ layoutKey }) => layoutKey)].flatMap(([layoutKey, logged]) => {
        const readings = new Set(logged.map(({ nextHops }) => toUnorderedText(nextHops)));
        const agentIds = [...new Set(logged.map(({ agentId }) => agentId))].toSorted();
        return readings.size === 1
            ? []
            : [
                `events.jsonl holds ${readings.size} different sets of edges for the layout ${layoutKey}, which ` +
                `${agentIds.join(', ')} logged`
            ];
    });
}

function isNextHops(value: unknown): value is PublicationWorkloadNextHops {
    return isApiJsonObject(value) &&
        Object.values(value).every((hops) => Array.isArray(hops) && hops.every(isNonEmptyText));
}

function toUnorderedText(nextHops: PublicationWorkloadNextHops): string {
    return JSON.stringify(
        Object.keys(nextHops).toSorted().map((sessionId) => [sessionId, nextHops[sessionId].toSorted()])
    );
}

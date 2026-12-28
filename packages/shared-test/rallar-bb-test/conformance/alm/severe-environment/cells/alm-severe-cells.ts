import {
    ALM_CONFORMANCE_CARRIERS,
    ALM_CONFORMANCE_FALLBACK_CARRIERS,
    type AlmConformanceCarrier
} from '../../alm-conformance-carriers.ts';
import { ALM_CONFORMANCE_THREE_AGENT_ROLES, type AlmConformanceRole } from '../../alm-conformance-roles.ts';
import type { AlmConformanceLaneFamily } from '../../alm-conformance-scenario-definition.ts';

/** One existing cell of the conformance lane that a run of the profile runs after its stream. */
export interface AlmSevereCell {
    readonly scenarioKey: string;
    readonly feature: 'receipts' | 'ordering' | 'carrier hand-over' | 'rejoin after a reload';
    readonly laneFamily: Extract<AlmConformanceLaneFamily, 'two-agent' | 'three-agent'>;
    /** Each plays on a page of its own. */
    readonly roles: readonly AlmConformanceRole[];
    readonly carriers: readonly AlmConformanceCarrier[];
}

/**
 * One cell for each feature: the smallest whose proof still needs the network once its roles are armed. The one send of
 * `delivery-baseline` or `fallback-within-deadline` leaves its page within milliseconds of that, before the network can
 * change.
 *
 * - `missing-recipient-retry`: a receipt that needs a second copy of its send.
 * - `edge-order-stream`: eight sends handed over in the order they were sent, the third arriving before the second.
 * - `hand-over-mid-stream`: ten ordered sends, of which four leave RTC for WS.
 * - `delivery-reload`: a stored send that a reloaded page restores, reconnects with and delivers.
 */
const ALM_SEVERE_CELLS: readonly AlmSevereCell[] = [
    {
        scenarioKey: 'missing-recipient-retry',
        feature: 'receipts',
        laneFamily: 'three-agent',
        roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
        carriers: ALM_CONFORMANCE_CARRIERS
    },
    {
        scenarioKey: 'edge-order-stream',
        feature: 'ordering',
        laneFamily: 'two-agent',
        roles: ['sender', 'receiver'],
        carriers: ALM_CONFORMANCE_CARRIERS
    },
    {
        scenarioKey: 'hand-over-mid-stream',
        feature: 'carrier hand-over',
        laneFamily: 'three-agent',
        roles: ALM_CONFORMANCE_THREE_AGENT_ROLES,
        carriers: ALM_CONFORMANCE_FALLBACK_CARRIERS
    },
    {
        scenarioKey: 'delivery-reload',
        feature: 'rejoin after a reload',
        laneFamily: 'two-agent',
        roles: ['sender', 'receiver'],
        carriers: ALM_CONFORMANCE_CARRIERS
    }
];

/** The cells of a run over the carrier, in the order it runs them. */
export function resolveAlmSevereCells(carrier: AlmConformanceCarrier): readonly AlmSevereCell[] {
    return ALM_SEVERE_CELLS.filter(({ carriers }) => carriers.includes(carrier));
}

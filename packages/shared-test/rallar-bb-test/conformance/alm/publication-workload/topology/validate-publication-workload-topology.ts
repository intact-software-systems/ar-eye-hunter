import type { EffectiveGroupTopologyConfig } from '@shared/api/graph-topology-management-types.ts';
import { RALLAR_RTC_TOPOLOGY_KINDS, type RallarRtcTopologyKind } from '@shared/api/overlay-topology.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { decodeEffectiveGroupTopologyConfig } from '../../../../../black-box-runner/topology-churn/decode-effective-group-topology-config.ts';

import { toPublicationWorkloadIssue } from '../to-publication-workload-issue.ts';

/**
 * What a point holds its room's topology to, stated outright: nothing, so a point that takes whatever its API plans
 * names that it does, or the config and the layout the point was chosen for.
 */
export type PublicationWorkloadTopology = PublicationWorkloadTopologyNotChecked | PublicationWorkloadStatedTopology;

export interface PublicationWorkloadTopologyNotChecked {
    readonly kind: 'not-checked';
}

/**
 * The room's owner sets nothing: it reads what the API gives the room and its run fails where that is not this. A
 * setting another run left on the API, or a room config another caller wrote, is then a failed run and not a
 * measurement of another layout.
 */
export interface PublicationWorkloadStatedTopology {
    readonly kind: 'stated';
    /** Every field of the room's effective topology config, as its config route answers it. */
    readonly effective: EffectiveGroupTopologyConfig;
    /** The kind of the accepted layout the settled room carries the window on. */
    readonly layout: RallarRtcTopologyKind;
}

const PUBLICATION_WORKLOAD_TOPOLOGY_KINDS: readonly string[] = ['not-checked', 'stated'];
const PUBLICATION_WORKLOAD_LAYOUT_KINDS: readonly string[] = RALLAR_RTC_TOPOLOGY_KINDS;

/** What a topology is checked against besides its own fields. */
export interface PublicationWorkloadTopologyBounds {
    /** Whether subscribers of the point leave and return, of membership or of subscription. */
    readonly churns: boolean;
}

/**
 * The topology's own kind, then a stated topology's config and its layout, and its rule against churn. Whether the
 * stated config plans the room's size as the stated layout is the API's planning rule, which the owner's read of the
 * settled room answers in the run.
 */
export function validatePublicationWorkloadTopology(
    topology: PublicationWorkloadTopology,
    bounds: PublicationWorkloadTopologyBounds
): readonly RallarValidationIssue[] {
    if (!PUBLICATION_WORKLOAD_TOPOLOGY_KINDS.includes(topology.kind)) {
        return [toPublicationWorkloadIssue(
            '$.topology',
            'invalid-topology',
            `Expected a topology of kind ${PUBLICATION_WORKLOAD_TOPOLOGY_KINDS.join(' or ')}.`
        )];
    }
    if (topology.kind !== 'stated') {
        return [];
    }
    return [...validateStatedTopology(topology), ...(bounds.churns ? [createChurnIssue()] : [])];
}

/**
 * The owner's layout read stands between the setup-complete barrier and its first frame, while a churner's cycles
 * start at that barrier and its count assumes the frames do.
 */
function createChurnIssue(): RallarValidationIssue {
    return toPublicationWorkloadIssue(
        '$.topology',
        'stated-topology-with-churn',
        'Expected no churn in a point that states its topology: the owner\'s layout read delays the first frame a ' +
            'churner\'s first stretch is counted from.'
    );
}

/** A config that is no effective config could match no answer of the API, so its run could never pass. */
function validateStatedTopology(topology: PublicationWorkloadStatedTopology): readonly RallarValidationIssue[] {
    const effectiveIssue = decodeEffectiveGroupTopologyConfig(topology.effective).left;
    return [
        ...(effectiveIssue === undefined
            ? []
            : [toPublicationWorkloadIssue('$.topology.effective', 'invalid-topology-effective', `${effectiveIssue}.`)]),
        ...(PUBLICATION_WORKLOAD_LAYOUT_KINDS.includes(topology.layout)
            ? []
            : [toPublicationWorkloadIssue(
                '$.topology.layout',
                'invalid-topology-layout',
                `Expected a layout of kind ${PUBLICATION_WORKLOAD_LAYOUT_KINDS.join(', ')}.`
            )])
    ];
}

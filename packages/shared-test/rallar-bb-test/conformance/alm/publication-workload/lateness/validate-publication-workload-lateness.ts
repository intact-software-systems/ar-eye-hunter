import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

import { toPublicationWorkloadIssue } from '../to-publication-workload-issue.ts';
import type { PublicationWorkloadParameters } from '../validate-publication-workload-parameters.ts';

/**
 * Whether each publisher's page reads the lateness of its stage's boundaries: stated outright, so a point that does not
 * names that it does not.
 */
export type PublicationWorkloadLateness = PublicationWorkloadLatenessNotMeasured | PublicationWorkloadLatenessMeasured;

export interface PublicationWorkloadLatenessNotMeasured {
    readonly kind: 'not-measured';
}

/**
 * Every publisher's page records ALM diagnostics, and the record reads from them when each opportunity of the stage's
 * lane ran against when it was due.
 */
export interface PublicationWorkloadLatenessMeasured {
    readonly kind: 'measured';
}

/**
 * How a point's sends meet its publication cadence: `below-cadence` sends less often than one value a cadence, so every
 * frame finds its own opportunity; `at-or-above-cadence` sends at least that often, so the stage hands on the newest
 * value at each opportunity, and how many it admits depends on the lateness of its boundaries.
 */
export type PublicationWorkloadOffer = 'below-cadence' | 'at-or-above-cadence';

/** The fields a point's offer is checked against, each `undefined` where it breaks its own bound. */
export interface PublicationWorkloadLatenessBounds {
    readonly offer: PublicationWorkloadOffer | undefined;
    readonly retainNewest: number | undefined;
}

const PUBLICATION_WORKLOAD_LATENESS_KINDS: readonly string[] = ['not-measured', 'measured'];

/** A send interval not longer than the cadence offers at or above it. */
export function computePublicationWorkloadOffer(
    parameters: Pick<PublicationWorkloadParameters, 'publishIntervalMs' | 'publication'>
): PublicationWorkloadOffer {
    return parameters.publishIntervalMs <= parameters.publication.cadenceMs ? 'at-or-above-cadence' : 'below-cadence';
}

/**
 * Every issue of the lateness: its own kind, then the rules of a point at or above the cadence. Such a point measures
 * its lateness, retains one value of its stream, and has no loss and no churn: the seed's draws and a churner's owed
 * frames assume every offered frame is handed on, and with more than one retained value an opportunity hands on
 * several. A granted topic is allowed. Only the rule that the point measures depends on the kind, so a lateness of
 * neither kind still reports the other three.
 */
export function validatePublicationWorkloadLateness(
    parameters: Pick<
        PublicationWorkloadParameters,
        'lateness' | 'publishIntervalMs' | 'publication' | 'loss' | 'churn'
    >,
    bounds: PublicationWorkloadLatenessBounds
): readonly RallarValidationIssue[] {
    const ownIssue = PUBLICATION_WORKLOAD_LATENESS_KINDS.includes(parameters.lateness.kind)
        ? undefined
        : toPublicationWorkloadIssue(
            '$.lateness',
            'invalid-lateness',
            `Expected a lateness of kind ${PUBLICATION_WORKLOAD_LATENESS_KINDS.join(' or ')}.`
        );
    return [
        ownIssue,
        ...(bounds.offer === 'at-or-above-cadence'
            ? validateOfferAtOrAboveCadence(parameters, { retainNewest: bounds.retainNewest, kindIsValid: !ownIssue })
            : [])
    ].filter((issue) => issue !== undefined);
}

/** What the rules of a point at or above the cadence read beside the point: each is checked only where it holds. */
interface OfferAtOrAboveCadenceBounds {
    readonly retainNewest: number | undefined;
    /** A lateness of neither kind states nothing about measuring, so the rule that the point measures is not checked. */
    readonly kindIsValid: boolean;
}

function validateOfferAtOrAboveCadence(
    parameters: Pick<
        PublicationWorkloadParameters,
        'lateness' | 'publishIntervalMs' | 'publication' | 'loss' | 'churn'
    >,
    { retainNewest, kindIsValid }: OfferAtOrAboveCadenceBounds
): readonly RallarValidationIssue[] {
    const { lateness, publishIntervalMs, publication, loss, churn } = parameters;
    return [
        !kindIsValid || lateness.kind === 'measured' ? undefined : toPublicationWorkloadIssue(
            '$.publishIntervalMs',
            'offer-at-or-above-cadence-unmeasured',
            `Expected lateness measured at a send interval of ${publishIntervalMs} ms, not longer than the publication ` +
                `cadence of ${publication.cadenceMs} ms: the stage then admits fewer frames than it is offered, by the ` +
                'lateness of its boundaries.'
        ),
        retainNewest === undefined || retainNewest === 1 ? undefined : toPublicationWorkloadIssue(
            '$.publication.retainNewest',
            'offer-at-or-above-cadence-retains-several',
            'Expected one retained value at or above the cadence: with more, an opportunity hands on several values.'
        ),
        loss.kind !== 'seeded' ? undefined : toPublicationWorkloadIssue(
            '$.loss',
            'offer-at-or-above-cadence-with-loss',
            'Expected no loss at or above the cadence: the seed\'s draws assume every offered frame is handed on.'
        ),
        churn.kind !== 'cycles' ? undefined : toPublicationWorkloadIssue(
            '$.churn',
            'offer-at-or-above-cadence-with-churn',
            'Expected no churn at or above the cadence: a churner\'s owed frames assume every offered frame is handed on.'
        )
    ].filter((issue) => issue !== undefined);
}

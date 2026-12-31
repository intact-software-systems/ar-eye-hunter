import type { ALNackReason } from '../../al-contracts/al-control.ts';

/** The NACK reasons that speak for one recipient and place it outside the message's audience. */
export type ALOutsideAudienceNackReason = Extract<ALNackReason, 'not-subscribed' | 'before-entry'>;

/**
 * A NACK that speaks for one recipient and places it outside the message's audience: `not-subscribed`, or
 * `before-entry`, which a page of a build before D1494 sends for a copy below its position. It never ends a receipt by itself, but it may be the commit that leaves a receipt owing nobody: complete, or ended for the refusals it
 * holds.
 */
export function isALOutsideAudienceNackReason(reason: ALNackReason): reason is ALOutsideAudienceNackReason {
    return reason === 'not-subscribed' || reason === 'before-entry';
}

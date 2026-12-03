import type { ALNackReason } from '../../al-contracts/al-control.ts';

/**
 * A NACK by which its sender refuses the message for good: `expired`, `unauthorized`, `stale`, `resync-required`,
 * `membership-fenced`, `held-by-other`, `unsupported` or `no-publish-grant`. The hop will refuse every resend of the
 * message. An outside-audience NACK (`not-subscribed`, `before-entry`) speaks for one recipient's audience instead, so
 * it is never one.
 */
export function isALTerminalNackReason(reason: ALNackReason): boolean {
    return reason === 'expired' || reason === 'unauthorized' || reason === 'stale' || reason === 'resync-required' ||
        reason === 'membership-fenced' || reason === 'held-by-other' || reason === 'unsupported' ||
        reason === 'no-publish-grant';
}

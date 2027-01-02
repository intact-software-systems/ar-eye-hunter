import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALSupersedenceAlgo } from '../../al-contracts/al-policy.ts';
import { findUnsupportedDirectHandOverSetting } from '../../al-contracts/publication/find-unsupported-direct-hand-over-setting.ts';

/**
 * The first setting of a message that the server's direct delivery cannot keep, or `undefined`. `supersedence` is the one
 * the message may ask for: `latest-wins` only where its recipients keep the newest value themselves, as they do for a live
 * one.
 */
export function findUnsupportedDirectDeliverySetting(
    message: ALMessage,
    supersedence: ALSupersedenceAlgo
): string | undefined {
    return findUnsupportedDirectHandOverSetting(message, supersedence) ??
        (message.proof === undefined ? undefined : 'a publication proof');
}

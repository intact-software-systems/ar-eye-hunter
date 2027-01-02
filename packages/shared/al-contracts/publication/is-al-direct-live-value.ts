import type { ALMessage } from '../al-contract.ts';
import { findUnsupportedDirectHandOverSetting } from './find-unsupported-direct-hand-over-setting.ts';
import { isALVolatileBestEffortPublication } from './is-al-volatile-best-effort-publication.ts';

/**
 * Whether a page sends the message and hands it on at once, as every value of a live channel (D1527, D1529). One that
 * asks for more, such as a receipt, an order or the replacement of a message it names, takes a lane, which can keep that.
 */
export function isALDirectLiveValue(msg: ALMessage): boolean {
    return isALVolatileBestEffortPublication(msg) && msg.qos?.supersedence?.opts?.replacesMsgId === undefined &&
        findUnsupportedDirectHandOverSetting(msg, 'latest-wins') === undefined;
}

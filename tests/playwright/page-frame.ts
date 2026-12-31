import { toALJsonText } from '../../packages/shared-test/shared/to-al-json-text.ts';

/** What carried a frame to or from a page. */
export type FrameCarrier = 'ws' | 'rtc';
export type FrameDirection = 'sent' | 'received';
export type FramePayload = string | Blob | ArrayBuffer | ArrayBufferView;

/**
 * The text of a WebSocket's or a data channel's frame, a message in the slim form as JSON; undefined for a blob. A page
 * gets it from `bundlePageFrameScript`.
 */
export function toFrameText(payload: FramePayload): string | undefined {
    if (typeof payload === 'string') {
        return toALJsonText(payload);
    }
    return payload instanceof Blob ? undefined : toALJsonText(new TextDecoder().decode(payload));
}

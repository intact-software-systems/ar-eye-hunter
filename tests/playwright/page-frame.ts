/** What carried a frame to or from a page. */
export type FrameCarrier = 'ws' | 'rtc';
export type FrameDirection = 'sent' | 'received';
export type FramePayload = string | Blob | ArrayBuffer | ArrayBufferView;

/**
 * The text of a WebSocket's or a data channel's frame; undefined for a blob. It runs in the page: an init script
 * carries its source, so it may use only its own argument and the page's globals.
 */
export function toFrameText(payload: FramePayload): string | undefined {
    if (typeof payload === 'string') {
        return payload;
    }
    return payload instanceof Blob ? undefined : new TextDecoder().decode(payload);
}

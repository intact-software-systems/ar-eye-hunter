import type { Page } from '@playwright/test';

export async function installReplyInterruption(guest: Page) {
    await guest.addInitScript(() => {
        let dropReplies = false;
        window.addEventListener('drop-replies', () => {
            dropReplies = true;
        }, { once: true });
        window.addEventListener('offline', () => {
            dropReplies = false;
        }, { once: true });
        function interrupt(channel: EventTarget) {
            channel.addEventListener('message', (event) => {
                if (dropReplies) {
                    event.stopImmediatePropagation();
                }
            }, { capture: true });
        }
        window.WebSocket = class extends WebSocket {
            constructor(url: string | URL, protocols?: string | string[]) {
                super(url, protocols);
                interrupt(this);
            }
        };
        window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(configuration?: RTCConfiguration) {
                super(configuration);
                this.addEventListener('datachannel', (event) => interrupt(event.channel));
            }
            override createDataChannel(label: string, options?: RTCDataChannelInit) {
                const channel = super.createDataChannel(label, options);
                interrupt(channel);
                return channel;
            }
        };
    });
}

export async function interruptRepliesUntilOffline(guest: Page) {
    await guest.evaluate(() => window.dispatchEvent(new Event('drop-replies')));
}

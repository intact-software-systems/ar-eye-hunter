import type { RallarBlackBoxBrowserRallarRuntime } from '../../shared-test/rallar-bb-test/browser/browser-command-contracts.ts';

type BrowserRallarRequiredTestMethods = Pick<
    RallarBlackBoxBrowserRallarRuntime,
    | 'authenticate'
    | 'sendMessage'
    | 'observeDelivery'
    | 'cancelDelivery'
    | 'readReceipts'
    | 'awaitReply'
    | 'reply'
    | 'subscribeTopic'
    | 'unsubscribeTopic'
    | 'readTopicSubscriptions'
    | 'submitControl'
    | 'injectFault'
    | 'readStorageCounters'
    | 'readAlmUsage'
    | 'readCongestionCounters'
    | 'readRtcPaths'
    | 'waitForRoom'
>;

/** Supplies required browser-runtime methods that a focused test does not exercise; its page never connects. */
export function createBrowserRallarRequiredMethodsTestDouble(): BrowserRallarRequiredTestMethods {
    const unsupported = (): Promise<never> => {
        return Promise.reject(
            new Error('This browser Rallar runtime double does not implement the requested operation.')
        );
    };
    return {
        authenticate: unsupported,
        sendMessage: unsupported,
        observeDelivery: unsupported,
        cancelDelivery: unsupported,
        readReceipts: unsupported,
        awaitReply: unsupported,
        reply: unsupported,
        subscribeTopic: unsupported,
        unsubscribeTopic: unsupported,
        readTopicSubscriptions: unsupported,
        submitControl: unsupported,
        injectFault: unsupported,
        readStorageCounters: unsupported,
        readAlmUsage: async () => undefined,
        readCongestionCounters: async () => undefined,
        readRtcPaths: async () => undefined,
        waitForRoom: unsupported
    };
}

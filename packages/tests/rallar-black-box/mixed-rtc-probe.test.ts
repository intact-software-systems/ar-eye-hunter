import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { probeBrowser } from '../../../scripts/hosted-rallar/mixed-rtc/github-shards/probe-browser.ts';

const browser = vi.hoisted(() => ({
    connected: false,
    async newContext() {
        vi.advanceTimersByTime(17);
        return { newPage: async () => ({ evaluate: (run: () => void) => run() }) };
    },
    async close() {
        vi.advanceTimersByTime(21);
        this.connected = false;
    }
}));
vi.mock('playwright', () => ({
    chromium: {
        async launch() {
            vi.advanceTimersByTime(82);
            browser.connected = true;
            return browser;
        }
    }
}));

let channelCreated = false;
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    channelCreated = false;
    vi.stubGlobal(
        'RTCPeerConnection',
        class {
            createDataChannel() {
                channelCreated = true;
                return { close() {} };
            }
            close() {}
        }
    );
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('reports only the launch, RTC creation and cleanup times after closing the browser', async () => {
    const result = await probeBrowser();
    expect(channelCreated).toBe(true);
    expect(browser.connected).toBe(false);
    expect(result).toEqual({ launchMs: 82, rtcMs: 17, cleanupMs: 21 });
});

it('closes Chromium even when RTC data channel creation fails', async () => {
    vi.stubGlobal(
        'RTCPeerConnection',
        class {
            createDataChannel() {
                throw new Error('channel unavailable');
            }
            close() {}
        }
    );
    await expect(probeBrowser()).rejects.toThrow('channel unavailable');
    expect(browser.connected).toBe(false);
});

it('rejects an unsuccessful browser shutdown', async () => {
    vi.spyOn(browser, 'close').mockRejectedValueOnce(new Error('cleanup failed'));
    await expect(probeBrowser()).rejects.toThrow('cleanup failed');
});

import type { Page } from '@playwright/test';

import { observeRtcChannels } from './observe-rtc-channels.ts';

declare global {
    interface Window {
        directMessages: { withheld: boolean; lost: number; };
    }
}

export interface DirectMessageFault {
    setWithheld(withheld: boolean): Promise<void>;
    /** How many messages the page lost to the fault. */
    countLost(): Promise<number>;
}

/**
 * Lets a test drop every message that reaches this page straight from another browser. The links stay open, so no sender
 * can tell. Call it before the page joins a room.
 */
export async function withholdDirectMessages(page: Page): Promise<DirectMessageFault> {
    const script = `window.directMessages = { withheld: false, lost: 0 };
        (${observeRtcChannels})((channel, direction) => {
            if (direction === 'received' && window.directMessages.withheld) {
                window.directMessages.lost++;
                return 'withhold';
            }
        });`;
    await page.addInitScript(script);
    await page.evaluate(script);
    return {
        setWithheld: (withheld) =>
            page.evaluate((value) => {
                window.directMessages.withheld = value;
            }, withheld),
        countLost: () => page.evaluate(() => window.directMessages.lost)
    };
}

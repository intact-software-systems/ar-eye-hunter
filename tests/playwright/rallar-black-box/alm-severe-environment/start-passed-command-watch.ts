import type { CDPSession, Page } from '@playwright/test';

import { ALM_SEVERE_COMMAND_RESULT_TOPIC } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/record/decode-alm-severe-page-events.ts';
import { parseControlClientMessage } from '../../../../packages/shared-test/rallar-bb-test/control-protocol.ts';
import { decodeRecord } from '../../../../packages/shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

export interface AwaitedCommand {
    readonly page: Page;
    readonly commandId: string;
}

export interface PassedCommandWatch {
    /** Resolves once every page reported that its command passed; never where one did not. */
    readonly allPassed: Promise<void>;
    stop(): Promise<void>;
}

/**
 * Sees each page report its command to the control server, as the page's own browser sends the frame. The control
 * server's journal states the same up to 0.3 s later, which is as long as a short cell sends.
 */
export async function startPassedCommandWatch(commands: readonly AwaitedCommand[]): Promise<PassedCommandWatch> {
    const allPassed = Promise.withResolvers<void>();
    const awaited = new Set(commands.map(({ commandId }) => commandId));
    const sessions = await Promise.all(commands.map(async ({ page, commandId }): Promise<CDPSession> => {
        const session = await page.context().newCDPSession(page);
        session.on('Network.webSocketFrameSent', ({ response: { payloadData } }) => {
            if (isPassedCommandFrame(payloadData, commandId)) {
                awaited.delete(commandId);
                if (awaited.size === 0) {
                    allPassed.resolve();
                }
            }
        });
        await session.send('Network.enable');
        return session;
    }));
    return {
        allPassed: allPassed.promise,
        stop: async () => {
            await Promise.allSettled(sessions.map((session) => session.detach()));
        }
    };
}

/** Whether a frame a page sent is the event that the command passed. No other frame is parsed: a page sends many. */
export function isPassedCommandFrame(frame: string, commandId: string): boolean {
    if (!frame.includes(commandId)) {
        return false;
    }
    const parsed = parseControlClientMessage(JSON.parse(frame));
    if (!parsed.ok || parsed.envelope.kind !== 'event') {
        return false;
    }
    const event = decodeRecord(parsed.envelope.payload);
    return event.topic === ALM_SEVERE_COMMAND_RESULT_TOPIC && event.commandId === commandId &&
        decodeRecord(event.payload).ok === true;
}

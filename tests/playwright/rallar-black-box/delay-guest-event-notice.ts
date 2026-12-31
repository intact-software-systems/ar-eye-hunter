import { expect, type Page, type Request } from '@playwright/test';
import { toALJsonText } from '@shared-test/shared/to-al-json-text.ts';
import { decodeALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_TRACE_ID_HTTP_HEADER } from '@shared/al-contracts/trace/al-trace-id.ts';
import { decodeViewInvalidationMessage, hasViewInvalidatedTopic } from '@shared/api/views/view-invalidation.ts';

/** Deliver the command's actual private notice after its visible acknowledgement, then observe its canonical reread. */
export async function delayGuestEventNotice(
    page: Page,
    apiBaseUrl: string,
    action: 'issue-transfer' | 'redeem-transfer'
) {
    const received = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let command: Request | undefined;
    page.on('request', (request) => {
        if (
            !command && request.method() === 'POST' &&
            new URL(request.url()).pathname.includes('/event/guest/requests/') &&
            request.postDataJSON().action === action
        ) {
            command = request;
        }
    });
    await page.routeWebSocket((url) => url.host === new URL(apiBaseUrl).host, (socket) => {
        socket.connectToServer().onMessage(async (frame) => {
            const message = command && decodeALMessage(toALJsonText(frame.toString())).right;
            if (
                message && message.id.traceId === command?.headers()[AL_TRACE_ID_HTTP_HEADER] &&
                hasViewInvalidatedTopic(message) &&
                decodeViewInvalidationMessage(message).resource === 'room-event'
            ) {
                received.resolve();
                await release.promise;
            }
            socket.send(frame);
        });
    });
    return async function settleNotice (): Promise<void> {
        await received.promise;
        if (!command) {
            throw new Error('The guest command was not observed.');
        }
        const receipt = await command.response();
        expect(receipt?.ok()).toBe(true);
        const { revision } = await receipt!.json();
        const eventPath = new URL(command.url()).pathname.split('/guest/requests/')[0];
        const reread = page.waitForRequest((request) =>
            request.method() === 'GET' && new URL(request.url()).pathname === eventPath
        );
        release.resolve();
        const view = await (await reread).response();
        expect(view?.ok()).toBe(true);
        expect(await view?.json()).toMatchObject({ revision });
    };
}

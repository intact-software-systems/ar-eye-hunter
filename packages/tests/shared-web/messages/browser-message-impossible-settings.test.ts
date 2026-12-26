import type {
    RallarRtcSendInput,
    RallarTypedMessageSendStrategy,
    RallarWsSendInput
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { BrowserTypedChannelPolicy } from '@shared-web/browser/messages/to-browser-message-send-defaults.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import { RallarValidationError } from '@shared/api/rallar-validation.ts';
import { describe, expect, it } from 'vitest';

import { createBrowserMessageSenderFixture } from './browser-message-sender-fixture.ts';

type SendOptions = Partial<Omit<RallarRtcSendInput<never> & RallarWsSendInput<never>, 'payload' | 'typeId' | 'topicId'>>;

const COMMAND: BrowserTypedChannelPolicy = {
    purpose: 'command',
    access: 'members',
    durability: undefined,
    onStorageUnavailable: 'refuse',
    publication: undefined,
    order: undefined
};
const LATEST_WINS: ALQosPolicyRequest = { supersedence: { algo: 'latest-wins' } };

/** What the page throws at the call, as path and code; an empty list is a send the page takes. */
async function readRefusals(options: SendOptions, strategy: RallarTypedMessageSendStrategy): Promise<readonly string[]> {
    const { sender } = createBrowserMessageSenderFixture();
    try {
        await sender.sendTyped({ typeId: 'app.pose.v1', roomId: 'room', payload: {}, strategy, ...options }, COMMAND);
        return [];
    }
    catch (error) {
        if (error instanceof RallarValidationError) {
            return error.issues.map(({ path, code }) => `${path} ${code}`);
        }
        throw error;
    }
}

describe('a send whose settings can never deliver is refused at the call', () => {
    it.each<{ shape: string; options: SendOptions; refusal: string; }>([
        { shape: 'a lifetime of 0', options: { ttlMs: 0 }, refusal: '$.ttlMs expires-at-once' },
        { shape: 'a hop budget of 0', options: { ttlHops: 0 }, refusal: '$.ttlHops expires-at-once' },
        {
            shape: 'a hop budget of 0 in qos',
            options: { qos: { expiry: { algo: 'ttl-only', opts: { ttlHops: 0 } } } },
            refusal: '$.qos.expiry.opts.ttlHops expires-at-once'
        },
        {
            shape: 'a freshness of 0',
            options: { qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 0 } } } },
            refusal: '$.qos.expiry.opts.maxStalenessMs expires-at-once'
        },
        {
            shape: 'a fixed list the send skips whole',
            options: { recipientPeerIds: ['b', 'c'], exceptPeerIds: ['c', 'b', 'd'] },
            refusal: '$.recipientPeerIds empty-audience'
        }
    ])('$shape, whichever carrier it takes', async ({ options, refusal }) => {
        for (const strategy of ['ws', 'rtc', 'rtc-with-ws-fallback'] as const) {
            expect(await readRefusals(options, strategy), strategy).toEqual([refusal]);
        }
    });

    it('a hop budget of 0 to one peer is refused as any other hop budget is: a peer send takes none', async () => {
        for (const strategy of ['ws', 'rtc', 'rtc-with-ws-fallback', 'ws-then-rtc'] as const) {
            const anyBudget = await readRefusals({ peerId: 'peer-1', ttlHops: 1 }, strategy);

            expect(anyBudget, strategy).toEqual(['$.peerId unsupported']);
            expect(await readRefusals({ peerId: 'peer-1', ttlHops: 0 }, strategy), strategy).toEqual(anyBudget);
        }
    });

    it('a fanout limit of 0 on every strategy that starts on RTC', async () => {
        expect(await readRefusals({ fanoutLimit: 0 }, 'rtc')).toEqual(['$.fanoutLimit invalid-fanout-limit']);
        expect(await readRefusals({ fanoutLimit: 0 }, 'rtc-with-ws-fallback')).toEqual(['$.fanoutLimit invalid-fanout-limit']);
        expect(await readRefusals({ fanoutLimit: 0 }, 'ws-then-rtc')).toEqual(['$.fanoutLimit invalid-fanout-limit']);
        expect(await readRefusals({ fanoutLimit: 0 }, 'ws')).toEqual([]);
    });

    it.each<{ shape: string; options: SendOptions; }>([
        { shape: 'the shortest lifetime', options: { ttlMs: 1 } },
        { shape: 'one hop', options: { ttlHops: 1 } },
        { shape: 'a freshness of 0 that ttl-only never reads', options: { qos: { expiry: { algo: 'ttl-only', opts: { maxStalenessMs: 0 } } } } },
        { shape: 'an ACK timeout of 0, which D64 gives a meaning', options: { qos: { ack: { algo: 'receiver', opts: { timeoutMs: 0 } } } } },
        { shape: 'a fixed list that keeps one session', options: { recipientPeerIds: ['b', 'c'], exceptPeerIds: ['b'] } },
        {
            shape: 'latest-wins beside semantic-key by the resource, which works when each message names a new one',
            options: { resourceId: 'order-1', qos: { ...LATEST_WINS, dedup: { algo: 'semantic-key' } } }
        }
    ])('but takes $shape', async ({ options }) => {
        expect(await readRefusals(options, 'rtc-with-ws-fallback')).toEqual([]);
    });

    it('a reply with a lifetime of 0', async () => {
        const { sender } = createBrowserMessageSenderFixture();
        const request = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'requester',
            route: { topicId: 'app.pose', resourceId: 'r', contextId: 'c' },
            toPeerId: 'session-1',
            typeId: 'app.pose.v1',
            resource: {}
        });

        await expect(sender.sendReply(request, {}, { ttlMs: 0 }))
            .rejects.toMatchObject({ issues: [{ path: '$.ttlMs', code: 'expires-at-once' }] });
    });
});

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import {
    connect,
    createCapacityService,
    dispatchFrame,
    readNacks,
    toMessage,
    type CapacityServiceFixture
} from './socket-ingress-capacity-fixture.ts';

/** The frame-bytes burst is 2 MiB: sixteen of the largest frames are admitted, and sixteen refused ones are read. */
const LARGEST_FRAMES_A_BURST = 16;
/** The largest frame's bytes return at 1 MiB a second. */
const LARGEST_FRAME_REFILL_MS = 125;

afterEach(() => {
    vi.restoreAllMocks();
});

describe('what the WS server reads of the frames its connection gate refuses', () => {
    it('answers refused frames up to 2 MiB as before, then drops one unparsed, unanswered and counted as withheld', async () => {
        const fixture = await createCapacityService({});
        const parsed = observeParsedTexts();
        await sendLargest(fixture, 'admitted', LARGEST_FRAMES_A_BURST);
        await sendLargest(fixture, 'read', LARGEST_FRAMES_A_BURST);

        expect(parsed.size).toBe(2 * LARGEST_FRAMES_A_BURST);
        expect(readNacks(fixture.socket).map(({ msgId }) => msgId))
            .toEqual(Array.from({ length: 10 }, (_, index) => `read-${index}`));
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 10, withheld: 6, unaddressed: 0 });

        await sendLargest(fixture, 'unread', 3);

        expect(parsed.size).toBe(2 * LARGEST_FRAMES_A_BURST);
        expect(readNacks(fixture.socket)).toHaveLength(10);
        expect(fixture.connection.isOpen).toBe(true);
        expect(fixture.counts.getCounts().refused.frameBytes).toBe(LARGEST_FRAMES_A_BURST + 3);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 10, withheld: 9, unaddressed: 0 });
    });

    it.each([
        { name: 'undecodable text', text: 'a'.repeat(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes) },
        { name: 'junk in the slim form', text: 'al5{"id":1}\n'.padEnd(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes), parsed: '{"id":1}' },
        { name: 'another sender\'s message', text: toLargestFrame({ ...toMessage('foreign'), id: { ...toMessage('foreign').id, senderId: 'other' } }) }
    ])('stops reading $name too, which spends none of the NACK budget', async ({ text, parsed = text }) => {
        const fixture = await createCapacityService({});
        const parse = vi.spyOn(JSON, 'parse');

        for (let index = 0; index < 40; index += 1) {
            await fixture.server.dispatchConnectionMessage(fixture.connection, text);
        }

        expect(parse.mock.calls.filter(([parsedText]) => parsedText === parsed)).toHaveLength(2 * LARGEST_FRAMES_A_BURST);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 0, withheld: 8, unaddressed: LARGEST_FRAMES_A_BURST });
    });

    it('reads refused frames again as the allowance refills, which an admitted frame does not spend', async () => {
        const fixture = await createCapacityService({});
        await sendLargest(fixture, 'burst', 2 * LARGEST_FRAMES_A_BURST);
        const parsed = observeParsedTexts();
        fixture.clock.epochMs += LARGEST_FRAME_REFILL_MS;

        await sendLargest(fixture, 'admitted', 1);
        await sendLargest(fixture, 'read', 1);
        await sendLargest(fixture, 'unread', 1);

        expect([...parsed].map((text) => (JSON.parse(text) as ALMessage).id.msgId)).toEqual(['admitted-0', 'read-0']);
        expect(readNacks(fixture.socket).at(-1)?.msgId).toBe('read-0');
    });

    it('keeps one allowance per connection generation, so the connection that replaces one starts full', async () => {
        const fixture = await createCapacityService({});
        await sendLargest(fixture, 'burst', 2 * LARGEST_FRAMES_A_BURST + 1);
        const parsed = observeParsedTexts();

        const { connection } = await connect(fixture.server);
        await sendLargest(fixture, 'replacement', 2 * LARGEST_FRAMES_A_BURST + 1, connection);

        expect(parsed.size).toBe(2 * LARGEST_FRAMES_A_BURST);
    });

    it('still answers a busy client whose small refused frames stay under 1 MiB a second', async () => {
        const fixture = await createCapacityService({});
        const parsed = observeParsedTexts();
        for (let index = 0; index < 400; index += 1) {
            await fixture.server.dispatchConnectionMessage(fixture.connection, `{"admitted":${index}}`);
        }
        for (let index = 0; index < 800; index += 1) {
            await fixture.server.dispatchConnectionMessage(fixture.connection, `{"refused":${index}}`);
        }

        await dispatchFrame(fixture, toMessage('refused-data'));

        expect(parsed.size).toBe(1_200);
        expect(readNacks(fixture.socket).map(({ msgId }) => msgId)).toEqual(['refused-data']);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 1, withheld: 0, unaddressed: 800 });
    });
});

/** The frame texts of these tests the server parsed since the call: the largest ones and the small numbered ones. */
function observeParsedTexts(): ReadonlySet<string> {
    const texts = new Set<string>();
    const parse = JSON.parse;
    vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
        if (text.length === AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes || text.startsWith('{"admitted"') || text.startsWith('{"refused"')) {
            texts.add(text);
        }
        return parse(text, reviver);
    });
    return texts;
}

async function sendLargest(
    fixture: CapacityServiceFixture,
    name: string,
    count: number,
    connection: ConnectionContext = fixture.connection
): Promise<void> {
    for (let index = 0; index < count; index += 1) {
        await fixture.server.dispatchConnectionMessage(connection, toLargestFrame(toMessage(`${name}-${index}`)));
    }
}

/** The message with whitespace after it, up to the largest frame the server judges. */
function toLargestFrame(message: ALMessage): string {
    return JSON.stringify(message).padEnd(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes);
}

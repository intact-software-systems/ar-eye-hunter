import { describe, expect, it } from 'vitest';

import type { ALSessionConversationList } from '@shared/alm/inbound/session-conversation/al-session-conversation-read.ts';
import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import {
    AL_SESSION_CONVERSATION_LIST_INTERVAL_MS,
    ALSessionLookMemory
} from '@shared/alm/inbound/session-conversation/al-session-look-memory.ts';

const LISTED_AT_MS = 3_000;

/** A record holding one gap of the lane's carrier, which asks first at `asksAtMs`. */
function toConversation(asksAtMs: number): ALSessionConversation {
    return {
        orderingKey: 'chat',
        senderId: 'sender',
        epoch: 0,
        lastContiguousSeq: 1,
        bufferedSeqs: [3],
        updatedAtMs: 0,
        arrived: [],
        notices: [],
        gaps: [{
            from: 2,
            to: 2,
            message: { senderId: 'sender', msgId: 'copy-3' },
            carrier: 'ws',
            dueAtMs: [asksAtMs, asksAtMs + 2_000, asksAtMs + 6_000],
            ask: { toPeerId: 'sender', traceId: 'trace', signsForRecipient: false }
        }]
    };
}

/**
 * A memory over a store whose lists each wait until the test lets them answer. Absent `listsEveryRound`, every commit on
 * the store is told to the lane, as in a tab that owns the session's work alone.
 */
function createHeldLists(listsEveryRound = false) {
    const pending: ((list: ALSessionConversationList) => void)[] = [];
    let lists = 0;
    const memory = new ALSessionLookMemory({
        admissionStore: {
            listConversations: async () => {
                lists += 1;
                return await new Promise<ALSessionConversationList>((resolve) => pending.push(resolve));
            }
        },
        carrier: 'ws',
        diagnostics: undefined,
        workerId: 'worker',
        listsEveryRound: () => listsEveryRound
    });
    return {
        memory,
        lists: () => lists,
        answer: async (list: ALSessionConversationList) => {
            for (const resolve of pending.splice(0)) {
                resolve(list);
            }
            await Promise.resolve();
        }
    };
}

const EMPTY: ALSessionConversationList = { conversations: [], refused: [] };

describe('a lane memory while a list is being read', () => {
    it('keeps a record its own lane committed during the read, which the list did not hold', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(LISTED_AT_MS);
        held.memory.rememberRecord('chat', toConversation(4_060), LISTED_AT_MS + 10);
        await held.answer(EMPTY);

        expect(await listing).toBe(4_060);
        expect(await held.memory.readNextLookAtMs(4_060)).toBe(4_060);
        expect((await held.memory.readDueLooks(4_060)).map(([trackKey]) => trackKey)).toEqual(['chat']);
    });

    it('keeps the earlier look where the list held an older record of a conversation the lane committed meanwhile', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(LISTED_AT_MS);
        held.memory.rememberRecord('chat', toConversation(4_060), LISTED_AT_MS + 10);
        await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(5_000) }], refused: [] });

        expect(await listing).toBe(4_060);
    });

    it('lists again at the next probe after another tab announced a commit during the read', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(LISTED_AT_MS);
        held.memory.forget();
        await held.answer(EMPTY);
        await listing;

        const next = held.memory.readNextLookAtMs(LISTED_AT_MS + 60);
        await held.answer(EMPTY);
        await next;

        expect(held.lists()).toBe(2);
    });

    it('starts no second list while one is pending', async () => {
        const held = createHeldLists();
        const first = held.memory.readNextLookAtMs(LISTED_AT_MS);
        const second = held.memory.readDueLooks(LISTED_AT_MS + 60);
        await held.answer(EMPTY);
        await Promise.all([first, second]);

        expect(held.lists()).toBe(1);
    });
});

describe('a lane memory between lists', () => {
    it('lists nothing after its first list while every commit on its store is told to it', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(0);
        await held.answer(EMPTY);

        expect(await listing).toBeUndefined();
        expect(await held.memory.readNextLookAtMs(AL_SESSION_CONVERSATION_LIST_INTERVAL_MS * 10)).toBeUndefined();
        expect(held.lists()).toBe(1);
    });

    it('lists every round where another tab may commit to its store and tell it nothing', async () => {
        const held = createHeldLists(true);
        const listing = held.memory.readNextLookAtMs(0);
        await held.answer(EMPTY);
        expect(await listing).toBe(AL_SESSION_CONVERSATION_LIST_INTERVAL_MS);

        const next = held.memory.readNextLookAtMs(AL_SESSION_CONVERSATION_LIST_INTERVAL_MS);
        await held.answer(EMPTY);
        await next;

        expect(held.lists()).toBe(2);
    });

    it('lists again once the clock moved back past its last list', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(LISTED_AT_MS);
        await held.answer(EMPTY);
        await listing;

        const next = held.memory.readNextLookAtMs(LISTED_AT_MS - 1);
        await held.answer(EMPTY);
        await next;

        expect(held.lists()).toBe(2);
    });
});

describe('a lane memory after a failed look', () => {
    it('keeps the second\'s wait when the conversation\'s own admission commits a record due now', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(0);
        await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(500) }], refused: [] });
        await listing;
        const [[trackKey, look]] = await held.memory.readDueLooks(1_000) as [[string, ALSessionLookMemory.Look]];
        held.memory.rememberFailure(trackKey, look, new Error('look failed'), 1_000);

        held.memory.rememberRecord('chat', toConversation(500), 1_100);

        expect(await held.memory.readDueLooks(1_100)).toEqual([]);
        expect(await held.memory.readNextLookAtMs(1_100)).toBe(2_000);
    });
});

describe('a lane memory after a lost commit', () => {
    // The gap rule test's one seed 1: a throttled page looked once a minute, and every loss after its first waited a
    // second, so the next minute's look, while its gap's give-up had long passed.
    it('looks again at once after a loss that follows a commit of its own, however many it lost before', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(0);
        await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(500) }], refused: [] });
        await listing;
        const [[trackKey, first]] = await held.memory.readDueLooks(1_000) as [[string, ALSessionLookMemory.Look]];
        held.memory.rememberLostCommit(trackKey, first, 1_000);
        const [[, second]] = await held.memory.readDueLooks(1_000) as [[string, ALSessionLookMemory.Look]];
        held.memory.rememberLostCommit(trackKey, second, 1_000);
        held.memory.rememberRecord('chat', toConversation(2_500), 2_000);
        const [[, third]] = await held.memory.readDueLooks(2_500) as [[string, ALSessionLookMemory.Look]];

        held.memory.rememberLostCommit(trackKey, third, 2_500);

        expect(await held.memory.readNextLookAtMs(2_500)).toBe(2_500);
    });

    it('waits a second after a second loss in a row', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(0);
        await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(500) }], refused: [] });
        await listing;
        const [[trackKey, first]] = await held.memory.readDueLooks(1_000) as [[string, ALSessionLookMemory.Look]];
        held.memory.rememberLostCommit(trackKey, first, 1_000);
        const [[, second]] = await held.memory.readDueLooks(1_000) as [[string, ALSessionLookMemory.Look]];

        held.memory.rememberLostCommit(trackKey, second, 1_000);

        expect(await held.memory.readDueLooks(1_000)).toEqual([]);
        expect(await held.memory.readNextLookAtMs(1_000)).toBe(2_000);
    });
});

import { describe, expect, it } from 'vitest';

import { AL_INBOUND_MAX_ORDERING_TRACKS } from '@shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import type {
    ALSessionConversationChange,
    ALSessionConversationList
} from '@shared/alm/inbound/session-conversation/al-session-conversation-read.ts';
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
        listsEveryRound: () => listsEveryRound,
        onFirstListed: () => undefined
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

/** The store tells the lane that commit `commitNumber` wrote `conversation` as `chat`'s record. */
function toWritten(commitNumber: number, conversation: ALSessionConversation): ALSessionConversationChange {
    return { commitNumber, written: [{ trackKey: 'chat', conversation }], removedTrackKeys: [] };
}

/** The store tells the lane that commit `commitNumber` removed `chat`'s record. */
function toRemoved(commitNumber: number): ALSessionConversationChange {
    return { commitNumber, written: [], removedTrackKeys: ['chat'] };
}

/** A record of `chat` with no gap, no notice and no stored copy: nothing to look at. */
const SETTLED: ALSessionConversation = { ...toConversation(0), bufferedSeqs: [], gaps: [] };

/** A memory that listed `chat`'s record asking at `asksAtMs`. */
async function createListedMemory(asksAtMs: number) {
    const held = createHeldLists();
    const listing = held.memory.readNextLookAtMs(0);
    await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(asksAtMs) }], refused: [] });
    await listing;
    return held;
}

describe('a lane memory while a list is being read', () => {
    it('keeps a record its own lane committed during the read, which the list did not hold', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(LISTED_AT_MS);
        held.memory.rememberChange(toWritten(1, toConversation(4_060)), LISTED_AT_MS + 10);
        await held.answer(EMPTY);

        expect(await listing).toBe(4_060);
        expect(await held.memory.readNextLookAtMs(4_060)).toBe(4_060);
        expect((await held.memory.readDueLooks(4_060)).map(([trackKey]) => trackKey)).toEqual(['chat']);
    });

    it('keeps the told record where the list held another record of a conversation committed meanwhile', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(LISTED_AT_MS);
        held.memory.rememberChange(toWritten(1, toConversation(4_060)), LISTED_AT_MS + 10);
        await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(5_000) }], refused: [] });

        expect(await listing).toBe(4_060);
    });

    it('keeps a track dropped whose record a commit told during the read removed, which the list still held', async () => {
        const held = await createListedMemory(4_060);
        held.memory.forget();
        const listing = held.memory.readNextLookAtMs(LISTED_AT_MS);
        held.memory.rememberChange(toRemoved(1), LISTED_AT_MS + 10);
        await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(4_060) }], refused: [] });

        expect(await listing).toBeUndefined();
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

describe('a lane memory told of more tracks than its store holds', () => {
    // Which change of each track it was told is kept until a list drops the tracks the store no longer holds; a lane
    // told of every commit lists only at its first probe, so it lists again once it was told of twice the store's cap.
    it('lists again at the next probe', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(0);
        await held.answer(EMPTY);
        await listing;

        for (let track = 0; track < AL_INBOUND_MAX_ORDERING_TRACKS * 2; track += 1) {
            held.memory.rememberChange(toTrackWritten(track * 2 + 1, `track-${track}`), 1_000);
            held.memory.rememberChange({ commitNumber: track * 2 + 2, written: [], removedTrackKeys: [`track-${track}`] }, 1_000);
        }
        expect(await held.memory.readNextLookAtMs(1_000)).toBeUndefined();
        expect(held.lists()).toBe(1);

        held.memory.rememberChange(toTrackWritten(AL_INBOUND_MAX_ORDERING_TRACKS * 4 + 1, 'one-more'), 1_000);
        const next = held.memory.readNextLookAtMs(1_000);
        await held.answer(EMPTY);
        await next;
        expect(held.lists()).toBe(2);

        held.memory.rememberChange(toTrackWritten(AL_INBOUND_MAX_ORDERING_TRACKS * 4 + 2, 'after'), 1_000);
        expect(await held.memory.readNextLookAtMs(1_000)).toBeUndefined();
        expect(held.lists()).toBe(2);
    });
});

/** The store tells the lane that commit `commitNumber` wrote a settled record of `trackKey`. */
function toTrackWritten(commitNumber: number, trackKey: string): ALSessionConversationChange {
    return { commitNumber, written: [{ trackKey, conversation: SETTLED }], removedTrackKeys: [] };
}

describe('a lane memory after a failed look', () => {
    it('keeps the second\'s wait when the conversation\'s own admission commits a record due now', async () => {
        const held = createHeldLists();
        const listing = held.memory.readNextLookAtMs(0);
        await held.answer({ conversations: [{ trackKey: 'chat', conversation: toConversation(500) }], refused: [] });
        await listing;
        const [[trackKey, look]] = await held.memory.readDueLooks(1_000) as [[string, ALSessionLookMemory.Look]];
        held.memory.rememberFailure(trackKey, look, new Error('look failed'), 1_000);

        held.memory.rememberChange(toWritten(1, toConversation(500)), 1_100);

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
        held.memory.rememberChange(toWritten(1, toConversation(2_500)), 2_000);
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

describe('a lane memory told of its store\'s commits out of their order', () => {
    it('drops the look at a track whose record a commit removed', async () => {
        const held = await createListedMemory(4_060);

        held.memory.rememberChange(toRemoved(1), 1_000);

        expect(await held.memory.readNextLookAtMs(1_000)).toBeUndefined();
    });

    it('keeps the newer record\'s gap when an older record with none is told after it', async () => {
        const held = await createListedMemory(4_060);
        held.memory.rememberChange(toWritten(2, toConversation(4_060)), 1_000);

        held.memory.rememberChange(toWritten(1, SETTLED), 1_010);

        expect(await held.memory.readNextLookAtMs(1_010)).toBe(4_060);
    });

    it('keeps a track re-created after its removal when the removal is told after the new record', async () => {
        const held = await createListedMemory(4_060);
        held.memory.rememberChange(toWritten(3, toConversation(5_000)), 1_000);

        held.memory.rememberChange(toRemoved(2), 1_010);

        expect(await held.memory.readNextLookAtMs(1_010)).toBe(5_000);
    });

    it('keeps the look a commit told while the look\'s own read of the record was pending', async () => {
        const held = await createListedMemory(500);
        const readAtCount = held.memory.getToldCount();
        held.memory.rememberChange(toWritten(1, toConversation(4_060)), 1_000);

        held.memory.rememberStep('chat', { conversation: toConversation(500), readAtCount }, {
            nextLookAtMs: 600,
            blocked: false
        }, undefined);
        held.memory.forgetLook('chat', readAtCount);

        expect(await held.memory.readNextLookAtMs(1_000)).toBe(4_060);
    });
});

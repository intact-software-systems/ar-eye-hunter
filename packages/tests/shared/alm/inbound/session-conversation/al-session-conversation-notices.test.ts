import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';

import '../../../../setup-browser-indexeddb.ts';
import type { ALRuntimeStoreRetentionConfig } from '@shared/alm/ALStoreRetention.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import {
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import {
    admit,
    admitInOrder,
    createNoticePage,
    runEachDue,
    runUntil,
    runUntilTimersStopped,
    setPageTime,
    useNoticePageClock,
    type NoticePage
} from './notice-pages.ts';
import { STORAGES, T0 } from './session-look-pages.ts';

useNoticePageClock();

describe('a session that passes a held copy whose lifetime ended', () => {
    // Amendment 10: 2 went to others, so 4 waits on 3, which expires before the gap at 1 fills.
    it.each(STORAGES)('on %s, delivers 1, tells 3 expired, then delivers 4', async (storage) => {
        const { page, heard } = createNoticePage(`notices-expired-${storage}`, storage);
        await admit(page, { seq: 3, priorSeq: 1, ttlMs: 1_000 });
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 2_000);
        await admit(page, { seq: 1, priorSeq: 0 });
        await runUntil(page, 3_000);

        expect(heard).toEqual([1, 'held-message-expired 3-3', 4]);
    });

    // The diagnosis's lanes .35 seed 4: 16 and 21 went to others; 17 and 19 expire behind the gap at 13.
    it.each(STORAGES)('on %s, delivers every held copy that lived and tells each that expired, in order', async (storage) => {
        const { page, heard } = createNoticePage(`notices-held-run-${storage}`, storage);
        await admitInOrder(page, 1, 12);
        await admit(page, { seq: 17, priorSeq: 15, ttlMs: 2_000 });
        await admit(page, { seq: 18, priorSeq: 17 });
        await admit(page, { seq: 19, priorSeq: 18, ttlMs: 2_000 });
        await admit(page, { seq: 20, priorSeq: 19 });
        await admit(page, { seq: 22, priorSeq: 20 });
        await admit(page, { seq: 23, priorSeq: 22 });
        await runUntil(page, 4_000);
        await admitInOrder(page, 13, 15);
        await runUntil(page, 5_000);

        expect(heard).toEqual([
            ...Array.from({ length: 15 }, (_, index) => index + 1),
            'held-message-expired 17-17',
            18,
            'held-message-expired 19-19',
            20,
            22,
            23
        ]);
    });
});

describe('a session whose held copy a newer copy of its key replaces', () => {
    // The gap rule test's one seed 1: 7 was held behind the gap at 6 and replaced by 8; it was told expired.
    it.each(STORAGES)('on %s, delivers 2, tells 3 replaced, then delivers 4', async (storage) => {
        const { page, heard } = createNoticePage(`notices-replaced-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor' });
        await admit(page, { seq: 4, priorSeq: 3, supersedenceKey: 'cursor' });
        await runUntil(page, 1_000);
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 2_000);

        expect(heard).toEqual([1, 2, 'held-message-replaced 3-3', 4]);
    });

    it.each(STORAGES)('on %s, tells 2 given up and 3 replaced, then delivers 4', async (storage) => {
        const { page, heard } = createNoticePage(`notices-replaced-given-up-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor' });
        await admit(page, { seq: 4, priorSeq: 3, supersedenceKey: 'cursor' });
        await runUntil(page, 12_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 'held-message-replaced 3-3', 4]);
    });

    // A replaceable first copy starts its conversation at once; a newer copy of its key replaces it before its delivery.
    it.each(STORAGES)('on %s, tells a copy replaced before its delivery as replaced, not refused', async (storage) => {
        const { page, heard } = createNoticePage(`notices-replaced-at-delivery-${storage}`, storage);
        await admit(page, { seq: 2, priorSeq: 1, supersedenceKey: 'cursor' });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor' });
        await runUntil(page, 1_000);

        expect(heard).toEqual(['started-here 1-1', 'held-message-replaced 2-2', 3]);
    });

    // The order a review saw differ by store: 3, 4 and 5 admitted with no run between them. IndexedDB's page delivered 3
    // while 5's admission was in flight, and memory's ran nothing until 5 had replaced 3; delivered first, 3 is not told.
    it.each(STORAGES)('on %s, delivers a replaceable first copy handed on before a newer copy of its key arrives', async (storage) => {
        const { page, heard } = createNoticePage(`notices-replaced-after-delivery-${storage}`, storage);
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor' });
        await runUntil(page, 0);
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 250);
        await admit(page, { seq: 5, priorSeq: 4, supersedenceKey: 'cursor' });
        await runUntil(page, 1_000);

        expect(heard).toEqual(['started-here 1-2', 3, 4, 5]);
    });
});

describe('a session whose app does not listen while an in-order copy expires', () => {
    // The diagnosis's one seed 3: 9 expires undelivered, and the copies after it are owed all the same.
    it.each(STORAGES)('on %s, tells it expired and delivers the copies after it once the app listens', async (storage) => {
        const notices = createNoticePage(`notices-unheard-${storage}`, storage);
        await admitInOrder(notices.page, 1, 8);
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 9, priorSeq: 8, ttlMs: 1_000 });
        await runUntil(notices.page, 2_000);
        notices.listening = true;
        await admitInOrder(notices.page, 10, 14);
        await runUntil(notices.page, 3_000);

        expect(notices.heard).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 'held-message-expired 9-9', 10, 11, 12, 13, 14]);
    });
});

describe('a session whose look reads the track after the clock moved past a copy\'s lifetime', () => {
    // 1's lifetime ends at 1 s and 2's at 1.1 s; the look 1's end brings reads the track at 1.2 s, when both slots
    // have ended at their lifetimes. Each is told expired: it was not the page's retention that ended first.
    it.each(STORAGES)('on %s, tells each copy whose slot ended at its lifetime expired', async (storage) => {
        const clock = { movedAtLook: false };
        const notices = createNoticePage(`notices-look-clock-moved-${storage}`, storage, {
            overrides: {
                readOrderingTrack: async (read, input) => {
                    if (!clock.movedAtLook && Date.now() - T0 >= 1_000) {
                        clock.movedAtLook = true;
                        vi.setSystemTime(T0 + 1_200);
                    }
                    return await read(input);
                }
            }
        });
        notices.listening = false;
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: 1_000 });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_100 });
        await runUntil(notices.page, 1_000);
        expect(clock.movedAtLook).toBe(true);
        notices.listening = true;
        await runUntil(notices.page, 3_000);

        expect(notices.heard).toEqual(['held-message-expired 1-1', 'held-message-expired 2-2']);
    });
});

describe('a session whose look loses the commits that would store an expired copy\'s notice', () => {
    // The gap rule sweep's one seed 17: chat-2's 16 expired as the app listened again while the look's commits were
    // refused; 9-15 were told and 17 delivered, stepping over 16's gone slot before any look stored its notice.
    it.each(STORAGES)('on %s, delivers no copy after it until it is told', async (storage) => {
        const losing = { expired: false };
        const notices = createNoticePage(`notices-lost-expired-${storage}`, storage, {
            overrides: {
                commitConversationStep: async (commit, step) =>
                    losing.expired && JSON.stringify(step).includes('held-message-expired') ? 'conflict' : await commit(step)
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: 10_000 });
        await admit(notices.page, { seq: 4, priorSeq: 3 });
        await runUntil(notices.page, 9_750);
        losing.expired = true;
        vi.setSystemTime(T0 + 10_000);
        notices.listening = true;
        await runUntil(notices.page, 12_000);
        losing.expired = false;
        await runUntil(notices.page, 14_000);

        expect(notices.heard).toEqual([1, 2, 'held-message-expired 3-3', 4]);
    });
});

describe('a session whose page refuses a copy at its delivery and loses that completion\'s writes', () => {
    // The review's Q1: the completion is handed back after its lost writes and the refusal decided again; the app is told
    // of the refused copy once, in its place, however often its completion is tried.
    it.each(STORAGES)('on %s, tells the refused copy once, then delivers the copy after it', async (storage) => {
        const losing = { completions: 0 };
        const refusing = { seq: 0 };
        const notices = createNoticePage(`notices-refused-lost-${storage}`, storage, {
            overrides: {
                commitDeliveryCompletion: async (commit, completion) =>
                    completion.seq === refusing.seq && losing.completions-- > 0 ? 'conflict' : await commit(completion)
            },
            plan: (plan, msg) =>
                msg.ordering?.seq === refusing.seq
                    ? { ...plan, dropReason: 'membership-fenced: left the room', dropReasonCode: 'membership-fenced' }
                    : plan
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        refusing.seq = 2;
        losing.completions = 5;
        await runUntil(notices.page, 20_000);

        expect(notices.heard).toEqual([1, 'held-message-refused 2-2', 3]);
    });
});

describe('a session whose page cannot finish delivering a copy', () => {
    // Ruled 2026-12-18, asked what follows when the app's handler fails for good on message 2: "Deliver 3, tell skip
    // (Recommended)". The page cannot tell why a delivery ended for good, so each such end is told with one reason, true
    // of all: the delivery could not be finished, and the app may have received the copy.
    const attempts = DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts;

    it.each(STORAGES)('on %s, tells a copy whose handler refuses it for good unfinished, then delivers 3', async (storage) => {
        const notices = createNoticePage(`notices-unfinished-refused-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new NonRetryableException('The app cannot take this message');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 5_000);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
    });

    // 3 and 4 are held when 2 arrives, so the release of 3 is what finds 2 ended for good, not a delivery of its own.
    it.each(STORAGES)('on %s, tells a copy refused for good unfinished, then releases the held copies after it', async (storage) => {
        const notices = createNoticePage(`notices-unfinished-released-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new NonRetryableException('The app cannot take this message');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await admit(notices.page, { seq: 4, priorSeq: 3 });
        await runUntil(notices.page, 250);
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await runUntil(notices.page, 3_000);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3, 4]);
    });

    it.each(STORAGES)('on %s, tells a copy whose handler throws on every attempt unfinished, then delivers 3', async (storage) => {
        const notices = createNoticePage(`notices-unfinished-throws-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new Error('The app failed on this message');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runEachDue(notices.page, 600_000);

        expect(notices.heard).toEqual([1, ...Array.from({ length: attempts }, () => 2), 'delivery-unfinished 2-2', 3]);
    });

    it.each(STORAGES)('on %s, tells a copy whose completion is never stored unfinished, then delivers 3', async (storage) => {
        const notices = createNoticePage(`notices-unfinished-unstored-${storage}`, storage, {
            overrides: {
                commitDeliveryCompletion: async (commit, completion) =>
                    completion.seq === 2 && completion.dropped === null ? 'conflict' : await commit(completion)
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runEachDue(notices.page, 600_000);

        expect(notices.heard).toEqual([1, ...Array.from({ length: attempts }, () => 2), 'delivery-unfinished 2-2', 3]);
    });

    // The tab that holds 2's last attempt dies in its handler: no code of its runs again, its claim is not renewed, and
    // its lease runs out. A second tab of the page finds the row ended for good by that lease alone.
    it.each(STORAGES)('on %s, tells a copy whose last holder died unfinished, then delivers 3', async (storage) => {
        const handed: { attempts: number; tabClosed: (error: Error) => void; } = { attempts: 0, tabClosed: () => undefined };
        const dying = createNoticePage(`notices-unfinished-died-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq !== 2) {
                    return;
                }
                handed.attempts += 1;
                if (handed.attempts < attempts) {
                    throw new Error('The app failed on this message');
                }
                await new Promise<never>((_, reject) => {
                    handed.tabClosed = reject;
                });
            }
        });
        await admit(dying.page, { seq: 1, priorSeq: 0 });
        await runUntil(dying.page, 0);
        await admit(dying.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await admit(dying.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runEachDue(dying.page, 600_000, () => handed.attempts === attempts);
        expect(handed.attempts).toBe(attempts);
        const living = createNoticePage(`notices-unfinished-living-${storage}`, storage, { tabOf: dying });
        onTestFinished(() => handed.tabClosed(new Error('The tab is gone')));
        try {
            await runUntilTimersStopped(living.page, Date.now() - T0 + AL_INBOUND_WORK_LEASE_MS + 2_000, 1_000);

            expect(dying.heard).toEqual([1, ...Array.from({ length: attempts }, () => 2), 'delivery-unfinished 2-2', 3]);
        }
        finally {
            // Only so the test's teardown can dispose the dead tab's runtime.
            handed.tabClosed(new Error('The tab is gone'));
        }
    });

    // The page's own check refuses 2 at its delivery, after its admission: its row ends unretryable, unheard by the app.
    it.each(STORAGES)('on %s, tells a copy the page refuses for good at its delivery unfinished, then 3', async (storage) => {
        const refusing = { seq: 0 };
        const notices = createNoticePage(`notices-unfinished-page-refused-${storage}`, storage, {
            verifyPublicationProof: async (msg) => {
                if (msg.ordering?.seq === refusing.seq) {
                    throw new NonRetryableException('The publication proof no longer verifies');
                }
                return true;
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        refusing.seq = 2;
        notices.listening = true;
        await runUntil(notices.page, 5_000);

        expect(notices.heard).toEqual([1, 'delivery-unfinished 2-2', 3]);
    });
});

describe('a session past its store\'s cap on ordering tracks', () => {
    // A browser's stores are built with `maxOrderingTracks` 256; this page's with 2, which runs the same eviction at the
    // third track. chat's record, written at 0, still owes 2, which lives two minutes; other-a and other-b open at 1 s
    // and 2 s and end a minute after. The cap evicts the record that ends first, not chat's, so the app's refusal of 2 is
    // told in chat's record.
    it.each(STORAGES)('on %s, with a cap of 2 in place of 256, keeps the record that still owes a copy, and tells that copy\'s refusal', async (storage) => {
        const notices = createNoticePage(`notices-track-cap-${storage}`, storage, {
            maxOrderingTracks: 2,
            // The case follows what the app hears of chat alone.
            receive: async (msg, heard) => {
                if (msg.ordering?.orderingKey !== 'chat') {
                    heard.pop();
                }
                if (msg.ordering?.orderingKey === 'chat' && msg.ordering.seq === 2) {
                    throw new NonRetryableException('The app cannot take this message');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 120_000 });
        for (const [atMs, orderingKey] of [[1_000, 'other-a'], [2_000, 'other-b']] as const) {
            setPageTime(notices.page, atMs);
            await notices.page.runtime.admitIncomingMessage(session({ orderingKey, seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        }
        notices.listening = true;
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 10_000);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
    });

    // A stated limit: a record whose owed copies end before every other record's end is evicted all the same. The
    // conversation starts again at 3, and the start already tells 2, so 2's refusal adds nothing.
    it.each(STORAGES)('on %s, with a cap of 2 in place of 256, evicts the record whose owed copy ends first, and tells the start once', async (storage) => {
        const notices = createNoticePage(`notices-track-cap-evicted-${storage}`, storage, {
            maxOrderingTracks: 2,
            // The case follows what the app hears of chat alone.
            receive: async (msg, heard) => {
                if (msg.ordering?.orderingKey !== 'chat') {
                    heard.pop();
                }
                if (msg.ordering?.orderingKey === 'chat' && msg.ordering.seq === 2) {
                    throw new NonRetryableException('The app cannot take this message');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 5_000 });
        for (const [atMs, orderingKey] of [[1_000, 'other-a'], [2_000, 'other-b']] as const) {
            setPageTime(notices.page, atMs);
            await notices.page.runtime.admitIncomingMessage(session({ orderingKey, seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        }
        notices.listening = true;
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 10_000);

        expect(notices.heard).toEqual([1, 2, 'started-here 1-2', 3]);
    });
});

describe('a session whose page cannot finish delivering a copy that nothing follows yet', () => {
    // Only the delivery after a copy reads that its row ended for good. With none, the copy is told when its rows end,
    // 10 s (`AL_INBOUND_WORK_LEASE_MS`) after its lifetime or the page's keep. The app refuses the copy at once, so no
    // claim holds it past then; the tab that handed it remembers it did, so it is told unfinished, never expired or
    // lost.
    function createRefusingPage(name: string, storage: InboundTestStorage, retention?: ALRuntimeStoreRetentionConfig): NoticePage {
        return createNoticePage(name, storage, {
            ...(retention === undefined ? {} : { retention }),
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new NonRetryableException('The app cannot take this message');
                }
            }
        });
    }

    it.each(STORAGES)('on %s, tells a copy whose lifetime outlasts the claim unfinished when its rows end', async (storage) => {
        const notices = createRefusingPage(`notices-unfinished-alone-lifetime-${storage}`, storage);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 15_000 });
        await runUntil(notices.page, 24_750);
        expect(notices.heard).toEqual([1, 2]);
        await runUntil(notices.page, 25_250);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2']);
    });

    it.each(STORAGES)('on %s, tells a copy whose lifetime ends inside the claim unfinished when its rows end', async (storage) => {
        const notices = createRefusingPage(`notices-unfinished-alone-claimed-${storage}`, storage);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 5_000 });
        await runUntil(notices.page, 14_750);
        expect(notices.heard).toEqual([1, 2]);
        await runUntil(notices.page, 15_250);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2']);
    });

    it.each(STORAGES)('on %s, tells a copy with no lifetime unfinished when the copy after it arrives', async (storage) => {
        const notices = createRefusingPage(`notices-unfinished-alone-then-next-${storage}`, storage);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 30_000, 1_000);
        expect(notices.heard).toEqual([1, 2]);
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runUntil(notices.page, 31_000);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
    });

    it.each(STORAGES)('on %s, tells a copy with no lifetime unfinished when its rows end and nothing follows', async (storage) => {
        // The page keeps a delivery 5 s, its slot as long.
        const notices = createRefusingPage(`notices-unfinished-alone-lost-${storage}`, storage, {
            durableEffectTtlMs: 5_000,
            bufferedMessageTtlMs: 20_000
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 14_750);
        expect(notices.heard).toEqual([1, 2]);
        await runUntil(notices.page, 15_250);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2']);
    });
});

describe('a session on a record that contradicts itself, where a newer copy of a key deleted the sequence a copy names', () => {
    // D1103's input at a session: two copies name 3 for this receiver, and the newer copy of 3's key deletes it. Each
    // copy is told once, the deleted one replaced, and nothing asks the sender to resynchronize (amendment 10).
    /** A copy's sequence, the prior its record names, and its supersedence key if it has one. */
    type Arrival = readonly [seq: number, priorSeq: number, supersedenceKey?: string];
    const inputs: readonly { readonly name: string; readonly arrivals: readonly Arrival[]; }[] = [
        { name: 'the copy naming 3 arrives before the copy that deletes it', arrivals: [[1, 0], [3, 2, 'feed'], [5, 3], [6, 3, 'feed'], [2, 1]] },
        { name: 'the copy naming 3 arrives after the copy that deletes it', arrivals: [[1, 0], [3, 2, 'feed'], [6, 3, 'feed'], [5, 3], [2, 1]] },
        { name: 'three copies name 3', arrivals: [[1, 0], [3, 2, 'feed'], [5, 3], [4, 3], [6, 3, 'feed'], [2, 1]] }
    ];

    it.each(inputs.flatMap((input) => STORAGES.map((storage) => ({ ...input, storage }))))(
        'on $storage, tells each copy once: $name',
        async ({ arrivals, storage }) => {
            const notices = createNoticePage(`notices-contradicting-${arrivals.length}-${storage}`, storage);
            for (const [seq, priorSeq, supersedenceKey] of arrivals) {
                await admit(notices.page, { seq, priorSeq, ...(supersedenceKey === undefined ? {} : { supersedenceKey }) });
                await runUntil(notices.page, Date.now() - T0 + 250);
            }
            // Past the longest a gap may wait, so a copy left held would be told or delivered by then.
            await runUntil(notices.page, 12_000, 1_000);

            const delivered = arrivals.map(([seq]) => seq).filter((seq) => seq !== 3).sort((left, right) => left - right);
            expect(notices.heard).toEqual([1, 2, 'held-message-replaced 3-3', ...delivered.slice(2)]);
        }
    );
});

describe('a session whose refused copy completes after its record\'s last write ended', () => {
    // The page keeps a record 1 s after its last write, at 0; 2's refused completion loses every attempt before 5 s. The
    // record names 2 and 3 until their slots end, so the completion still finds it and stores 2's notice there.
    it.each(STORAGES)('on %s, tells the refused copy in its place, then delivers the copy after it', async (storage) => {
        const refusing = { seq: 0 };
        const notices = createNoticePage(`notices-refused-record-kept-${storage}`, storage, {
            orderingTrackTtlMs: 1_000,
            overrides: {
                commitDeliveryCompletion: async (commit, completion) =>
                    completion.seq === refusing.seq && Date.now() - T0 < 5_000 ? 'conflict' : await commit(completion)
            },
            plan: (plan, msg) =>
                msg.ordering?.seq === refusing.seq
                    ? { ...plan, dropReason: 'membership-fenced: left the room', dropReasonCode: 'membership-fenced' }
                    : plan
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        refusing.seq = 2;
        await runUntil(notices.page, 20_000);

        expect(notices.heard).toEqual([1, 'held-message-refused 2-2', 3]);
    });
});

describe('a session whose page keeps its deliveries for less time than a copy\'s lifetime', () => {
    // A copy's lifetime, not the page's retention, ends a copy that names one: its rows run 10 s past it however short
    // the retention. Its claim tells it while its rows run, and the look once they ended; each tells it expired.
    const retention = { durableEffectTtlMs: 500, bufferedMessageTtlMs: 500 };

    it.each(STORAGES.flatMap((storage) => [[storage, 6_000, 'claim'], [storage, 17_000, 'look']] as const))(
        'on %s, with the app listening again at %i ms, tells it expired from its %s',
        async (storage, listensAtMs, teller) => {
            const tellers: string[] = [];
            const notices = createNoticePage(`notices-retention-short-${storage}-${listensAtMs}`, storage, {
                retention,
                overrides: {
                    commitDeliveryCompletion: async (commit, completion) => {
                        tellers.push(...(completion.dropped === null ? [] : ['claim']));
                        return await commit(completion);
                    },
                    commitConversationStep: async (commit, step) => {
                        tellers.push(...(JSON.stringify(step).includes('held-message-') ? ['look'] : []));
                        return await commit(step);
                    }
                }
            });
            notices.listening = false;
            await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: 5_000 });
            await admit(notices.page, { seq: 2, priorSeq: 1 });
            await runUntil(notices.page, 1_000);
            setPageTime(notices.page, listensAtMs);
            notices.listening = true;
            await runUntil(notices.page, listensAtMs + 3_000);

            expect(notices.heard).toEqual(['held-message-expired 1-1', 2]);
            expect(tellers[0]).toBe(teller);
        }
    );
});

describe('a session whose page keeps a copy that names no lifetime for less time than the app takes to listen', () => {
    // Its rows end at the page's retention while its lifetime never does; nothing arrives after it.
    const retention = { durableEffectTtlMs: 500, bufferedMessageTtlMs: 20_000 };

    it.each(STORAGES)('on %s, tells each copy lost once its rows end, with no further arrival', async (storage) => {
        const notices = createNoticePage(`notices-retention-ended-${storage}`, storage, { retention });
        notices.listening = false;
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 1_000);
        notices.listening = true;
        await runUntil(notices.page, 5_000);

        expect(notices.heard).toEqual(['held-message-lost 1-1', 'held-message-lost 2-2']);
    });

    // 2 is held behind 1 longer than the page keeps a delivery, and released when 1 arrives: its time counts from there.
    it.each(STORAGES)('on %s, tells a held copy lost once its release ends, not its hold', async (storage) => {
        const notices = createNoticePage(`notices-release-ended-${storage}`, storage, { retention });
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 3_000);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 4_000);
        notices.listening = true;
        await runUntil(notices.page, 8_000);

        expect(notices.heard).toEqual([1, 'held-message-lost 2-2']);
    });

    // A look gives the gap at 1 up and releases 2; the app stops listening as that look commits. 2's release row ends
    // 500 ms later, so it is told lost then, not when its hold would have ended.
    it.each(STORAGES)('on %s, tells a copy a look released lost once its release ends, not its hold', async (storage) => {
        const app: { notices: NoticePage | null; released: boolean; } = { notices: null, released: false };
        const notices = createNoticePage(`notices-look-release-ended-${storage}`, storage, {
            retention,
            overrides: {
                commitConversationStep: async (commit, step) => {
                    const status = await commit(step);
                    if (status === 'committed' && !app.released && step.mutations.some((each) => each.kind === 'set-buffered')) {
                        app.released = true;
                        if (app.notices !== null) {
                            app.notices.listening = false;
                        }
                    }
                    return status;
                }
            }
        });
        app.notices = notices;
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 12_000);
        expect(app.released).toBe(true);
        notices.listening = true;
        await runUntil(notices.page, 15_000);

        expect(notices.heard).toEqual(['started-here 1-1', 'held-message-lost 2-2']);
    });

    // The look its rows' end brings forgets the delivered copy for good: no list after it looks again. The claim that
    // handed 1 to the app kept its rows until the claim's end, 10 s.
    it.each(STORAGES)('on %s, looks no more once a delivered copy is forgotten', async (storage) => {
        const reads = { trackKeys: [] as string[] };
        const notices = createNoticePage(`notices-delivered-forgotten-${storage}`, storage, {
            retention,
            overrides: {
                readOrderingTrack: async (read, input) => {
                    reads.trackKeys.push(input.trackKey);
                    return await read(input);
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await runUntil(notices.page, AL_INBOUND_WORK_LEASE_MS + 2_000);
        reads.trackKeys.length = 0;
        await runUntil(notices.page, 30_000);

        expect(notices.heard).toEqual([1]);
        expect(reads.trackKeys).toEqual([]);
    });
});

describe('a session that records a copy from a second carrier on a released copy\'s slot', () => {
    // 2 names no lifetime and asks a receipt; held behind 1, released when 1 arrives, it may be delivered 500 ms more,
    // and its release row ends 10 s after that. A copy of 2 over WS after the release is recorded on its slot, which
    // must not outlive the release row it names. The app is away past the 500 ms, so the copy is told at the row's end.
    const retention = { durableEffectTtlMs: 500, bufferedMessageTtlMs: 20_000 };

    it.each(STORAGES)('on %s, tells it lost once its release ends, reading the track on no wake after', async (storage) => {
        const reads = { trackKeys: [] as string[] };
        const notices = createNoticePage(`notices-recorded-on-release-${storage}`, storage, {
            retention,
            overrides: {
                readOrderingTrack: async (read, input) => {
                    reads.trackKeys.push(input.trackKey);
                    return await read(input);
                }
            }
        });
        notices.listening = false;
        const held = session({ orderingKey: 'chat', seq: 2, priorSeq: 1, ttlMs: null, receipted: true });
        await notices.page.runtime.admitIncomingMessage(held, { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID });
        await runUntil(notices.page, 1_000);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 1_250);
        await notices.page.runtime.admitIncomingMessage(held, INBOUND_TEST_SOURCE);
        await runUntil(notices.page, 2_000);
        reads.trackKeys.length = 0;
        // Every 10 ms up to the list at 3 s, which looks again on its own schedule.
        for (let atMs = 2_000; atMs < 3_000; atMs += 10) {
            setPageTime(notices.page, atMs);
            await runInboundWorkDueNow(notices.page);
        }
        expect(reads.trackKeys).toEqual([]);
        notices.listening = true;
        await runUntil(notices.page, 11_000);
        expect(notices.heard).toEqual([1]);
        await runUntil(notices.page, 12_000);

        expect(notices.heard).toEqual([1, 'held-message-lost 2-2']);
    });
});

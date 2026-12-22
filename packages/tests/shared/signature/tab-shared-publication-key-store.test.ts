import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';
import { createSigningKeyPair, type SigningKeyPair } from '@shared/signature/ecdsa-p256-signature.ts';
import type { PublicationCrypto } from '@shared/signature/publication-crypto.ts';
import type { PublicationKeyStore } from '@shared/signature/publication-key-store.ts';
import { readOrCreatePublicationCrypto } from '@shared/signature/read-or-create-publication-crypto.ts';
import type { TabSharedPublicationKeyStore } from '@shared/signature/tab-shared-publication-key-store.ts';

import {
    BrowserPages,
    createPagePublicationKeyStore,
    delayReads,
    delayWrites,
    InMemoryDurablePublicationKeyStore,
    InMemoryPublicationKeyLocks,
    TEST_PAGE_WAIT_MS
} from './publication-key-store-fixtures.ts';

const subtle = globalThis.crypto.subtle;
const SESSION = 'session-1';
const FAILED_READ = { read: { kind: 'storage-failed', detail: 'open rejected' } } as const;
const FAILED_WRITE = { write: { kind: 'storage-failed', detail: 'quota exceeded' } } as const;
const FAILED_READ_AND_WRITE = { ...FAILED_READ, ...FAILED_WRITE };

describe('the session key pair the pages of one session share', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('gives a page whose storage works the pair a page whose storage fails already signs with', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const working = new InMemoryDurablePublicationKeyStore();
        working.pairs.set(SESSION, await createKeyPair());

        const failing = await readSessionKeyId(browser.openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ)));
        const stored = await readSessionKeyId(browser.openPage(working));

        expect(stored).toBe(failing);
        expect(failing).not.toBe(working.pairs.get(SESSION)?.keyId);
    });

    it('keeps the pair a failing page created once that page closed, through the working page that took it', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const working = new InMemoryDurablePublicationKeyStore();
        working.pairs.set(SESSION, await createKeyPair());
        const failing = await readSessionKeyId(browser.openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ)));
        await readSessionKeyId(browser.openPage(working));
        browser.closePage(0);

        const late = await readSessionKeyId(browser.openPage(working));

        expect(late).toBe(failing);
    });

    it('trusts working storage at once, with no wait, while no page signs with a pair storage does not keep', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const browser = new BrowserPages();
        const working = new InMemoryDurablePublicationKeyStore();

        const first = await readSessionKeyId(browser.openPage(working));
        const second = await readSessionKeyId(browser.openPage(working));

        expect(second).toBe(first);
        expect(working.pairs.get(SESSION)?.keyId).toBe(first);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('leaves the session unmarked where pages whose storage works take the stored pair from each other', async () => {
        const browser = new BrowserPages();
        const working = new InMemoryDurablePublicationKeyStore();
        working.pairs.set(SESSION, await createKeyPair());

        const keyIds = await Promise.all([0, 1, 2].map(async () => await readSessionKeyId(browser.openPage(working))));

        expect(keyIds).toStrictEqual(Array(3).fill(working.pairs.get(SESSION)?.keyId));
        expect(await browser.locks?.readHeld(`rallar:publication-key-unstored:${SESSION}`)).toBe(false);
    });

    it('signs with a pair of its own, at once, in a runtime without IndexedDB', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const browser = new BrowserPages();
        const unavailable = new InMemoryDurablePublicationKeyStore({
            read: { kind: 'storage-unavailable', detail: 'no IndexedDB' },
            write: { kind: 'storage-unavailable', detail: 'no IndexedDB' }
        });

        const keyId = await readSessionKeyId(browser.openPage(unavailable));

        expect(keyId).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(vi.getTimerCount()).toBe(0);
        expect(await browser.locks?.readHeld(`rallar:publication-key-unstored:${SESSION}`)).toBe(false);
        expect(browser.readOpenChannelNames()).toStrictEqual([]);
    });

    it('gives a page whose storage fails the pair a page whose storage works stored', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const working = new InMemoryDurablePublicationKeyStore();

        const stored = await readSessionKeyId(browser.openPage(working));
        const failing = await readSessionKeyId(browser.openPage(new InMemoryDurablePublicationKeyStore(FAILED_WRITE)));

        expect(failing).toBe(stored);
        expect(working.pairs.get(SESSION)?.keyId).toBe(stored);
    });

    it('settles pages that start at once, working and failing storage alike, on one pair', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const working = new InMemoryDurablePublicationKeyStore();
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_READ);

        const keyIds = await Promise.all([
            readSessionKeyId(browser.openPage(failing)),
            readSessionKeyId(browser.openPage(working)),
            readSessionKeyId(browser.openPage(failing)),
            readSessionKeyId(browser.openPage(working))
        ]);

        expect(new Set(keyIds).size).toBe(1);
    });

    it('settles pages without Web Locks whose storage fails and that offer pairs at once on the lowest key id', async () => {
        captureWarnings();
        const browser = new BrowserPages({ locks: false });
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_WRITE);
        const offered: string[] = [];
        const pages = [0, 1, 2].map(() => {
            const page = browser.openPage(failing);
            const write = page.write.bind(page);
            vi.spyOn(page, 'write').mockImplementation(async (sessionId, keyPair) => {
                offered.push(keyPair.keyId);
                return await write(sessionId, keyPair);
            });
            return page;
        });

        const keyIds = await Promise.all(pages.map(readSessionKeyId));

        expect(offered).toHaveLength(3);
        expect(keyIds).toStrictEqual(Array(3).fill(offered.toSorted()[0]));
        expect(failing.pairs.size).toBe(0);
    });

    it('answers a page that joins later with the pair the live pages settled on', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_READ);
        const first = await readSessionKeyId(browser.openPage(failing));
        const second = await readSessionKeyId(browser.openPage(failing));

        const late = await readSessionKeyId(browser.openPage(failing));

        expect([second, late]).toStrictEqual([first, first]);
    });

    it('answers a late page from a remaining page once the page that created the pair closed', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_READ);
        const first = await readSessionKeyId(browser.openPage(failing));
        await readSessionKeyId(browser.openPage(failing));
        browser.closePage(0);

        const late = await readSessionKeyId(browser.openPage(failing));

        expect(late).toBe(first);
    });

    it('creates a new pair for a page that finds no live page of the session and no storage', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_READ);
        const first = await readSessionKeyId(browser.openPage(failing));
        browser.closePage(0);

        const next = await readSessionKeyId(browser.openPage(failing));

        expect(next).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(next).not.toBe(first);
    });

    it('waits one wait for an answer before it creates its pair and one more after, then signs with it', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        captureWarnings();
        const store = new BrowserPages().openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ));
        // A failed assertion leaves the read running; stopping the page ends it, so its wait reaches no later test.
        onTestFinished(() => store.stop(SESSION));
        const created = Promise.withResolvers<void>();
        const observedStore: PublicationKeyStore = {
            read: async (sessionId) => await store.read(sessionId),
            write: async (sessionId, keyPair) => {
                created.resolve();
                return await store.write(sessionId, keyPair);
            },
            stop: (sessionId) => store.stop(sessionId)
        };
        const reading = readOrCreatePublicationCrypto({ subtle, store: observedStore, sessionId: SESSION });
        let crypto: PublicationCrypto | undefined;
        void reading.then((read) => {
            crypto = read;
        });

        await vi.advanceTimersByTimeAsync(TEST_PAGE_WAIT_MS - 1);
        expect([crypto, vi.getTimerCount()]).toStrictEqual([undefined, 1]);
        await vi.advanceTimersByTimeAsync(1);
        // Key generation runs on WebCrypto, outside the fake clock: the page writes its pair once it answers, and the
        // offer's wait starts within that write.
        await created.promise;
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(TEST_PAGE_WAIT_MS - 1);
        expect(crypto).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);

        expect((await reading).kind).toBe('available');
    });

    it('signs with its own pair at once where the page reaches no other page', async () => {
        vi.useFakeTimers();
        captureWarnings();
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_READ);

        const crypto = await readOrCreatePublicationCrypto({
            subtle,
            store: createPagePublicationKeyStore({ durable: failing }),
            sessionId: SESSION
        });

        expect(crypto.kind).toBe('available');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('warns once per session that its storage failed', async () => {
        const warnings = captureWarnings();
        const store = new BrowserPages().openPage(new InMemoryDurablePublicationKeyStore({ ...FAILED_READ, ...FAILED_WRITE }));

        await readOrCreatePublicationCrypto({ subtle, store, sessionId: SESSION });

        expect(warnings).toStrictEqual([
            ['Publication key storage-failed; the session\'s pages share its key over their channel: open rejected']
        ]);
    });

    it('closes the channel of a session the page left and ignores messages of another session', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_READ);
        const page = browser.openPage(failing);
        await readSessionKeyId(page);

        await readOrCreatePublicationCrypto({ subtle, store: page, sessionId: 'session-2' });

        expect(browser.readOpenChannelNames()).toStrictEqual(['rallar-publication-key:session-2']);
    });

    it('ends a read of a session the page left while it waited, posting nothing on the closed channel', async () => {
        captureWarnings();
        const page = new BrowserPages().openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ));

        const left = readOrCreatePublicationCrypto({ subtle, store: page, sessionId: SESSION });
        const next = await readOrCreatePublicationCrypto({ subtle, store: page, sessionId: 'session-2' });

        expect((await left).kind).toBe('available');
        expect(next.kind).toBe('available');
    });
});

describe('the session key pair under channel latency, queued Web Locks and slow storage', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('settles three failing pages on one pair when the last page offers its pair as the first two settle', async () => {
        captureWarnings();
        const [low, middle, high] = await createSortedKeyPairs(3);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const browser = new BrowserPages({ latencyMs: RACE_LATENCY_MS, waitMs: RACE_WAIT_MS });
        const failing = new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE);

        const keyIds = Promise.all([
            startPageAt(browser.openPage(failing), 0, middle),
            startPageAt(browser.openPage(failing), 2, high),
            startPageAt(browser.openPage(failing), 397, low)
        ]);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(new Set(await keyIds).size).toBe(1);
    });

    it('marks the session from a working page that settles on a failing page\'s pair, so a later page asks it', async () => {
        captureWarnings();
        const [low, middle, high] = await createSortedKeyPairs(3);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const browser = new BrowserPages({ latencyMs: RACE_LATENCY_MS, waitMs: RACE_WAIT_MS });
        const working = new InMemoryDurablePublicationKeyStore();

        const failingKeyId = startPageAt(browser.openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE)), 0, low);
        const workingKeyId = startPageAt(browser.openPage(delayWrites(working, 20)), 390, middle);
        setTimeout(() => browser.closePage(0), 2_000);
        const laterKeyId = startPageAt(browser.openPage(working), 2_400, high);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(await workingKeyId).toBe(await failingKeyId);
        expect(await laterKeyId).toBe(await workingKeyId);
        expect(working.pairs.get(SESSION)?.keyId).not.toBe(await workingKeyId);
    });

    it('settles a failing and a working page on one pair when their settled pairs would cross on the channel', async () => {
        captureWarnings();
        const [low, middle] = await createSortedKeyPairs(2);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const browser = new BrowserPages({ latencyMs: RACE_LATENCY_MS, waitMs: RACE_WAIT_MS });

        const failingKeyId = startPageAt(browser.openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE)), 0, low);
        const workingKeyId = startPageAt(browser.openPage(delayWrites(new InMemoryDurablePublicationKeyStore(), 2)), 399, middle);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(await workingKeyId).toBe(await failingKeyId);
    });

    it('marks the session from a page that takes an announced pair while its storage write is pending', async () => {
        captureWarnings();
        const [low, middle, high] = await createSortedKeyPairs(3);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const browser = new BrowserPages({ latencyMs: RACE_LATENCY_MS, waitMs: RACE_WAIT_MS });
        const storage = new InMemoryDurablePublicationKeyStore();

        const failingKeyId = startPageAt(browser.openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE)), 0, low);
        const slowKeyId = startPageAt(browser.openPage(delayWrites(storage, 1_000)), 100, middle);
        setTimeout(() => browser.closePage(0), 1_250);
        const laterKeyId = startPageAt(browser.openPage(storage), 1_300, high);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(await slowKeyId).toBe(await failingKeyId);
        expect(await laterKeyId).toBe(await slowKeyId);
    });

    it.each([
        ['fails', async () => ({ durable: new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE), keyId: expect.any(String) })],
        ['works', async () => ({ durable: delayWrites(new InMemoryDurablePublicationKeyStore(), 20), keyId: expect.any(String) })],
        ['holds a pair', async () => {
            const storage = new InMemoryDurablePublicationKeyStore();
            const stored = await createKeyPair();
            storage.pairs.set(SESSION, stored);
            return { durable: delayReads(storage, 20), keyId: stored.keyId };
        }]
    ])('leaves no channel and no mark of a session the page stops while it reads, where storage %s', async (label, toStorage) => {
        captureWarnings();
        const browser = new BrowserPages();
        const { durable, keyId } = await toStorage();
        const page = browser.openPage(durable);

        const read = readOrCreatePublicationCrypto({ subtle, store: page, sessionId: SESSION });
        setTimeout(() => page.stop(SESSION), 10);

        expect(readKeyId(await read)).toEqual(keyId);
        expect(browser.readOpenChannelNames()).toStrictEqual([]);
        expect(await browser.locks?.readHeld(`rallar:publication-key-unstored:${SESSION}`)).toBe(false);
        await readSessionKeyId(page);
        expect(browser.readOpenChannelNames()).toStrictEqual([`rallar-publication-key:${SESSION}`]);
    });

    it('leaves no channel and no mark of a session the page stops while it reads, where it then stops another session', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const page = browser.openPage(delayReads(new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE), 20));

        const read = readOrCreatePublicationCrypto({ subtle, store: page, sessionId: SESSION });
        setTimeout(() => page.stop(SESSION), 5);
        setTimeout(() => page.stop('session-2'), 10);

        expect((await read).kind).toBe('available');
        expect(browser.readOpenChannelNames()).toStrictEqual([]);
        expect(await browser.locks?.readHeld(`rallar:publication-key-unstored:${SESSION}`)).toBe(false);
    });

    it('shares the pair over the channel, with a warning, where storage keeps a written pair no read finds', async () => {
        const warnings = captureWarnings();
        const browser = new BrowserPages();
        const forgetting: InMemoryDurablePublicationKeyStore = Object.assign(new InMemoryDurablePublicationKeyStore(), {
            read: async () => Either.ofRight(null)
        });

        const keyIds = [await readSessionKeyId(browser.openPage(forgetting)), await readSessionKeyId(browser.openPage(forgetting))];

        expect(keyIds[1]).toBe(keyIds[0]);
        expect(warnings).toContainEqual([
            'Publication key storage-failed; the session\'s pages share its key over their channel: the written pair read back as absent'
        ]);
        expect(await browser.locks?.readHeld(`rallar:publication-key-unstored:${SESSION}`)).toBe(true);
    });

    it('closes the channel and releases the unstored mark of a session the page stops', async () => {
        captureWarnings();
        const browser = new BrowserPages();
        const page = browser.openPage(new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE));
        await readSessionKeyId(page);

        page.stop(SESSION);

        expect(browser.readOpenChannelNames()).toStrictEqual([]);
        expect(await browser.locks?.readHeld(`rallar:publication-key-unstored:${SESSION}`)).toBe(false);
    });

    it('signs alone where the runtime refuses to open the channel, and trusts working storage', async () => {
        const warnings = captureWarnings();
        const working = new InMemoryDurablePublicationKeyStore();
        working.pairs.set(SESSION, await createKeyPair());
        const page = createPagePublicationKeyStore({
            durable: working,
            openPort: () => {
                throw new DOMException('refused', 'SecurityError');
            },
            locks: new InMemoryPublicationKeyLocks()
        });

        expect(await readSessionKeyId(page)).toBe(working.pairs.get(SESSION)?.keyId);
        expect(warnings.flat().join()).toContain('Publication key channel could not open');
    });

    it('settles alone at once where the channel refuses a post, as for a key the browser cannot clone', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        captureWarnings();
        const page = createPagePublicationKeyStore({
            durable: new InMemoryDurablePublicationKeyStore(FAILED_READ_AND_WRITE),
            openPort: () => ({
                onmessage: null,
                postMessage: () => {
                    throw new DOMException('cannot clone', 'DataCloneError');
                },
                close: () => {}
            }),
            locks: new InMemoryPublicationKeyLocks()
        });

        const crypto = await readOrCreatePublicationCrypto({ subtle, store: page, sessionId: SESSION });

        expect(crypto.kind).toBe('available');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('acts as a runtime without Web Locks where the runtime refuses the lock or its query', async () => {
        captureWarnings();
        const refused = async (): Promise<never> => await Promise.reject(new DOMException('refused', 'SecurityError'));
        const working = new InMemoryDurablePublicationKeyStore();
        const locks: TabSharedPublicationKeyStore.Locks = {
            exclusive: { request: refused },
            readHeld: refused,
            startSharedHold: () => async () => {}
        };
        const pages = [0, 1].map(() => createPagePublicationKeyStore({ durable: working, locks }));

        const keyIds = [await readSessionKeyId(pages[0]), await readSessionKeyId(pages[1])];

        expect(keyIds).toStrictEqual([working.pairs.get(SESSION)?.keyId, working.pairs.get(SESSION)?.keyId]);
    });
});

/** Long enough that a race test's pages start, read storage and settle across each other's waits. */
const RACE_WAIT_MS = 400;
const RACE_LATENCY_MS = 4;

/** Starts a page at the time on the fake clock: it reads the session's pair, or writes its own where none is. */
function startPageAt(store: PublicationKeyStore, startMs: number, keyPair: SigningKeyPair): Promise<string> {
    return new Promise((resolve) => {
        setTimeout(async () => {
            const settled = await store.read(SESSION) ?? await store.write(SESSION, keyPair);
            resolve(settled.keyId);
        }, startMs);
    });
}

async function createSortedKeyPairs(count: number): Promise<SigningKeyPair[]> {
    const keyPairs = await Promise.all(Array.from({ length: count }, createKeyPair));
    return keyPairs.toSorted((first, second) => first.keyId < second.keyId ? -1 : 1);
}

async function readSessionKeyId(store: PublicationKeyStore): Promise<string | undefined> {
    return readKeyId(await readOrCreatePublicationCrypto({ subtle, store, sessionId: SESSION }));
}

function readKeyId(crypto: PublicationCrypto): string | undefined {
    return crypto.kind === 'available' ? crypto.keyPair.keyId : undefined;
}

async function createKeyPair(): Promise<SigningKeyPair> {
    return (await createSigningKeyPair(subtle)).fold(
        (failure) => {
            throw new Error(failure.message);
        },
        (keyPair) => keyPair
    );
}

function captureWarnings(): string[][] {
    const warnings: string[][] = [];
    vi.spyOn(console, 'warn').mockImplementation((...messages: string[]) => {
        warnings.push(messages);
    });
    return warnings;
}

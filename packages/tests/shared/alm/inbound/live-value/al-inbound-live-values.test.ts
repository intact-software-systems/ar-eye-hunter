import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import { isALDirectLiveValue } from '@shared/al-contracts/publication/is-al-direct-live-value.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { AL_VOLATILE_SESSION_LIMITS, ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    InboundTestAppHandOvers,
    type InboundTestRuntime
} from '../../inbound-runtime-test-fixture.ts';

const START_MS = Date.parse('2026-01-01T00:00:00Z');
const LIFETIME_MS = 1_000;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: START_MS });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('the live values of a page', () => {
    it.each([
        { arrivals: ['rtc 1', 'ws 1', 'ws 2', 'rtc 2'], heard: ['1', '2'] },
        { arrivals: ['ws 2', 'rtc 1', 'rtc 3', 'ws 2', 'ws 3'], heard: ['2', '3'] },
        { arrivals: ['rtc 3', 'ws 1', 'ws 2', 'rtc 1', 'ws 4', 'rtc 3'], heard: ['3', '4'] }
    ])('are heard once and never after a newer one, as $arrivals arrive', async ({ arrivals, heard }) => {
        const page = openPage();
        const values = new Map(['1', '2', '3', '4'].map((name) => [name, createValue(name)]));

        for (const [carrier, name] of arrivals.map((arrival) => arrival.split(' '))) {
            await page.receive(carrier as Carrier, values.get(name!)!);
        }

        expect(page.heard).toEqual(heard);
    });

    it('are newest per sender and stream', async () => {
        const page = openPage();

        await page.receive('rtc', createValue('3'));
        await page.receive('ws', createValue('2', { stream: 'other' }));
        await page.receive('ws', createValue('1', { senderId: 'another' }));

        expect(page.heard).toEqual(['3', '2', '1']);
    });

    it('are heard once when two of one stream were made in the same millisecond', async () => {
        const page = openPage();
        const [first, second] = ['first', 'second'].map((msgId) => {
            const value = createValue('1');
            return { ...value, id: { ...value.id, msgId } };
        });

        for (const value of [first!, second!, first!]) {
            await page.receive('rtc', value);
        }

        expect(page.heard).toEqual(['first', 'second']);
    });

    it('end on the later one of two made in the same millisecond, also when the other comes again', async () => {
        const sent: string[] = [];
        let listens = false;
        const page = openPage({
            plan: (plan) => ({ ...plan, forwarding: { ...plan.forwarding, enabled: true } }),
            forwardMessage: async ({ msg }) => void sent.push(readName(msg)),
            readLiveValueConsumers: () => listens ? [{ onMessage: async (value) => void page.heard.push(readName(value)) }] : []
        });
        const value = createValue('0');
        const [first, last] = ['first', 'last'].map((msgId) => ({ ...value, id: { ...value.id, msgId } }));

        for (const arrival of [first!, last!, first!, last!]) {
            await page.receive('rtc', arrival);
        }
        listens = true;
        page.rtc.runtime.releaseLiveValues();

        await vi.waitFor(() => expect(page.heard).toEqual(['last']));
        expect(sent).toEqual(['first', 'last']);
    });

    it('are heard although two copies of one value are judged at the same time', async () => {
        const page = openPage({ verifyPublicationProof: () => new Promise((resolve) => setTimeout(() => resolve(true), 5)) });
        const value = createValue('1');

        const outcomes = await Promise.all([page.receive('rtc', value), page.receive('ws', value)]);

        expect(page.heard).toEqual(['1']);
        expect(outcomes.map((outcome) => outcome.kind).toSorted()).toEqual(['admitted', 'duplicate']);
    });

    it('are refused once their deadline passed while their signature was checked', async () => {
        const page = openPage({
            verifyPublicationProof: async () => {
                vi.setSystemTime(START_MS + LIFETIME_MS);
                return true;
            }
        });

        expect(await page.receive('rtc', createValue('0'))).toEqual({ kind: 'not-admitted', reason: 'expired' });
        expect(page.heard).toEqual([]);
    });

    it('reach every other listener and every later call of one that throws or never settles', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const heard = { throws: [] as string[], neverSettles: [] as string[], settles: [] as string[] };
        const listeners = [
            (value: ALMessage) => {
                heard.throws.push(readName(value));
                throw new Error('thrown');
            },
            (value: ALMessage) => {
                heard.neverSettles.push(readName(value));
                return untilTestEnds();
            },
            async (value: ALMessage) => void heard.settles.push(readName(value))
        ];
        const page = openPage({ readLiveValueConsumers: () => listeners.map((onMessage) => ({ onMessage })) });

        await page.receive('rtc', createValue('1'));
        await page.receive('rtc', createValue('2'));

        expect(heard).toEqual({ throws: ['1', '2'], neverSettles: ['1', '2'], settles: ['1', '2'] });
    });

    it('are heard although they cannot be passed on', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const page = openPage({
            plan: (plan) => ({ ...plan, forwarding: { ...plan.forwarding, enabled: true } }),
            forwardMessage: () => Promise.reject(new Error('no route'))
        });

        expect(await page.receive('rtc', createValue('1'))).toEqual({ kind: 'admitted' });
        expect(await page.receive('rtc', createValue('2'))).toEqual({ kind: 'admitted' });
        expect(page.heard).toEqual(['1', '2']);
    });

    it('are heard without a wait for the next page that takes them, or for storage', async () => {
        const storage = Promise.withResolvers<void>();
        const nextPage = Promise.withResolvers<void>();
        const page = openPage({
            plan: (plan) => ({ ...plan, forwarding: { ...plan.forwarding, enabled: true } }),
            forwardMessage: () => nextPage.promise,
            openStorage: () => storage.promise
        });

        const received = ['1', '2'].map((name) => page.receive('rtc', createValue(name)));
        await new Promise((resolve) => setImmediate(resolve));
        const heard = [...page.heard];
        storage.resolve();

        expect((await Promise.all(received)).map((admission) => admission.kind)).toEqual(['admitted', 'admitted']);
        nextPage.resolve();
        expect(heard).toEqual(['1', '2']);
    });

    it('are passed on once by a page that shows them to nobody', async () => {
        const sent: string[] = [];
        const page = openPage({
            plan: (plan) => ({ ...plan, localDelivery: { ...plan.localDelivery, enabled: false }, forwarding: { ...plan.forwarding, enabled: true } }),
            forwardMessage: async ({ msg }) => void sent.push(readName(msg))
        });
        const value = createValue('1');

        await page.receive('rtc', value);

        expect(await page.receive('rtc', value)).toEqual({ kind: 'duplicate', cause: 'handed-on' });
        expect(sent).toEqual(['1']);
        expect(page.heard).toEqual([]);
    });

    it('are passed on again to a page that a newer layout adds, the newest of the stream alone', async () => {
        const sentAgain: string[] = [];
        const page = openPage({
            plan: (plan) => plan.dropReason ? plan : { ...plan, forwarding: { ...plan.forwarding, enabled: true, nextHopPeerIds: ['added'] } },
            readHeldRouteServedPeerIds: () => ['served'],
            forwardRetriedCopy: async ({ msg, toPeerIds }) => void sentAgain.push(...toPeerIds.map((peerId) => `${readName(msg)} to ${peerId}`))
        });
        const values = ['1', '2'].map((name) => createValue(name));

        for (const value of [...values, ...values]) {
            await page.receive('rtc', value);
        }

        expect(sentAgain).toEqual(['2 to added']);
    });

    it('are not given to the relay of a page whose plan passes them on to nobody', async () => {
        const sent: string[] = [];
        const page = openPage({ forwardMessage: async ({ msg }) => void sent.push(readName(msg)) });

        await page.receive('rtc', createValue('1'));

        expect(page.heard).toEqual(['1']);
        expect(sent).toEqual([]);
    });

    it('are heard no more once the page closed while their signature was checked', async () => {
        const check = Promise.withResolvers<boolean>();
        const page = openPage({ verifyPublicationProof: () => check.promise });
        const received = page.receive('rtc', createValue('1'));

        const closed = page.rtc.runtime.dispose();
        check.resolve(true);

        expect(await received).toEqual({ kind: 'disposed' });
        await closed;
        expect(page.heard).toEqual([]);
    });

    it('wait for a listener, which hears the newest one that is not late', async () => {
        let listens = false;
        const page = openPage({ readLiveValueConsumers: () => listens ? [{ onMessage: async (value) => void page.heard.push(readName(value)) }] : [] });
        await page.receive('rtc', createValue('0', { stream: 'late' }));
        vi.setSystemTime(START_MS + LIFETIME_MS);
        await page.receive('rtc', createValue('500'));
        await page.receive('rtc', createValue('501'));
        await page.receive('rtc', createValue('500', { stream: 'passed on the other carrier' }));
        await page.receive('ws', createValue('502', { stream: 'passed on the other carrier' }));

        listens = true;
        page.rtc.runtime.releaseLiveValues();
        await vi.waitFor(() => expect(page.heard).toEqual(['501']));
        page.ws.runtime.releaseLiveValues();
        await vi.waitFor(() => expect(page.heard).toEqual(['501', '502']));
    });

    it('keep one value of a stream waiting, so a busy one fills no memory', async () => {
        const page = openPage({ readLiveValueConsumers: () => [] });

        const outcomes = [];
        for (let made = 0; made <= AL_VOLATILE_SESSION_LIMITS.maxAdmissions; made += 1) {
            outcomes.push((await page.receive('rtc', createValue(`${made}`))).kind);
        }

        expect(new Set(outcomes)).toEqual(new Set(['admitted']));
    });

    it('keep one value of a stream waiting over RTC also when newer ones come over WS in between', async () => {
        const page = openPage({ readLiveValueConsumers: () => [] });

        const outcomes = [];
        for (let made = 0; made <= 2 * AL_VOLATILE_SESSION_LIMITS.maxAdmissions; made += 1) {
            const stream = `${made % 300}`;
            outcomes.push((await page.receive(Math.floor(made / 300) % 2 === 0 ? 'rtc' : 'ws', createValue(`${made}`, { stream }))).kind);
        }

        expect(new Set(outcomes)).toEqual(new Set(['admitted']));
    });

    it('are forgotten once their time is past when another one is kept', async () => {
        const asked: string[] = [];
        const page = openPage({
            readLiveValueConsumers: (value) => {
                asked.push(readName(value));
                return [];
            }
        });
        await page.receive('rtc', createValue('0', { stream: 'late' }));
        vi.setSystemTime(START_MS + LIFETIME_MS);
        await page.receive('rtc', createValue('500'));
        asked.length = 0;

        page.rtc.runtime.releaseLiveValues();

        await vi.waitFor(() => expect(asked).toEqual(['500']));
    });

    it('are refused when those of other streams that wait leave no room', async () => {
        const page = openPage({ readLiveValueConsumers: () => [] });
        for (let stream = 0; stream < AL_VOLATILE_SESSION_LIMITS.maxAdmissions; stream += 1) {
            await page.receive('rtc', createValue('1', { stream: `${stream}` }));
        }

        expect(await page.receive('rtc', createValue('1', { stream: 'over' }))).toMatchObject({ kind: 'not-admitted', reason: 'overloaded' });
    });

    it('are heard over the other carrier after one refused them for lack of room', async () => {
        let listens = false;
        const page = openPage({ readLiveValueConsumers: () => listens ? [{ onMessage: async (value) => void page.heard.push(readName(value)) }] : [] });
        for (let stream = 0; stream < AL_VOLATILE_SESSION_LIMITS.maxAdmissions; stream += 1) {
            await page.receive('rtc', createValue('1', { stream: `${stream}` }));
        }
        const value = createValue('2', { stream: 'over' });
        await page.receive('rtc', value);

        listens = true;

        expect(await page.receive('ws', value)).toEqual({ kind: 'admitted' });
        expect(page.heard).toEqual(['2']);
    });

    it('wait for no listener once the page closed', async () => {
        let listens = false;
        const page = openPage({ readLiveValueConsumers: () => listens ? [{ onMessage: async (value) => void page.heard.push(readName(value)) }] : [] });
        await page.receive('rtc', createValue('1'));
        await page.rtc.runtime.dispose();

        listens = true;
        page.rtc.runtime.releaseLiveValues();
        await new Promise((resolve) => setImmediate(resolve));

        expect(page.heard).toEqual([]);
    });

    it('count against what the session keeps in memory, and only once', async () => {
        const page = openPage();
        const value = createValue('1');

        await page.receive('rtc', value);
        await page.receive('ws', value);

        expect(page.budget.readReport(START_MS + 1).inbound.admissions).toBe(1);
        expect(page.budget.readReport(START_MS + 1 + LIFETIME_MS).inbound.admissions).toBe(0);
    });
});

describe('the messages a page hands on without a lane', () => {
    it('are the values of a live channel', () => {
        expect(isALDirectLiveValue(createValue('1'))).toBe(true);
    });

    it.each<[string, (value: ALMessage) => ALMessage]>([
        ['durable', (value) => withQos(value, { durability: { algo: 'local-inbox' } })],
        ['not replaced by a newer one', (value) => withQos(value, { supersedence: { algo: 'none' } })],
        ['reliable', (value) => ({ ...value, delivery: { ...value.delivery!, reliability: 'at-least-once' } })],
        ['confirmed by its receivers', (value) => ({ ...value, delivery: { ...value.delivery!, ack: 'receiver' } })],
        ['numbered', (value) => ({ ...value, ordering: { orderingKey: 'room', seq: 1 } })],
        ['owned by one receiver', (value) => ({ ...value, delivery: { ...value.delivery!, ownership: 'exclusive' } })],
        [
            'the replacement of a message it names',
            (value) => withQos(value, { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose', replacesMsgId: 'chat' } } })
        ]
    ])('are not those that are %s', (_, change) => {
        expect(isALDirectLiveValue(change(createValue('1')))).toBe(false);
    });
});

type Carrier = 'rtc' | 'ws';

interface Page {
    readonly rtc: InboundTestRuntime;
    readonly ws: InboundTestRuntime;
    readonly heard: string[];
    readonly budget: ALVolatileSessionBudget;
    receive(carrier: Carrier, value: ALMessage): Promise<ALInboundMessageRuntime.Admission>;
}

type PagePorts = Pick<
    ALInboundMessageRuntime.Dependencies,
    'forwardMessage' | 'forwardRetriedCopy' | 'readHeldRouteServedPeerIds' | 'readLiveValueConsumers' | 'verifyPublicationProof'
>;

/** Both carriers of one page, which share their volatile stores and the record of what the page was handed. */
function openPage(input: PagePorts & {
    readonly plan?: Parameters<typeof createInboundTestRuntime>[0]['plan'];
    /** Absent, storage is open from the start. */
    readonly openStorage?: () => Promise<void>;
} = {}): Page {
    const heard: string[] = [];
    const budget = new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS);
    const volatileStores = createVolatileALInboundRuntimeStores({ namespace: 'page', nowMs: Date.now, workNowMs: Date.now }, budget);
    const appHandOvers = new InboundTestAppHandOvers();
    const open = (carrier: Carrier) => {
        const stores = createInboundTestStores({ namespace: carrier, storage: 'memory', observer: createPassThroughIndexedDbOperationObserver() });
        if (input.openStorage !== undefined) {
            vi.spyOn(stores.admissionStore, 'ready').mockImplementation(input.openStorage);
        }
        return createInboundTestRuntime({
            carrier,
            effectWorkerId: carrier,
            stores,
            volatileStores,
            appHandOvers,
            readLiveValueConsumers: () => [{ onMessage: async (value) => void heard.push(readName(value)) }],
            ...input
        });
    };
    const page = { rtc: open('rtc'), ws: open('ws'), heard, budget };
    return {
        ...page,
        receive: async (carrier, value) => {
            const admission = await page[carrier].runtime.admitIncomingMessage(
                value,
                carrier === 'rtc' ? { kind: 'rtc-peer', peerId: value.id.senderId } : { kind: 'trusted-server' }
            );
            return admission.fold((rejection) => expect.fail(JSON.stringify(rejection)), (admitted) => admitted);
        }
    };
}

/** A value made as many milliseconds after the start as its name says. */
function createValue(name: string, { stream = 'pose', senderId }: { readonly stream?: string; readonly senderId?: string; } = {}): ALMessage {
    const message = createInboundTestMessage({ msgId: `${stream}-${name}`, senderId, durability: 'volatile', supersedenceKey: stream });
    const createdAtMs = START_MS + Number(name);
    return {
        ...message,
        id: { ...message.id, ts: createdAtMs },
        audit: undefined,
        constraints: { expiresAtMs: createdAtMs + LIFETIME_MS },
        delivery: { reliability: 'best-effort', ack: 'none' }
    };
}

function withQos(value: ALMessage, qos: ALQosPolicyRequest): ALMessage {
    return { ...value, qos: { ...value.qos, ...qos } };
}

function readName(value: ALMessage): string {
    return value.id.msgId.split('-').at(-1)!;
}

function untilTestEnds(): Promise<void> {
    return new Promise((_, reject) => onTestFinished(() => reject(new Error('The case ended'))));
}

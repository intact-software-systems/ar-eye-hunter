import type { RallarMessage, RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { rallar } from '@shared-web/browser/rallar.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { describe, expect, it } from 'vitest';

import type { EdgeTrialArrivalWay } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import type { EdgeSendEnd, EdgeSenderPolicy } from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-sender-stream.ts';
import { EdgeReliableRoomChannel, type EdgeFrameKind } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/edge-reliable-room-channel.ts';

const LINK_MS = 10;
const POLICY: EdgeSenderPolicy = {
    wait: { initialMs: 1_000, minMs: 1_000, maxMs: 8_000 },
    maxResends: 2,
    maxOpenMessages: 100,
    refusedRetryMs: 250,
    handOverAfterMs: 8_000,
    lastTryAfterMs: undefined,
    asking: undefined
};

type Carrier = 'rtc' | 'ws';
type Listener = (payload: object, message: RallarMessage<object>) => void;

interface Copy {
    readonly carrier: Carrier;
    readonly typeId: string;
    readonly from: string;
    readonly to: string;
    readonly atMs: number;
}

interface TrialPlayer {
    readonly channel: EdgeReliableRoomChannel<{ readonly text: string; }>;
    readonly given: { readonly text: string; readonly way: EdgeTrialArrivalWay; readonly atMs: number; }[];
    readonly ends: (EdgeSendEnd & { readonly atMs: number; })[];
    readonly resentTo: (readonly string[])[];
    readonly frames: EdgeFrameKind[];
    readonly serverCopies: string[];
    readonly handedOver: { readonly reason: string; readonly owed: readonly string[]; readonly atMs: number; }[];
}

/**
 * A room whose carriers the test decides for each copy. Its server sends a listed room send to who is in the room, and
 * expects a receipt from those alone, as Rallar's does with a broadcast (`toWsQueueBoxServerFrozenAudience`).
 */
class TestRoom {
    readonly copies: Copy[] = [];
    nowMs = 0;
    /** Of each session whose page is in the room. */
    readonly stays = new Map<string, string>();
    knowsRoom = true;
    /** Whether the copy arrives; every one does unless the test says otherwise. */
    arrives: (copy: Copy) => boolean = () => true;
    toTravelMs: (copy: Copy) => number = () => LINK_MS;
    /** Whether the carrier refuses the whole send. */
    refuses: (carrier: Carrier, from: string) => boolean = () => false;
    private readonly policy: EdgeSenderPolicy;
    private readonly listeners = new Map<string, Listener>();
    private readonly engineByPage = new Map<string, { readonly run: () => void; dueAtMs: number | undefined; }>();
    private timers: { readonly atMs: number; readonly run: () => void; }[] = [];

    constructor(policy: EdgeSenderPolicy = POLICY) {
        this.policy = policy;
    }

    /** Opens the player's page; again for the same name, it is loaded anew and has lost what it had. */
    open(name: string): TrialPlayer {
        const stay = Number(this.stays.get(name) ?? 0) + 1;
        this.stays.set(name, String(stay));
        const player: Omit<TrialPlayer, 'channel'> = { given: [], ends: [], resentTo: [], frames: [], serverCopies: [], handedOver: [] };
        const channel = new EdgeReliableRoomChannel<{ readonly text: string; }>({
            messages: { room: ({ typeId }: { readonly typeId: string; }) => this.createLane(name, typeId) } as unknown as typeof rallar.messages,
            queueEngine: this.createEngine(name) as InboxOutboxEngine,
            nowMs: () => this.nowMs,
            selfSessionId: name,
            roomId: 'room',
            readRoomStays: () => new Map(this.knowsRoom ? this.stays : []),
            deliver: ({ text }, way) => player.given.push({ text, way, atMs: this.nowMs }),
            reportEnd: (end) => player.ends.push({ ...end, atMs: this.nowMs }),
            reportResend: (_message, recipients) => player.resentTo.push(recipients),
            reportHandOver: ({ handOverReason, owed }) => player.handedOver.push({ reason: handOverReason, owed: [...owed], atMs: this.nowMs }),
            reportServerCopy: (_position, msgId) => player.serverCopies.push(msgId),
            reportWorkDelay: () => undefined,
            observeFrame: (_handle, kind) => player.frames.push(kind),
            reportFailure: (error) => {
                throw error;
            },
            cache: undefined
        }, {
            sender: this.policy,
            receiver: {
                ackDelayMs: 50,
                forgetAfterMs: 60_000,
                gapWaitMs: this.policy.asking && 100,
                asking: this.policy.asking && { ...this.policy.asking, gapRandomMs: 0, random: () => 0 }
            },
            confirmationTtlMs: 30_000
        });
        channel.start();
        return { ...player, channel };
    }

    leave(name: string): void {
        this.stays.delete(name);
        this.engineByPage.delete(name);
    }

    async runUntil(untilMs: number): Promise<void> {
        for (; this.nowMs <= untilMs; this.nowMs += LINK_MS / 2) {
            const due = this.timers.filter(({ atMs }) => atMs <= this.nowMs);
            this.timers = this.timers.filter(({ atMs }) => atMs > this.nowMs);
            due.forEach(({ run }) => run());
            for (const engine of [...this.engineByPage.values()]) {
                if ((engine.dueAtMs ?? Infinity) <= this.nowMs) {
                    engine.run();
                }
            }
            // A handle answers in promises, and no clock moves for them.
            await new Promise((resolve) => setImmediate(resolve));
        }
    }

    toCopies(carrier: Carrier, typeId = 'edge.trial.data.v1'): readonly string[] {
        return this.copies.filter((copy) => copy.carrier === carrier && copy.typeId === typeId)
            .map(({ from, to, atMs }) => `${from}>${to} ${atMs}`);
    }

    private createEngine(name: string): Partial<InboxOutboxEngine> {
        return {
            includeTask: (_id, task) => {
                this.engineByPage.set(name, { run: () => void task.runnable(), dueAtMs: undefined });
                return undefined as never;
            },
            wakeAt: (_id, readyAtMs) => {
                const engine = this.engineByPage.get(name);
                if (engine !== undefined) {
                    engine.dueAtMs = readyAtMs;
                }
            }
        };
    }

    private createLane(name: string, typeId: string): object {
        const send = (carrier: Carrier) => async (payload: object, { recipientPeerIds }: { recipientPeerIds: string[]; }) =>
            this.send({ carrier, typeId, from: name }, payload, recipientPeerIds);
        const listen = (carrier: Carrier) => (listener: Listener) => this.listeners.set(`${carrier}/${typeId}/${name}`, listener);
        return { sendRtc: send('rtc'), sendWs: send('ws'), onRtc: listen('rtc'), onWs: listen('ws') };
    }

    private send(
        sent: Pick<Copy, 'carrier' | 'typeId' | 'from'>,
        payload: object,
        recipients: readonly string[]
    ): RallarMessageHandle {
        const confirmed: string[] = [];
        const observers: ((state: object) => void)[] = [];
        const refused = this.refuses(sent.carrier, sent.from);
        const expected = recipients.filter((to) => this.stays.has(to));
        const lifecycle = () => ({
            state: refused ? 'rejected' : sent.carrier === 'ws' && confirmed.length === expected.length ? 'acknowledged' : 'transport-accepted',
            evidence: { confirmedRecipientPeerIds: [...confirmed] }
        });
        for (const to of refused ? [] : sent.carrier === 'ws' ? expected : recipients) {
            const copy = { ...sent, to, atMs: this.nowMs };
            this.copies.push(copy);
            if (this.arrives(copy) && this.stays.has(to)) {
                this.timers.push({
                    atMs: this.nowMs + this.toTravelMs(copy),
                    run: () => {
                        this.listeners.get(`${sent.carrier}/${sent.typeId}/${to}`)!(
                            payload,
                            { senderId: sent.from, raw: {} } as RallarMessage<object>
                        );
                        if (sent.carrier === 'ws') {
                            confirmed.push(to);
                            observers.forEach((observer) => observer(lifecycle()));
                        }
                    }
                });
            }
        }
        // The server's answer to the send itself, a refusal or a receipt that waits for nobody, comes later as well.
        this.timers.push({ atMs: this.nowMs + LINK_MS, run: () => observers.forEach((observer) => observer(lifecycle())) });
        return {
            msgId: `${sent.carrier}-${this.nowMs}`,
            lifecycle,
            wait: async () => ({ status: 'settled', lifecycle: lifecycle() }),
            onEvent: (observer: (state: object) => void) => {
                observers.push(observer);
                return () => undefined;
            }
        } as unknown as RallarMessageHandle;
    }
}

const HELLO = { payload: { text: 'hello' }, audience: ['b', 'c'], ttlMs: 30_000 };

function openThree(room: TestRoom) {
    return { a: room.open('a'), b: room.open('b'), c: room.open('c') };
}

function toTexts({ given }: TrialPlayer): readonly string[] {
    return given.map(({ text, way }) => `${text} ${way}`);
}

describe('a reliable room message of the two ends', () => {
    it('needs no resend and no server when RTC carries it', async () => {
        const room = new TestRoom();
        const { a, b, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect([toTexts(b), toTexts(c)]).toEqual([['hello first-copy'], ['hello first-copy']]);
        expect(a.ends).toMatchObject([{ state: 'acknowledged', missing: [] }]);
        expect([a.frames, b.frames]).toEqual([['data'], ['confirmation']]);
        expect([room.toCopies('rtc').length, room.toCopies('ws').length]).toEqual([2, 0]);
    });

    it('goes over the server to the one recipient that RTC never reaches, as behind a link that stays closed', async () => {
        const room = new TestRoom();
        room.arrives = ({ carrier, to }) => carrier === 'ws' || to !== 'c';
        const { a, b, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect([toTexts(b), toTexts(c)]).toEqual([['hello first-copy'], ['hello ws']]);
        expect(room.toCopies('ws')).toEqual(['a>c 7000']);
        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
        expect(a.ends[0]!.atMs).toBeLessThan(7_100);
        expect(a.handedOver).toEqual([{ reason: 'unanswered', owed: ['c'], atMs: 7_000 }]);
        expect(a.serverCopies).toEqual(['ws-7000']);
    });

    it('is lost behind that link when the server is left out', async () => {
        const room = new TestRoom({ ...POLICY, handOverAfterMs: undefined });
        room.arrives = ({ to }) => to !== 'c';
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(c.given).toEqual([]);
        expect(a.ends).toMatchObject([{ state: 'failed', missing: ['c'] }]);
    });

    it('is given once when it comes both ways, and the sender hears of it once', async () => {
        const room = new TestRoom();
        // The page has it, and none of its own confirmations gets through.
        room.arrives = ({ from, typeId }) => !(from === 'c' && typeId === 'edge.trial.confirmation.v1');
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(room.toCopies('ws')).toEqual(['a>c 7000']);
        expect(toTexts(c)).toEqual(['hello first-copy']);
        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
    });

    it('is asked for again by a resend when its confirmation is lost once, as with a relay whose link closes', async () => {
        const room = new TestRoom();
        let lost = 0;
        room.arrives = ({ from, typeId }) => from !== 'c' || typeId !== 'edge.trial.confirmation.v1' || lost++ > 0;
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(a.resentTo).toEqual([['c']]);
        expect(toTexts(c)).toEqual(['hello first-copy']);
        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
        expect(room.toCopies('ws')).toEqual([]);
    });

    it('is given once when the server brings it first and a slow link later', async () => {
        const room = new TestRoom();
        room.toTravelMs = ({ carrier, to }) => carrier === 'rtc' && to === 'c' ? 9_000 : LINK_MS;
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(toTexts(c)).toEqual(['hello ws']);
        expect(c.given[0]!.atMs).toBe(7_010);
        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
    });

    it('goes to the server at once when RTC refuses it', async () => {
        const room = new TestRoom();
        room.refuses = (carrier) => carrier === 'rtc';
        const { a, b } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(1_000);

        expect(toTexts(b)).toEqual(['hello ws']);
        expect(a.handedOver).toMatchObject([{ reason: 'first-copy-refused', owed: ['b', 'c'] }]);
        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
        expect(a.ends[0]!.atMs).toBeLessThan(100);
    });

    it('tries a refused resend again soon, and not only after the next wait', async () => {
        const room = new TestRoom();
        room.arrives = ({ to, atMs }) => to !== 'c' || atMs > 0;
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(500);
        room.refuses = (carrier, from) => carrier === 'rtc' && from === 'a' && room.nowMs < 1_100;
        await room.runUntil(31_000);

        expect(toTexts(c)).toEqual(['hello resend']);
        expect(c.given[0]!.atMs).toBeLessThan(1_300);
        expect(room.toCopies('ws')).toEqual([]);
    });

    it('ends expired when the server refuses it too, which gets it only once, as from today\'s fallback', async () => {
        const room = new TestRoom();
        const offers: string[] = [];
        room.refuses = (carrier) => offers.push(carrier) > 0;
        const { a, b } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(offers).toEqual(['rtc', 'ws']);
        expect(b.given).toEqual([]);
        expect(a.ends).toMatchObject([{ state: 'expired', missing: ['b', 'c'], atMs: 30_000 }]);
    });

    it('is not told acknowledged for a player who left without it, though the server waits for nobody', async () => {
        const room = new TestRoom();
        room.arrives = ({ carrier, to }) => carrier === 'ws' || to !== 'c';
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(5_000);
        room.leave('c');
        await room.runUntil(31_000);

        expect(c.given).toEqual([]);
        expect(a.ends).toMatchObject([{ state: 'expired', missing: ['c'] }]);
    });

    it('is sent again over RTC while the page knows nobody in the room', async () => {
        const room = new TestRoom();
        room.arrives = ({ to, atMs }) => to !== 'c' || atMs > 0;
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(500);
        room.knowsRoom = false;
        await room.runUntil(2_000);

        expect(toTexts(c)).toEqual(['hello resend']);
    });

    it('is confirmed over the server alone when the server brought it', async () => {
        const room = new TestRoom();
        room.refuses = (carrier, from) => carrier === 'rtc' && from === 'a';
        const { a } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
        expect(room.toCopies('rtc', 'edge.trial.confirmation.v1')).toEqual([]);
    });

    it('reaches a page that confirmed it and was loaded anew before the hand-over', async () => {
        const room = new TestRoom();
        room.arrives = ({ carrier, to }) => carrier === 'ws' || to !== 'c';
        const { a, b } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(2_000);
        expect(toTexts(b)).toEqual(['hello first-copy']);
        const loadedAnew = room.open('b');
        await room.runUntil(31_000);

        expect(toTexts(loadedAnew)).toEqual(['hello ws']);
        expect(room.toCopies('ws')).toEqual(['a>b 7000', 'a>c 7000']);
        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
    });

    it('ends expired and names the player who left, and sends that player nothing more over RTC', async () => {
        const room = new TestRoom();
        const { a } = openThree(room);
        room.leave('c');
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(room.toCopies('rtc')).toEqual(['a>b 0', 'a>c 0']);
        expect(a.ends).toMatchObject([{ state: 'expired', missing: ['c'], atMs: 30_000 }]);
    });

    it('starts a stream of its own after the sender loads its page anew', async () => {
        const room = new TestRoom();
        // A confirmation of the first stream is still under way when the second one starts, at the same position.
        room.toTravelMs = ({ typeId }) => typeId === 'edge.trial.confirmation.v1' ? 1_000 : LINK_MS;
        const { a, b } = openThree(room);
        a.channel.send({ ...HELLO, audience: ['b'] });
        await room.runUntil(500);
        room.arrives = ({ from }) => from !== 'a';
        const loadedAnew = room.open('a');
        loadedAnew.channel.send({ ...HELLO, audience: ['b'], payload: { text: 'anew' } });
        await room.runUntil(1_200);
        expect(loadedAnew.ends).toEqual([]);

        room.arrives = () => true;
        await room.runUntil(31_000);
        expect(toTexts(b)).toEqual(['hello first-copy', 'anew resend']);
        expect(loadedAnew.ends).toMatchObject([{ state: 'acknowledged' }]);
    });
});

describe('a reliable room message whose receivers ask', () => {
    const ASKING = { ...POLICY, asking: { slowConfirmationMs: 2_000, joinMs: 50 } };

    it('comes again as soon as the next one shows that it is missing, and not after the slow confirmation', async () => {
        const room = new TestRoom(ASKING);
        const { a, b, c } = openThree(room);
        a.channel.send({ ...HELLO, payload: { text: 'one' } });
        await room.runUntil(200);
        room.arrives = ({ to }) => to !== 'c';
        a.channel.send({ ...HELLO, payload: { text: 'two' } });
        await room.runUntil(400);
        room.arrives = () => true;
        a.channel.send({ ...HELLO, payload: { text: 'three' } });
        await room.runUntil(31_000);

        expect(toTexts(b)).toEqual(['one first-copy', 'two first-copy', 'three first-copy']);
        expect(toTexts(c)).toEqual(['one first-copy', 'three first-copy', 'two resend']);
        expect(c.given[2]!.atMs).toBeLessThan(700);
        expect(a.resentTo).toEqual([['c']]);
        expect(a.ends.map(({ state }) => state)).toEqual(['acknowledged', 'acknowledged', 'acknowledged']);
        expect(room.toCopies('rtc').filter((copy) => copy.startsWith('a>c'))).toHaveLength(4);
        expect(room.toCopies('ws')).toEqual([]);
    });

    it('comes again after a gap that a copy from the server showed', async () => {
        const room = new TestRoom(ASKING);
        const { a, c } = openThree(room);
        a.channel.send({ ...HELLO, payload: { text: 'one' } });
        await room.runUntil(200);
        room.arrives = ({ to }) => to !== 'c';
        a.channel.send({ ...HELLO, payload: { text: 'two' } });
        await room.runUntil(400);
        room.arrives = () => true;
        room.refuses = (carrier, from) => carrier === 'rtc' && from === 'a' && room.nowMs < 410;
        a.channel.send({ ...HELLO, payload: { text: 'three' } });
        await room.runUntil(700);

        expect(toTexts(c)).toEqual(['one first-copy', 'three ws', 'two resend']);
    });

    it('comes again by the timer when it was the last one', async () => {
        const room = new TestRoom(ASKING);
        room.arrives = ({ to, atMs }) => to !== 'c' || atMs > 0;
        const { a, c } = openThree(room);
        a.channel.send(HELLO);
        await room.runUntil(31_000);

        expect(toTexts(c)).toEqual(['hello resend']);
        expect(c.given[0]!.atMs).toBe(3_010);
        expect(a.ends).toMatchObject([{ state: 'acknowledged' }]);
    });
});

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { GuestMessage } from '../../../apps/rallar-stage/src/audience/guest-message.ts';
import { MessagesToHost } from '../../../apps/rallar-stage/src/follow/messages-to-host.ts';
import type { Scene } from '../../../apps/rallar-stage/src/show/scene.ts';

const HOST_PAGE = ['host-page'];
const poll = { kind: 'poll', pollId: 2, question: 'Yes?', choices: ['Yes', 'No'], receivedIds: [] } as const;
const questions = { kind: 'questions', shown: null, waitingIds: [], doneIds: [] } as const;

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] }));
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    sessionStorage.clear();
});

function openPhone(scene: Scene, hostSessionIds: readonly string[] = HOST_PAGE) {
    const sent: { readonly message: GuestMessage; readonly to: readonly string[] | undefined; }[] = [];
    const sendWs = vi.fn(async (message: GuestMessage, options?: { readonly recipientPeerIds?: readonly string[]; }) => {
        sent.push({ message, to: options?.recipientPeerIds });
    });
    const toHost = new MessagesToHost({
        channel: { sendWs } as object as MessagesToHost.Input['channel'],
        roomId: 'show-room',
        changed: () => {}
    });
    onTestFinished(() => toHost.stop());
    toHost.follow({ scene, hostSessionIds });
    return { toHost, sent, sendWs };
}

describe('a vote on its way to the host', () => {
    it('goes to the pages of the host alone, and again every five seconds until the host has it', async () => {
        const { toHost, sent } = openPhone(poll);
        toHost.vote(2, 1);
        await vi.advanceTimersByTimeAsync(10_000);
        const vote = toHost.getKept().votes[0]!;
        expect(sent).toEqual([1, 2, 3].map(() => ({ message: vote, to: HOST_PAGE })));

        toHost.follow({ scene: { ...poll, receivedIds: [vote.id] }, hostSessionIds: HOST_PAGE });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(sent).toHaveLength(3);
    });

    it('is not sent more often because the show changes meanwhile', () => {
        const { toHost, sent } = openPhone(poll);
        toHost.vote(2, 1);
        toHost.follow({ scene: { ...poll, receivedIds: ['other'] }, hostSessionIds: HOST_PAGE });
        expect(sent).toHaveLength(1);
    });

    it('waits while the host is away and goes at once when the host is back', async () => {
        const { toHost, sent } = openPhone(poll, []);
        toHost.vote(2, 1);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(sent).toEqual([]);
        toHost.follow({ scene: poll, hostSessionIds: ['new-host-page'] });
        expect(sent).toMatchObject([{ to: ['new-host-page'] }]);
    });

    it('is a new one with a higher order only when the guest chooses something else', () => {
        const { toHost, sent } = openPhone(poll);
        toHost.vote(2, 1);
        toHost.vote(2, 1);
        toHost.vote(2, 0);
        expect(sent.map(({ message }) => message)).toMatchObject([{ choice: 1 }, { choice: 0 }]);
        expect(sent[1]!.message.order).toBeGreaterThan(sent[0]!.message.order);
        expect(sent[1]!.message.id).not.toBe(sent[0]!.message.id);
    });

    it('ends when the show no longer asks for it', async () => {
        const { toHost, sent } = openPhone(poll);
        toHost.vote(2, 1);
        toHost.follow({ scene: { kind: 'line', line: 'Break' }, hostSessionIds: HOST_PAGE });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(sent).toHaveLength(1);
    });

    it('outnumbers one from another tab of this guest when it is the later one', async () => {
        const older = openPhone(poll);
        older.toHost.vote(2, 1);
        await vi.advanceTimersByTimeAsync(1_000);
        const newer = openPhone(poll);
        newer.toHost.vote(2, 0);
        await vi.advanceTimersByTimeAsync(1_000);
        older.toHost.vote(2, 0);
        expect(older.sent.at(-1)!.message.order).toBeGreaterThan(newer.sent.at(-1)!.message.order);
    });

    it('outnumbers it also in a tab whose own clock stood still while the phone slept', () => {
        const older = openPhone(poll);
        older.toHost.vote(2, 1);
        const wokenAtMs = performance.now();
        vi.setSystemTime(Date.now() + 600_000);
        const clock = vi.spyOn(performance, 'now').mockReturnValue(wokenAtMs + 600_000);
        const newer = openPhone(poll);
        newer.toHost.vote(2, 0);
        clock.mockReturnValue(wokenAtMs);
        vi.setSystemTime(Date.now() + 1_000);
        older.toHost.vote(2, 0);
        expect(older.sent.at(-1)!.message.order).toBeGreaterThan(newer.sent.at(-1)!.message.order);
    });

    it('is forgotten when one from another tab of this guest took its place', async () => {
        const { toHost, sent } = openPhone(poll);
        toHost.vote(2, 1);
        toHost.follow({ scene: { ...poll, receivedIds: [toHost.getKept().votes[0]!.id] }, hostSessionIds: HOST_PAGE });
        toHost.follow({ scene: { ...poll, receivedIds: ['of-the-other-tab'] }, hostSessionIds: HOST_PAGE });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(toHost.getKept().votes).toEqual([]);
        expect(sent).toHaveLength(1);
        toHost.vote(2, 1);
        expect(sent).toHaveLength(2);
    });

    it('is no late one at the result when the host had it and another tab of this guest replaced it', () => {
        const first = openPhone(poll);
        first.toHost.vote(2, 1);
        const [vote] = first.toHost.getKept().votes;
        first.toHost.follow({ scene: { ...poll, receivedIds: [vote!.id] }, hostSessionIds: HOST_PAGE });
        const result = { ...poll, kind: 'result', totals: [1, 0], rightChoice: null } as const;
        const counted = openPhone({ ...result, receivedIds: [vote!.id] });
        expect(counted.toHost.getKept().votes).toEqual([vote]);
        first.toHost.follow({ scene: { ...result, receivedIds: ['of-the-other-tab'] }, hostSessionIds: HOST_PAGE });
        expect(first.toHost.getKept().votes).toEqual([]);
    });

    it('stays known after a change, until the next vote', () => {
        const { toHost } = openPhone(poll);
        toHost.vote(2, 1);
        toHost.vote(2, 0);
        expect(toHost.getKept().votes).toMatchObject([{ choice: 1 }, { choice: 0 }]);
        expect(openPhone(poll).toHost.getKept()).toEqual(toHost.getKept());
        toHost.vote(5, 0);
        expect(toHost.getKept().votes).toMatchObject([{ pollId: 5, choice: 0 }]);
    });

    it('is tried again after the platform refused it', async () => {
        const { toHost, sent, sendWs } = openPhone(poll);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        sendWs.mockRejectedValueOnce(new Error('No connection.'));
        toHost.vote(2, 1);
        expect(sent).toEqual([]);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(sent).toEqual([{ message: toHost.getKept().votes[0], to: HOST_PAGE }]);
    });
});

describe('a question that is no longer with the host', () => {
    it.each([
        ['the host is done with it', (id: string): Scene => ({ ...questions, doneIds: [id] })],
        ['another tab of this guest asked a later one', (): Scene => ({ ...questions, waitingIds: ['later'] })]
    ])('is forgotten when %s, and the next one can go', async (_, toScene) => {
        const { toHost, sent } = openPhone(questions);
        toHost.ask('Why?');
        const { id } = toHost.getKept().question!;
        toHost.follow({ scene: { ...questions, waitingIds: [id] }, hostSessionIds: HOST_PAGE });
        toHost.follow({ scene: toScene(id), hostSessionIds: HOST_PAGE });
        expect(toHost.getKept().question).toBeUndefined();
        toHost.follow({ scene: { ...questions, doneIds: ['later'] }, hostSessionIds: HOST_PAGE });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(sent).toHaveLength(1);
    });
});

describe('a question that another tab of this guest replaced', () => {
    const toWaiting = (id: string): Scene => ({ ...questions, waitingIds: [id] });

    it('is forgotten also after another scene', () => {
        const { toHost } = openPhone(questions);
        toHost.ask('Why?');
        toHost.follow({ scene: toWaiting(toHost.getKept().question!.id), hostSessionIds: HOST_PAGE });
        toHost.follow({ scene: { kind: 'line', line: 'Break' }, hostSessionIds: HOST_PAGE });
        expect(toHost.getKept().question).toMatchObject({ text: 'Why?' });
        toHost.follow({ scene: toWaiting('later'), hostSessionIds: HOST_PAGE });
        expect(toHost.getKept().question).toBeUndefined();
    });

    it('is forgotten also after a reload', () => {
        const first = openPhone(questions);
        first.toHost.ask('Why?');
        first.toHost.follow({ scene: toWaiting(first.toHost.getKept().question!.id), hostSessionIds: HOST_PAGE });
        const again = openPhone(toWaiting('later'));
        expect(again.toHost.getKept().question).toBeUndefined();
        expect(again.sent).toEqual([]);
    });
});

describe('a phone that reloads', () => {
    it('still has what it said, and goes on sending the same message', () => {
        const first = openPhone(questions);
        first.toHost.ask('Why?');
        first.toHost.stop();
        const again = openPhone(questions);
        expect(again.toHost.getKept()).toEqual(first.toHost.getKept());
        expect(again.sent).toEqual(first.sent);
    });

    it('goes on above the order it used, also when its clock was set back', () => {
        const first = openPhone(poll);
        first.toHost.vote(2, 1);
        vi.setSystemTime(Date.now() - 3_600_000);
        const again = openPhone(poll);
        again.toHost.vote(2, 0);
        expect(again.toHost.getKept().votes.at(-1)!.order).toBeGreaterThan(first.toHost.getKept().votes.at(-1)!.order);
    });

    it('starts from nothing when what it kept cannot be read', () => {
        sessionStorage.setItem('rallar-stage.to-host.show-room', '{broken');
        expect(openPhone(poll).toHost.getKept()).toEqual({ votes: [], question: undefined, confirmedIds: [] });
    });
});

it('votes also in a browser that keeps nothing', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('The storage is full.');
    });
    const { toHost, sent } = openPhone(poll);
    toHost.vote(2, 1);
    expect(sent).toHaveLength(1);
});

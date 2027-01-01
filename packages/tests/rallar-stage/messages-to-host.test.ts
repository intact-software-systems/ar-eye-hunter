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
        const vote = toHost.getKept().vote!;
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

    it('is tried again after the platform refused it', async () => {
        const { toHost, sent, sendWs } = openPhone(poll);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        sendWs.mockRejectedValueOnce(new Error('No connection.'));
        toHost.vote(2, 1);
        expect(sent).toEqual([]);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(sent).toEqual([{ message: toHost.getKept().vote, to: HOST_PAGE }]);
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
        const clock = vi.spyOn(performance, 'now').mockReturnValue(3_600_000);
        const first = openPhone(poll);
        first.toHost.vote(2, 1);
        clock.mockReturnValue(0);
        const again = openPhone(poll);
        again.toHost.vote(2, 0);
        expect(again.toHost.getKept().vote!.order).toBeGreaterThan(first.toHost.getKept().vote!.order);
    });

    it('starts from nothing when what it kept cannot be read', () => {
        sessionStorage.setItem('rallar-stage.to-host.show-room', '{broken');
        expect(openPhone(poll).toHost.getKept()).toEqual({ vote: undefined, question: undefined });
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

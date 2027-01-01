import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import type { RallarFacade, RallarMessage } from '@shared-web/browser/rallar.ts';

import { CheerFeed, type CheerKind } from '../../../apps/rallar-stage/src/cheers/cheer-feed.ts';
import { STAGE_SCOPE } from '../../../apps/rallar-stage/src/show/show-topic.ts';

const roomRef = { ...STAGE_SCOPE, groupId: 'show-room' };
type Receive = (kind: CheerKind, message: RallarMessage<CheerKind>) => void;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

function openFeed(sendRtc: () => Promise<object>) {
    let receive: Receive = () => {};
    const channel = {
        onRtc: (listener: Receive) => {
            receive = listener;
            return () => {};
        },
        sendRtc
    };
    const feed = new CheerFeed({ messages: { room: () => channel } } as object as RallarFacade, roomRef);
    onTestFinished(() => feed.stop());
    feed.start();
    const arrive = (kind: string, groupId = 'show-room') => {
        const raw = { targets: { mode: 'multicast', groupRef: { ...STAGE_SCOPE, groupId } } };
        receive(kind as CheerKind, { raw } as object as RallarMessage<CheerKind>);
    };
    return { feed, arrive };
}

const endsAs = (state: string) => async () => ({ wait: async () => ({ lifecycle: { state } }) });

it('shows a cheer for two seconds and never more than twelve at once', () => {
    const { feed, arrive } = openFeed(endsAs('transport-accepted'));
    Array.from({ length: 100 }).forEach(() => arrive('clap'));
    expect(feed.getShown()).toHaveLength(12);
    vi.advanceTimersByTime(2_000);
    expect(feed.getShown()).toEqual([]);
});

it('shows neither an unknown cheer nor one for another room', () => {
    const { feed, arrive } = openFeed(endsAs('transport-accepted'));
    arrive('boo');
    arrive('clap', 'other-room');
    expect(feed.getShown()).toEqual([]);
});

it('shows the sender only a cheer that has left', async () => {
    const left = openFeed(endsAs('transport-accepted')).feed;
    await left.send('heart');
    expect(left.getShown()).toMatchObject([{ kind: 'heart' }]);

    const replaced = openFeed(endsAs('superseded')).feed;
    await replaced.send('heart');
    expect(replaced.getShown()).toEqual([]);
});

it('loses a cheer that cannot go, and sends it once', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tries: string[] = [];
    const { feed } = openFeed(async () => {
        tries.push('try');
        throw new Error('No device is connected.');
    });
    await feed.send('star');
    vi.advanceTimersByTime(60_000);
    expect(feed.getShown()).toEqual([]);
    expect(tries).toEqual(['try']);
});

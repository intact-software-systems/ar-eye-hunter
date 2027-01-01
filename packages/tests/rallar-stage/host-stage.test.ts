// @vitest-environment happy-dom
import '../setup-browser-indexeddb.ts';

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';

import { HostStage } from '../../../apps/rallar-stage/src/host/host-stage.ts';
import { readSavedShow, writeSavedShow } from '../../../apps/rallar-stage/src/host/saved-show.ts';
import { FakeStageRallar, HOST, toSavedShow } from './stage-fakes.ts';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] }));
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

async function openStage(storedRoomId: string) {
    await writeSavedShow(HOST, toSavedShow(storedRoomId));
    const rallar = new FakeStageRallar();
    const stage = new HostStage({ rallar: rallar.facade, hostPrincipalId: HOST, saved: toSavedShow('show-room') });
    onTestFinished(() => stage.stop());
    return { rallar, stage };
}

const roomIsGone = async (): Promise<void> => {
    throw new ApiHttpError('POST', '/room', 404, '');
};

describe('the saved copy when a show is over', () => {
    it('is removed with the show it belongs to', async () => {
        const { rallar, stage } = await openStage('show-room');
        rallar.connect = roomIsGone;
        stage.start();
        await vi.waitFor(() => expect(stage.getState().isOver).toBe(true));
        await vi.waitFor(async () => expect(await readSavedShow(HOST)).toBeUndefined());
    });

    it('stays when it is the copy of a newer show from another tab', async () => {
        const { stage } = await openStage('newer-room');
        stage.start();
        await vi.waitFor(() => expect(stage.getState().connection.kind).toBe('here'));
        expect(stage.getState().isOver).toBe(true);
        expect((await readSavedShow(HOST))?.roomId).toBe('newer-room');
    });

    it('does not keep the show open when the browser cannot remove it', async () => {
        const warnings: string[] = [];
        vi.spyOn(console, 'warn').mockImplementation((...words) => void warnings.push(words.join(' ')));
        const { rallar, stage } = await openStage('show-room');
        vi.spyOn(browserCredentialStore, 'removeIfEqual').mockRejectedValue(new Error('The store is closed.'));
        rallar.connect = roomIsGone;
        stage.start();
        await vi.waitFor(() => expect(warnings).toEqual(['The copy of the closed show stays: The store is closed.']));
        expect(stage.getState().isOver).toBe(true);
    });
});

it('sends a line within 15 seconds after the browser could not save it', async () => {
    const { rallar, stage } = await openStage('show-room');
    stage.start();
    await vi.waitFor(() => expect(rallar.sent).toHaveLength(1));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(browserCredentialStore, 'write').mockRejectedValueOnce(new Error('The store is busy.'));

    stage.putOnScreen('Welcome!');
    await vi.waitFor(() => expect(stage.getState().isBehind).toBe(true));
    await vi.advanceTimersByTimeAsync(15_000);

    await vi.waitFor(() => expect(rallar.sent.at(-1)?.line).toBe('Welcome!'));
    expect(stage.getState().isBehind).toBe(false);
});

describe('a stopped stage', () => {
    it('sends nothing more when a change of the room was waiting', async () => {
        const { rallar, stage } = await openStage('show-room');
        stage.start();
        await vi.waitFor(() => expect(rallar.sent).toHaveLength(1));

        rallar.changeRoom(['guest']);
        stage.stop();

        await vi.advanceTimersByTimeAsync(60_000);
        expect(rallar.sent).toHaveLength(1);
        expect(rallar.grantedTo).toEqual([]);
    });

    it('does nothing more when a send was under way', async () => {
        const { rallar, stage } = await openStage('show-room');
        const delivery = Promise.withResolvers<void>();
        rallar.deliver = () => delivery.promise;
        rallar.guests = ['guest'];
        stage.start();
        await vi.waitFor(() => expect(rallar.sent).toHaveLength(1));

        stage.stop();
        delivery.resolve();

        await vi.advanceTimersByTimeAsync(60_000);
        expect(rallar.sent).toHaveLength(1);
        expect(rallar.grantedTo).toEqual([]);
    });
});

// @vitest-environment happy-dom
import '../setup-browser-indexeddb.ts';

import { afterEach, expect, it, vi } from 'vitest';

import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';

import { createShow } from '../../../apps/rallar-stage/src/host/create-show.ts';
import { readSavedShow } from '../../../apps/rallar-stage/src/host/saved-show.ts';
import { FakeStageRallar, HOST } from './stage-fakes.ts';

afterEach(() => void vi.restoreAllMocks());

const failed = new Error('The server did not answer.');
const fail = async (): Promise<never> => {
    throw failed;
};

it('answers the new show and has saved it', async () => {
    const rallar = new FakeStageRallar();
    const saved = await createShow(rallar.facade.rooms, HOST, 'Friday quiz');
    expect(saved).toMatchObject({ roomId: 'new-room', show: { showName: 'Friday quiz', revision: 1 } });
    expect(await readSavedShow(HOST)).toEqual(saved);
    expect(rallar.archived).toEqual([]);
});

it('closes the room again when it gets no invitation', async () => {
    const rallar = new FakeStageRallar();
    rallar.updateRoom = fail;
    await expect(createShow(rallar.facade.rooms, HOST, 'Friday quiz')).rejects.toBe(failed);
    expect(rallar.archived).toEqual(['new-room']);
});

it('closes the room again when the browser cannot save the show', async () => {
    const rallar = new FakeStageRallar();
    vi.spyOn(browserCredentialStore, 'write').mockImplementation(fail);
    await expect(createShow(rallar.facade.rooms, HOST, 'Friday quiz')).rejects.toBe(failed);
    expect(rallar.archived).toEqual(['new-room']);
});

it('tells the first failure when the room cannot be closed either', async () => {
    const rallar = new FakeStageRallar();
    rallar.updateRoom = fail;
    vi.spyOn(rallar.facade.rooms, 'archive').mockRejectedValue(new Error('Still no answer.'));
    await expect(createShow(rallar.facade.rooms, HOST, 'Friday quiz')).rejects.toBe(failed);
});

// @vitest-environment happy-dom
import '../setup-browser-indexeddb.ts';

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';

import type { Vote } from '../../../apps/rallar-stage/src/audience/guest-message.ts';
import { openQuestions, receiveQuestion, removeQuestion } from '../../../apps/rallar-stage/src/host/guest-questions.ts';
import { inviteGuest, takeStageBack } from '../../../apps/rallar-stage/src/host/guest-turn.ts';
import { HostStage } from '../../../apps/rallar-stage/src/host/host-stage.ts';
import { toScene } from '../../../apps/rallar-stage/src/host/hosted-show.ts';
import { openPoll, showResult } from '../../../apps/rallar-stage/src/host/poll/poll.ts';
import { readSavedShow, writeSavedShow } from '../../../apps/rallar-stage/src/host/saved-show.ts';
import { FakeStageRallar, HOST, toSavedShow } from './stage-fakes.ts';

const WELCOME = { kind: 'line', line: 'Welcome!' } as const;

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

it('does not bring back a question that another tab of the host removed while none were taken', async () => {
    const question = { kind: 'question', id: crypto.randomUUID(), order: 1, text: 'Why?' } as const;
    const maja = { principalId: 'maja', name: 'Maja' };
    const asked = receiveQuestion(openQuestions(toSavedShow('show-room')), maja, question);
    const saved = { ...toSavedShow('show-room'), ...toScene(asked, WELCOME) };
    await writeSavedShow(HOST, { ...saved, ...removeQuestion(saved, question.id) });
    const stage = new HostStage({ rallar: new FakeStageRallar().facade, hostPrincipalId: HOST, saved });
    onTestFinished(() => stage.stop());
    stage.start();
    await vi.waitFor(() => expect(stage.getState().connection.kind).toBe('here'));
    stage.update((hosted) => toScene(hosted, { kind: 'line', line: 'Next' }));
    await vi.waitFor(async () => expect((await readSavedShow(HOST))?.show.scene).toMatchObject({ line: 'Next' }));
    expect((await readSavedShow(HOST))?.questions).toMatchObject([{ isWaiting: false }]);
});

describe('a tab that takes the show over', () => {
    const ID = '00000000-0000-4000-8000-000000000001';

    async function openTakeOver() {
        const { rallar: olderRallar, stage: older } = await openStage('show-room');
        older.start();
        await vi.waitFor(() => expect(older.getState().connection.kind).toBe('here'));
        older.update((hosted) => openPoll(hosted, { question: 'Yes?', choices: ['Yes', 'No'], rightChoice: null }));
        await vi.waitFor(async () => expect((await readSavedShow(HOST))?.show.scene.kind).toBe('poll'));

        const rallar = new FakeStageRallar();
        const entry = Promise.withResolvers<void>();
        const reached = Promise.withResolvers<void>();
        rallar.connect = () => {
            reached.resolve();
            return entry.promise;
        };
        for (const one of [rallar, olderRallar]) {
            one.guests = ['guest-1'];
        }
        const stage = new HostStage({ rallar: rallar.facade, hostPrincipalId: HOST, saved: (await readSavedShow(HOST))! });
        onTestFinished(() => stage.stop());
        stage.start();
        await reached.promise;
        const vote: Vote = { kind: 'vote', id: ID, order: 1, pollId: older.getState().hosted.show.revision, choice: 0 };
        return { olderRallar, rallar, stage, entry, vote };
    }

    it('keeps the votes that the older tab confirmed until this one was connected', async () => {
        const { olderRallar, stage, entry, vote } = await openTakeOver();
        olderRallar.tellHost('guest-1', vote);
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(olderRallar.sent.at(-1)?.scene).toMatchObject({ receivedIds: [ID] }));
        entry.resolve();
        await vi.waitFor(() => expect(stage.getState().connection.kind).toBe('here'));
        expect(stage.getState().hosted.votes).toMatchObject([{ vote: { id: ID } }]);
    });

    it('takes no vote before it is connected, and takes it when the phone sends again', async () => {
        const { rallar, stage, entry, vote } = await openTakeOver();
        rallar.tellHost('guest-1', vote);
        expect(stage.getState().hosted.votes).toEqual([]);
        entry.resolve();
        await vi.waitFor(() => expect(stage.getState().connection.kind).toBe('here'));
        rallar.tellHost('guest-1', vote);
        expect(stage.getState().hosted.votes).toHaveLength(1);
    });
});

it('does not say that nobody is in the room before it has read the room', async () => {
    const { rallar, stage } = await openStage('show-room');
    rallar.guests = ['guest'];
    const entry = Promise.withResolvers<void>();
    rallar.connect = () => entry.promise;
    stage.start();
    expect(stage.getState().present).toBeUndefined();
    entry.resolve();
    await vi.waitFor(() => expect(stage.getState().present).toEqual([{ principalId: 'guest', name: 'Guest', canSend: false }]));
});

it('sends a line within 15 seconds after the browser could not save it', async () => {
    const { rallar, stage } = await openStage('show-room');
    stage.start();
    await vi.waitFor(() => expect(rallar.sent).toHaveLength(1));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(browserCredentialStore, 'write').mockRejectedValueOnce(new Error('The store is busy.'));

    stage.update((hosted) => toScene(hosted, WELCOME));
    await vi.waitFor(() => expect(stage.getState().isBehind).toBe(true));
    await vi.advanceTimersByTimeAsync(15_000);

    await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toEqual(WELCOME));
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

describe('a vote that reaches the host', () => {
    const GUESTS = Array.from({ length: 16 }, (_, number) => `guest-${number}`);
    const toVote = (number: number, pollId: number): Vote => ({
        kind: 'vote',
        id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
        order: 1,
        pollId,
        choice: number % 2
    });

    async function openVote() {
        const { rallar, stage } = await openStage('show-room');
        rallar.guests = GUESTS;
        stage.start();
        await vi.waitFor(() => expect(rallar.sent).not.toHaveLength(0));
        stage.update((hosted) => openPoll(hosted, { question: 'Yes?', choices: ['Yes', 'No'], rightChoice: 0 }));
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toMatchObject({ kind: 'poll', receivedIds: [] }));
        return { rallar, stage, pollId: stage.getState().hosted.show.revision };
    }

    it('is saved before the show tells that the host has it', async () => {
        const { rallar, pollId } = await openVote();
        const vote = toVote(1, pollId);
        const savedAtSend: (number | undefined)[] = [];
        rallar.deliver = async () => void savedAtSend.push((await readSavedShow(HOST))?.votes.length);
        rallar.tellHost('guest-1', vote);
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toMatchObject({ receivedIds: [vote.id] }));
        expect(savedAtSend[0]).toBe(1);
    });

    it('waits for its own copy when it comes while another one is being saved', async () => {
        const { rallar, pollId } = await openVote();
        const saving = Promise.withResolvers<void>();
        vi.spyOn(browserCredentialStore, 'write').mockReturnValueOnce(saving.promise);
        const sentBefore = rallar.sent.length;
        rallar.tellHost('guest-1', toVote(1, pollId));
        await vi.advanceTimersByTimeAsync(300);
        rallar.tellHost('guest-2', toVote(2, pollId));
        saving.resolve();
        await vi.waitFor(() => expect(rallar.sent.length).toBeGreaterThan(sentBefore));
        expect(rallar.sent[sentBefore]?.scene).toMatchObject({ receivedIds: [toVote(1, pollId).id] });
    });

    it('is not confirmed while the browser cannot save it', async () => {
        const { rallar, pollId } = await openVote();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(browserCredentialStore, 'write').mockRejectedValue(new Error('The store is full.'));
        rallar.tellHost('guest-1', toVote(1, pollId));
        await vi.advanceTimersByTimeAsync(40_000);
        expect(rallar.sent.at(-1)?.scene).toMatchObject({ receivedIds: [] });
    });

    it('goes out with all the others of the same second in a few messages', async () => {
        const { rallar, pollId } = await openVote();
        vi.spyOn(browserCredentialStore, 'write').mockResolvedValue();
        const sentBefore = rallar.sent.length;
        for (const [number, guest] of GUESTS.entries()) {
            rallar.tellHost(guest, toVote(number, pollId));
            await vi.advanceTimersByTimeAsync(60);
        }
        await vi.advanceTimersByTimeAsync(500);
        await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toMatchObject({ receivedIds: GUESTS.map((_, number) => toVote(number, pollId).id) }));
        expect(rallar.sent.length - sentBefore).toBeLessThanOrEqual(6);
    });

    it('is confirmed again when the phone repeats it, and counts once', async () => {
        const { rallar, stage, pollId } = await openVote();
        rallar.tellHost('guest-1', toVote(1, pollId));
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toMatchObject({ receivedIds: [toVote(1, pollId).id] }));
        const sentBefore = rallar.sent.length;
        const { revision } = stage.getState().hosted.show;

        rallar.tellHost('guest-1', toVote(1, pollId));
        await vi.advanceTimersByTimeAsync(300);
        await vi.waitFor(() => expect(rallar.sent.length).toBeGreaterThan(sentBefore));
        expect(stage.getState().hosted.show.revision).toBe(revision);
        expect(stage.getState().hosted.votes).toHaveLength(1);
    });

    it('counts neither from outside the room, nor for another room, nor after the end', async () => {
        const { rallar, stage, pollId } = await openVote();
        rallar.tellHost('stranger', toVote(1, pollId));
        rallar.tellHost('guest-1', toVote(1, pollId), 'other-room');
        expect(stage.getState().hosted.votes).toEqual([]);

        stage.end();
        const ended = stage.getState().hosted;
        rallar.tellHost('guest-1', toVote(1, pollId));
        expect(stage.getState().hosted).toBe(ended);
    });

    it('is in the result of a page that was opened again', async () => {
        const { rallar, stage, pollId } = await openVote();
        rallar.tellHost('guest-1', toVote(1, pollId));
        await vi.waitFor(async () => expect((await readSavedShow(HOST))?.votes).toHaveLength(1));
        stage.stop();

        const again = new HostStage({
            rallar: new FakeStageRallar().facade,
            hostPrincipalId: HOST,
            saved: (await readSavedShow(HOST))!
        });
        again.update(showResult);
        expect(again.getState().hosted.show.scene).toMatchObject({ kind: 'result', totals: [0, 1], rightChoice: 0 });
    });
});

describe('the rights of a guest on stage', () => {
    const MAJA = { principalId: 'maja', name: 'Maja' };
    const LINE = { order: 1, text: 'Hello!' };
    const BOTH = { publish: true, subscribe: true };
    const FOLLOW_ONLY = { publish: false, subscribe: true };

    const toTurnId = (stage: HostStage) => {
        const { scene } = stage.getState().hosted.show;
        return scene.kind === 'guest' ? scene.turnId : 0;
    };

    async function openTurn() {
        const { rallar, stage } = await openStage('show-room');
        rallar.guests = ['maja', 'jonas'];
        stage.start();
        await vi.waitFor(() => expect(rallar.readRights('jonas')).toEqual(FOLLOW_ONLY));
        stage.update((hosted) => inviteGuest(hosted, MAJA));
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(BOTH));
        return { rallar, stage };
    }

    it('go to that guest alone and end with the turn, and the guest keeps following', async () => {
        const { rallar, stage } = await openTurn();
        expect(rallar.readRights('jonas')).toEqual(FOLLOW_ONLY);
        stage.update(takeStageBack);
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(FOLLOW_ONLY));
        expect(rallar.readRights(HOST)).toEqual(BOTH);
    });

    it('are taken back again after the server could not be reached', async () => {
        const { rallar, stage } = await openTurn();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        rallar.changeRight = async () => {
            throw new TypeError('Failed to fetch');
        };
        stage.update(takeStageBack);
        await vi.advanceTimersByTimeAsync(5_000);
        await vi.waitFor(() => expect(stage.getState().isBehind).toBe(true));
        expect(rallar.readRights('maja')).toEqual(BOTH);
        rallar.changeRight = async () => {};
        await vi.advanceTimersByTimeAsync(15_000);
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(FOLLOW_ONLY));
        await vi.waitFor(() => expect(stage.getState().isBehind).toBe(false));
    });

    it('hold up no line and no end of the turn while the server does not answer, and are right once it does', async () => {
        const { rallar, stage } = await openTurn();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { scene } = stage.getState().hosted.show;
        rallar.changeRight = () => new Promise(() => {});
        rallar.changeRoom(['maja', 'jonas', 'newcomer']);
        await vi.advanceTimersByTimeAsync(1_000);
        rallar.tellEveryone('maja', { turnId: toTurnId(stage), line: LINE });
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toEqual({ ...scene, line: LINE }));
        stage.update(takeStageBack);
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toEqual({ kind: 'line', line: '' }));
        expect(rallar.readRights('maja')).toEqual(BOTH);

        // The requests that are under way are lost for good; the server answers the next ones.
        rallar.changeRight = async () => {};
        await vi.advanceTimersByTimeAsync(6_000);
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(FOLLOW_ONLY));
        expect(rallar.readRights('newcomer')).toEqual(FOLLOW_ONLY);
    });

    it('end with the turn while the server does not answer for a new invitation', async () => {
        const { rallar, stage } = await openTurn();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const renewals: string[] = [];
        rallar.updateRoom = () => {
            renewals.push('asked');
            return new Promise(() => {});
        };
        await vi.advanceTimersByTimeAsync(10 * 60_000);
        await vi.waitFor(() => expect(renewals).not.toEqual([]));
        stage.update(takeStageBack);
        await vi.advanceTimersByTimeAsync(6_000);
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(FOLLOW_ONLY));
        expect(stage.getState().isBehind).toBe(true);

        rallar.updateRoom = async () => {};
        await vi.advanceTimersByTimeAsync(20_000);
        await vi.waitFor(() => expect(stage.getState().isBehind).toBe(false));
    });

    it('come back to a guest who is invited again while they are being taken back, and end with that turn', async () => {
        const { rallar, stage } = await openTurn();
        const answer = Promise.withResolvers<void>();
        const asked = Promise.withResolvers<void>();
        rallar.changeRight = () => {
            asked.resolve();
            return answer.promise;
        };
        stage.update(takeStageBack);
        await vi.advanceTimersByTimeAsync(1_000);
        await asked.promise;
        stage.update((hosted) => inviteGuest(hosted, MAJA));
        const taken: boolean[] = [];
        rallar.changeRight = async () => void taken.push(!rallar.readRights('maja').publish);
        answer.resolve();
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(BOTH));
        expect(taken).toEqual([true]);

        stage.update(takeStageBack);
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(FOLLOW_ONLY));
    });

    it('are told to the host, who sees when that guest can send', async () => {
        const { rallar, stage } = await openStage('show-room');
        rallar.guests = ['maja'];
        stage.start();
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(FOLLOW_ONLY));
        const answer = Promise.withResolvers<void>();
        rallar.changeRight = () => answer.promise;
        stage.update((hosted) => inviteGuest(hosted, MAJA));
        await vi.advanceTimersByTimeAsync(1_000);
        expect(stage.getState().present).toMatchObject([{ principalId: 'maja', canSend: false }]);
        answer.resolve();
        await vi.waitFor(() => expect(stage.getState().present).toMatchObject([{ principalId: 'maja', canSend: true }]));
    });

    it('are corrected by a page that finds them wrong after a reload', async () => {
        const { rallar, stage } = await openStage('show-room');
        rallar.guests = ['maja'];
        rallar.rights.set('maja', BOTH);
        stage.start();
        await vi.waitFor(() => expect(rallar.readRights('maja')).toEqual(FOLLOW_ONLY));
    });

    it('let only that guest change the line, which the host saves and sends to everyone', async () => {
        const { rallar, stage } = await openTurn();
        const { scene } = stage.getState().hosted.show;
        const turnId = toTurnId(stage);
        rallar.tellEveryone('jonas', { turnId, line: LINE });
        expect(stage.getState().hosted.show.scene).toEqual(scene);
        rallar.tellEveryone('maja', { turnId, line: LINE });
        await vi.advanceTimersByTimeAsync(1_000);
        await vi.waitFor(() => expect(rallar.sent.at(-1)?.scene).toEqual({ ...scene, line: LINE }));
        expect((await readSavedShow(HOST))?.show.scene).toEqual({ ...scene, line: LINE });

        stage.update(takeStageBack);
        rallar.tellEveryone('maja', { turnId, line: { order: 2, text: 'One more!' } });
        expect(stage.getState().hosted.show.scene).toEqual({ kind: 'line', line: '' });
    });
});

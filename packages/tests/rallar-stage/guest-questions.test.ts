import { describe, expect, it } from 'vitest';

import type { Question } from '../../../apps/rallar-stage/src/audience/guest-message.ts';
import {
    openQuestions,
    receiveQuestion,
    removeQuestion,
    showQuestion
} from '../../../apps/rallar-stage/src/host/guest-questions.ts';
import { startHostedShow, toScene } from '../../../apps/rallar-stage/src/host/hosted-show.ts';
import { startShow } from '../../../apps/rallar-stage/src/show/show-state.ts';

const MAJA = { principalId: 'maja', name: 'Maja' };
const JONAS = { principalId: 'jonas', name: 'Jonas' };
const closed = startHostedShow(startShow('Friday quiz', 'a'.repeat(64)));
const open = openQuestions(closed);
const toQuestion = (id: string, order = 1): Question => ({ kind: 'question', id, order, text: `${id}?` });
const asked = receiveQuestion(open, MAJA, toQuestion('why'));

describe('questions from guests', () => {
    it('tell everyone that the host has one, and neither its text nor its guest', () => {
        expect(asked.show.scene).toEqual({ kind: 'questions', shown: null, waitingIds: ['why'], doneIds: [] });
        expect(asked.questions).toMatchObject([{ ...MAJA, question: { text: 'why?' }, isWaiting: true }]);
    });

    it('are taken only while the host takes them', () => {
        expect(receiveQuestion(closed, MAJA, toQuestion('why'))).toBe(closed);
    });

    it('wait one for each guest at a time', () => {
        expect(receiveQuestion(asked, MAJA, toQuestion('how', 2))).toBe(asked);
        expect(receiveQuestion(asked, JONAS, toQuestion('how')).show.scene).toMatchObject({ waitingIds: ['why', 'how'] });
    });

    it('do not come back when a copy or an older one comes late', () => {
        const removed = removeQuestion(receiveQuestion(open, MAJA, toQuestion('why', 5)), 'why');
        expect(receiveQuestion(removed, MAJA, toQuestion('why', 5))).toBe(removed);
        expect(receiveQuestion(removed, MAJA, toQuestion('how', 4))).toBe(removed);
        expect(receiveQuestion(removed, MAJA, toQuestion('how', 6)).show.scene).toMatchObject({
            waitingIds: ['how'],
            doneIds: []
        });
    });

    it('do not take the id of another guest', () => {
        expect(receiveQuestion(asked, JONAS, toQuestion('why', 9))).toBe(asked);
    });

    it('go on the big screen with the name, and the ones that wait stay', () => {
        const shown = showQuestion(receiveQuestion(asked, JONAS, toQuestion('how')), 'why');
        const scene = {
            kind: 'questions',
            shown: { text: 'why?', askedBy: 'Maja' },
            waitingIds: ['how'],
            doneIds: ['why']
        };
        expect(shown.show.scene).toEqual(scene);
        expect(showQuestion(shown, 'why')).toBe(shown);
        expect(removeQuestion(shown, 'how').show.scene).toEqual({ ...scene, waitingIds: [], doneIds: ['why', 'how'] });
    });

    it('stay with the host through another scene', () => {
        const line = toScene(asked, { kind: 'line', line: 'Break' });
        expect(openQuestions(line).show.scene).toMatchObject({ waitingIds: ['why'] });
        const removed = removeQuestion(line, 'why');
        // A copy of the show from before the removal must not pass for the newest one.
        expect(removed.show).toEqual({ ...line.show, revision: line.show.revision + 1 });
        expect(openQuestions(removed).show.scene).toMatchObject({ waitingIds: [], doneIds: ['why'] });
    });
});

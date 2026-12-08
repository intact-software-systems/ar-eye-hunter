import {
    describe,
    expect,
    it
} from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { decodeDrawingEvent } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import { applyDrawingEvent, createEmptyDrawing } from '../../../../apps/dropworks/src/drawing/drawing-model.ts';
import type { DrawingSeat, DrawingState } from '../../../../apps/dropworks/src/drawing/drawing-model.ts';
import {
    decodeWorkshopAttemptCommand,
    WorkshopRound
} from '../../../../apps/dropworks/src/multiplayer/workshop-round.ts';

const drawing: DrawingState = {
    attempt: 1,
    board: 'drawbridge',
    result: '',
    motion: null,
    sequence: 7,
    frozen: false,
    frozenSequence: 0,
    strokes: [{ strokeId: 'a', owner: 'alice', style: 'paint', packed: [10, 20] }],
    reservations: []
};

function toVote(sender: string, ready: boolean, sequence = 7): WorkshopRound.Vote {
    return { sender, ready, sequence, drawing };
}

function toAttemptCommand(command: ApiJsonObject): WorkshopRound.AttemptCommand {
    return decodeWorkshopAttemptCommand(command).fold(
        (rejection) => {
            throw new Error('Expected a valid attempt command, got ' + rejection);
        },
        (decoded) => decoded
    );
}

describe('Dropworks workshop round votes', () => {
    it('keep drawing can precede the last vote and a departed guest retains their ink', () => {
        const round = new WorkshopRound('drawbridge', 'host');
        round.replacePlayersAndPruneVotes(['host', 'guest']);
        round.vote(toVote('host', true));
        round.vote(toVote('host', false));
        round.vote(toVote('guest', true));
        expect(round.canFreeze(drawing)).toBe(false);
        round.vote(toVote('host', true));
        round.replacePlayersAndPruneVotes(['host']);
        expect(round.canFreeze(drawing)).toBe(true);
        expect(round.state.ready).toEqual(['host']);
        round.freeze({ ...drawing, frozen: true, sequence: 9, frozenSequence: 8 });
        round.vote(toVote('host', false));
        expect(round.state.mode).toBe('running');
        expect(round.state.frozenSequence).toBe(8);
    });

    it('ready waits for committed ink, attempt membership and pending reservations', () => {
        const round = new WorkshopRound('drawbridge', 'host');
        const held = { strokeId: 'b', principalId: 'host', sessionId: 'host' };
        round.vote(toVote('guest', true));
        round.vote(toVote('host', true, 8));
        round.vote({ ...toVote('host', true), drawing: { ...drawing, reservations: [held] } });
        expect(round.state.ready).toEqual([]);
        round.vote(toVote('host', true));
        expect(round.canFreeze({ ...drawing, reservations: [{ ...held, sessionId: 'guest' }] })).toBe(false);
    });

    it('a player can retract Ready after another player undoes the last stroke', () => {
        const round = new WorkshopRound('train', 'host');
        round.vote(toVote('host', true));
        round.vote({ ...toVote('host', false, 8), drawing: { ...drawing, sequence: 8, strokes: [] } });
        expect(round.state.ready).toEqual([]);
    });
});

describe('Dropworks workshop round attempts', () => {
    it('only the host can select a new board for the current attempt', () => {
        const round = new WorkshopRound('train', 'host');
        const board = 'postcard1-orchard-4';
        const command = { kind: 'board', epoch: 1, board };
        expect(round.computeNextAttempt('guest', toAttemptCommand(command), drawing).left).toBe('not-host');
        expect(round.computeNextAttempt('host', toAttemptCommand({ ...command, epoch: 0 }), drawing).left).toBe('stale-epoch');
        expect(decodeWorkshopAttemptCommand({ ...command, board: 4 }).left).toBe('malformed-command');
        expect(round.computeNextAttempt('host', toAttemptCommand(command), drawing).right).toEqual({ board, epoch: 2, seed: [] });
    });

    it('edit and retry carries the frozen drawing into the next attempt', () => {
        const round = new WorkshopRound('train', 'host');
        const command = { kind: 'edit', epoch: 1 };
        expect(round.computeNextAttempt('host', toAttemptCommand(command), drawing).left).toBe('drawing-not-frozen');
        const frozen = { ...drawing, frozen: true };
        expect(round.computeNextAttempt('host', toAttemptCommand(command), frozen).right).toEqual({ board: 'train', epoch: 2, seed: drawing.strokes });
    });
});

/** Applies one event the drawing must accept. */
function applyAccepted(state: DrawingState, event: ApiJsonObject, seat: DrawingSeat): DrawingState {
    const refuse = (rejection: string): never => {
        throw new Error('Expected the drawing to accept ' + String(event.kind) + ', got ' + rejection);
    };
    return decodeDrawingEvent(event).fold(
        refuse,
        (decoded) => applyDrawingEvent(state, decoded, seat).fold(refuse, (next) => next)
    );
}

describe('Dropworks workshop round restore', () => {
    it('lets a new director restore the board, the frozen run and the committed result from the drawing', () => {
        const host: DrawingSeat = { principalId: 'first', sessionId: 'h' };
        const seed = [{ owner: 'artist', strokeId: 'ramp', style: 'chalk', packed: [30, 40] }];
        const opened = applyAccepted(createEmptyDrawing(), { kind: 'activate', attempt: 3, board: 'pottery', seed }, host);
        const round = new WorkshopRound('drawbridge', 'replacement');
        round.restore(opened);
        expect(round.state).toMatchObject({ board: 'pottery', epoch: 3, mode: 'drawing', ready: [] });
        const frozen = applyAccepted(opened, { kind: 'freeze', attempt: 3, expectedSequence: 1 }, host);
        round.restore(frozen);
        expect(round.state.mode).toBe('running');
        const motion = { props: {}, ink: [[1, 2, 0, true]] };
        const result = { kind: 'result', attempt: 3, frozenSequence: 2, result: 'sheltered', motion };
        const finished = applyAccepted(frozen, result, host);
        round.restore(finished);
        expect(round.state).toMatchObject({ mode: 'finished', result: 'sheltered' });
        expect(finished).toMatchObject({ motion, strokes: seed });
    });
});

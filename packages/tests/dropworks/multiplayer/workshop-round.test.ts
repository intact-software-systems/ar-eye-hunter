import { Either } from '@shared/resilience/Either.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { DrawingState } from '../../../../apps/dropworks/src/drawing/drawing-model.ts';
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

function vote(round: WorkshopRound, sender: string, ready: boolean, sequence: number, state = drawing): void {
    round.vote({ sender, ready, sequence, drawing: state });
}

function resolveNextAttempt(
    round: WorkshopRound,
    sender: string,
    command: unknown,
    state = drawing
): Either<WorkshopRound.Rejection, WorkshopRound.Attempt> {
    return decodeWorkshopAttemptCommand(command).flatMap(
        (rejection) => Either.ofLeft<WorkshopRound.Rejection, WorkshopRound.Attempt>(rejection),
        (decoded) => round.resolveNextAttempt(sender, decoded, state)
    );
}

describe('Dropworks workshop round', () => {
    it('keep drawing can precede the last vote and a departed guest retains their ink', () => {
        const round = new WorkshopRound('drawbridge', 'host');
        round.setPlayers(['host', 'guest']);
        vote(round, 'host', true, 7);
        vote(round, 'host', false, 7);
        vote(round, 'guest', true, 7);
        expect(round.canFreeze(drawing)).toBe(false);
        vote(round, 'host', true, 7);
        round.setPlayers(['host']);
        expect(round.canFreeze(drawing)).toBe(true);
        expect(round.state.ready).toEqual(['host']);
        round.freeze({ ...drawing, frozen: true, sequence: 9, frozenSequence: 8 });
        vote(round, 'host', false, 7);
        expect(round.state.mode).toBe('running');
        expect(round.state.frozenSequence).toBe(8);
    });

    it('ready waits for committed ink, attempt membership and pending reservations', () => {
        const round = new WorkshopRound('drawbridge', 'host');
        const held = { strokeId: 'b', principalId: 'host', sessionId: 'host' };
        vote(round, 'guest', true, 7);
        vote(round, 'host', true, 8);
        vote(round, 'host', true, 7, { ...drawing, reservations: [held] });
        expect(round.state.ready).toEqual([]);
        vote(round, 'host', true, 7);
        expect(round.canFreeze({ ...drawing, reservations: [{ ...held, sessionId: 'guest' }] })).toBe(false);
    });

    it('a player can retract Ready after another player undoes the last stroke', () => {
        const round = new WorkshopRound('train', 'host');
        vote(round, 'host', true, 7);
        vote(round, 'host', false, 8, { ...drawing, sequence: 8, strokes: [] });
        expect(round.state.ready).toEqual([]);
    });

    it('only the host can select a valid new board for the current attempt', () => {
        const round = new WorkshopRound('train', 'host');
        const board = 'postcard1-orchard-4';
        const command = { kind: 'board', epoch: 1, board };
        expect(resolveNextAttempt(round, 'guest', command).left).toBe('not-host');
        expect(resolveNextAttempt(round, 'host', { ...command, board: 'postcard1-beacon-12' }).left).toBe('unknown-board');
        expect(resolveNextAttempt(round, 'host', { ...command, epoch: 0 }).left).toBe('stale-epoch');
        expect(resolveNextAttempt(round, 'host', { ...command, board: 4 }).left).toBe('malformed-command');
        expect(resolveNextAttempt(round, 'host', command).right).toEqual({ board, epoch: 2, seed: [] });
    });

    it('edit and retry carries the frozen drawing into the next attempt', () => {
        const round = new WorkshopRound('train', 'host');
        const command = { kind: 'edit', epoch: 1 };
        expect(resolveNextAttempt(round, 'host', command).left).toBe('drawing-not-frozen');
        const frozen = { ...drawing, frozen: true };
        expect(resolveNextAttempt(round, 'host', command, frozen).right).toEqual({ board: 'train', epoch: 2, seed: drawing.strokes });
    });
});

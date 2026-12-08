import {
    describe,
    expect,
    it
} from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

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
    it('only the host can select a valid new board for the current attempt', () => {
        const round = new WorkshopRound('train', 'host');
        const board = 'postcard1-orchard-4';
        const command = { kind: 'board', epoch: 1, board };
        expect(round.computeNextAttempt('guest', toAttemptCommand(command), drawing).left).toBe('not-host');
        expect(round.computeNextAttempt('host', toAttemptCommand({ ...command, board: 'postcard1-beacon-12' }), drawing).left).toBe('unknown-board');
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

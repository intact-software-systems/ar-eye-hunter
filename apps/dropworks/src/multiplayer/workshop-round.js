import { MAX_STROKE_POINTS } from '../drawing/ink.js';
import { resolveChallenge } from '../challenges.js';

// Compact hundredths of a board unit keep a full sixteen-stroke snapshot below
// the room transport limit. Every device renders the same accepted coordinates.
export function packStroke(points, style) {
    const packed = [];
    const count = Math.min(MAX_STROKE_POINTS, points.length);
    for (let i = 0; i < count; i++) {
        const at = points[Math.round(i * (points.length - 1) / Math.max(1, count - 1))];
        packed.push(Math.round(at.x * 100), Math.round(at.y * 100));
    }
    return { style, packed };
}

export function unpackStroke(stroke) {
    const points = [];
    for (let i = 0; i < stroke.packed.length; i += 2) {
        points.push({ x: stroke.packed[i] / 100, y: stroke.packed[i + 1] / 100 });
    }
    return { points, style: stroke.style };
}

export class WorkshopRound {
    constructor(board, host) {
        this.host = host;
        this.state = { board, epoch: 1, revision: 0, mode: 'drawing', ready: [], players: [host],
            seen: {}, frozenSequence: 0, result: '' };
    }

    restore(drawing) {
        Object.assign(this.state, { board: drawing.board, epoch: drawing.attempt, ready: [], seen: {},
            players: [this.host], frozenSequence: drawing.frozenSequence, result: drawing.result,
            mode: drawing.result ? 'finished' : drawing.frozen ? 'running' : 'drawing' });
    }

    roster(players) {
        this.state.players = players;
        this.state.ready = this.state.ready.filter(id => players.includes(id));
    }

    vote(sender, ready, sequence, drawing) {
        const state = this.state;
        if (state.mode !== 'drawing' || drawing.attempt !== state.epoch || !state.players.includes(sender) ||
            drawing.frozen || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > drawing.sequence ||
            (ready && (!drawing.strokes.length || drawing.reservations.some(r => r.sessionId === sender)))) return;
        state.ready = state.ready.filter(id => id !== sender);
        if (ready) state.ready.push(sender);
    }

    canFreeze(drawing) {
        const state = this.state;
        return state.mode === 'drawing' && drawing.attempt === state.epoch && !drawing.frozen &&
            drawing.strokes.length > 0 && !drawing.reservations.length && state.players.includes(this.host) &&
            state.players.every(id => state.ready.includes(id));
    }

    nextAttempt(sender, command, drawing) {
        if (sender !== this.host || command.epoch !== this.state.epoch) return null;
        if (command.kind === 'board' && resolveChallenge(command.board)) {
            return { epoch: command.epoch + 1, board: command.board, seed: [] };
        }
        if (command.kind === 'edit' && drawing.frozen && !drawing.abandoned) {
            return { epoch: command.epoch + 1, board: this.state.board, seed: drawing.strokes };
        }
        return null;
    }

    freeze(drawing) {
        if (!drawing.frozen || drawing.abandoned || drawing.attempt !== this.state.epoch) return;
        this.state.mode = 'running';
        this.state.frozenSequence = drawing.frozenSequence;
    }
}

export function captureMotion(simulation) {
    function pose(body) {
        const at = body.getPosition();
        return [at.x, at.y, body.getAngle(), body.isActive()];
    }
    return { props: Object.fromEntries(Array.from(simulation.props, ([name, body]) => [name, pose(body)])), ink: simulation.ink.map(pose) };
}

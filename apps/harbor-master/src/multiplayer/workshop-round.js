import { resolveChallenge } from '../challenges.js';

const styles = new Set(['paint', 'pencil', 'chalk']);

// Compact hundredths of a board unit keep a full sixteen-stroke snapshot below
// the room transport limit. Every device renders the same accepted coordinates.
export function packStroke(points, style) {
    const packed = [];
    const count = Math.min(144, points.length);
    for (let i = 0; i < count; i++) {
        const at = points[Math.round(i * (points.length - 1) / Math.max(1, count - 1))];
        packed.push(Math.round(at.x * 100), Math.round(at.y * 100));
    }
    return { style, packed };
}

export function validStroke(stroke) {
    return stroke && styles.has(stroke.style) && Array.isArray(stroke.packed) &&
        stroke.packed.length >= 2 && stroke.packed.length <= 288 && stroke.packed.length % 2 === 0 &&
        stroke.packed.every((n, i) => Number.isInteger(n) && n >= 0 && n <= (i % 2 ? 900 : 1600));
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
        this.state = { board, epoch: 1, revision: 0, mode: 'drawing', strokes: [], ready: [], players: [host], seen: {}, result: '' };
    }

    roster(players) {
        const state = this.state;
        if (!players.includes(this.host) || players.length > 4 || JSON.stringify(players) === JSON.stringify(state.players)) {
            return false;
        }
        state.players = players;
        state.ready = [];
        state.revision++;
        return true;
    }

    accept(sender, command) {
        const state = this.state;
        if (!command || !state.players.includes(sender) || command.epoch !== state.epoch ||
            !Number.isSafeInteger(command.seq) || command.seq <= (state.seen[sender] ?? 0)) {
            return false;
        }
        state.seen[sender] = command.seq;
        const editing = state.mode === 'drawing';
        if (editing && command.kind === 'ink' && !state.ready.includes(sender) &&
            validStroke(command.stroke) && state.strokes.length < 16) {
            state.strokes.push({ owner: sender, style: command.stroke.style, packed: command.stroke.packed });
        } else if (editing && command.kind === 'undo' && !state.ready.includes(sender)) {
            const index = state.strokes.findLastIndex(stroke => stroke.owner === sender);
            if (index >= 0) state.strokes.splice(index, 1);
        } else if (editing && command.kind === 'ready' && state.strokes.length) {
            state.ready = state.ready.includes(sender) ? state.ready.filter(id => id !== sender) : [...state.ready, sender];
            if (state.players.every(id => state.ready.includes(id))) state.mode = 'running';
        } else if (sender === this.host && ((command.kind === 'edit' && !editing) ||
            (command.kind === 'board' && resolveChallenge(command.board)))) {
            if (command.kind === 'board') {
                state.board = command.board;
                state.strokes = [];
            }
            state.epoch++;
            state.mode = 'drawing';
            state.ready = [];
            state.result = '';
        }
        state.revision++;
        return true;
    }
}

export function captureMotion(simulation) {
    function pose(body) {
        const at = body.getPosition();
        return [at.x, at.y, body.getAngle(), body.isActive()];
    }
    return { props: Object.fromEntries(Array.from(simulation.props, ([name, body]) => [name, pose(body)])), ink: simulation.ink.map(pose) };
}

import { resolveChallenge } from '../challenges.js';
import { applyDrawingEvent, emptyDrawing } from '../drawing/drawing-model.ts';

const count = value => Number.isSafeInteger(value) && value >= 0;
const ids = values => Array.isArray(values) && values.every(value => typeof value === 'string');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pose = value => Array.isArray(value) && value.length === 4 && value.slice(0, 3).every(Number.isFinite) && typeof value[3] === 'boolean';

export function readHostCache(key, seat) {
    try {
        const cached = JSON.parse(localStorage.getItem(key));
        if (!object(cached) || !object(cached.state)) return null;
        const { state, motion, frameNumber, transition } = cached;
        if (!resolveChallenge(state.board) || !count(state.epoch) || !state.epoch || !count(state.revision) ||
            !['drawing', 'running', 'finished'].includes(state.mode) || !ids(state.players) || !ids(state.ready) ||
            !object(state.seen) || !Object.values(state.seen).every(count) || !count(state.frozenSequence) ||
            typeof state.result !== 'string' || !count(frameNumber)) return null;
        if (motion != null && (!object(motion.props) || !Object.values(motion.props).every(pose) ||
            !Array.isArray(motion.ink) || !motion.ink.every(pose))) return null;
        if (transition != null && (!resolveChallenge(transition.board) || transition.epoch !== state.epoch + 1 ||
            !applyDrawingEvent(emptyDrawing(), { kind: 'activate', attempt: transition.epoch, seed: transition.seed }, seat))) return null;
        return cached;
    } catch {
        // Restricted storage or an incomplete local cache still allows durable board recovery.
        return null;
    }
}

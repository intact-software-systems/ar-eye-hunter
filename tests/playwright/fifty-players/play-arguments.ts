import { parseArgs } from 'node:util';

import type { MachinePlace } from './compute-player-rooms.ts';
import type { PlayPlan } from './machine-run.ts';

const LIVE_APPROVAL = 'maintainer-approved-live-run';
const SHOWN_WITHIN_MS = 15_000;

/** What this machine was asked to do. */
export type PlayCommand =
    | { readonly kind: 'merge'; }
    | ({
        readonly kind: 'play';
        readonly plan: PlayPlan;
        /** When all machines start to play, or null for as soon as this machine's rooms are gathered. */
        readonly startAtEpochMs: number | null;
    } & MachinePlace);

export function parsePlayArguments(words: readonly string[]): PlayCommand {
    const { values } = parseArgs({
        args: [...words],
        options: {
            target: { type: 'string', default: 'local' },
            players: { type: 'string', default: '50' },
            'play-seconds': { type: 'string', default: '600' },
            machine: { type: 'string', default: '1/1' },
            'start-at': { type: 'string' },
            merge: { type: 'boolean', default: false },
            [LIVE_APPROVAL]: { type: 'boolean', default: false }
        }
    });
    if (values.merge) {
        return { kind: 'merge' };
    }
    const { target } = values;
    if (target !== 'local' && target !== 'live') {
        throw new Error(`The target is local or live, not ${target}.`);
    }
    if (target === 'live' && values[LIVE_APPROVAL] !== true) {
        throw new Error(
            `This would load the deployed games. Add --${LIVE_APPROVAL} only when the maintainer approved this run.`
        );
    }
    const [machine, machineCount] = values.machine.split('/').map(Number);
    if (machineCount > 1 && !values['start-at']) {
        throw new Error('Several machines need the same --start-at, or their players do not play together.');
    }
    return {
        kind: 'play',
        plan: {
            target,
            players: Number(values.players),
            playSeconds: toPlaySeconds(values['play-seconds']),
            shownWithinMs: SHOWN_WITHIN_MS
        },
        machine,
        machineCount,
        startAtEpochMs: values['start-at'] ? toStartTime(values['start-at']) : null
    };
}

function toPlaySeconds(text: string): number {
    const seconds = Number(text);
    if (!Number.isInteger(seconds) || seconds < 1) {
        throw new Error(`--play-seconds is a whole number of seconds: ${text}.`);
    }
    return seconds;
}

function toStartTime(text: string): number {
    const startAtEpochMs = Date.parse(text);
    if (Number.isNaN(startAtEpochMs)) {
        throw new Error(`--start-at is a time such as 2027-01-31T18:00:00Z: ${text}.`);
    }
    return startAtEpochMs;
}

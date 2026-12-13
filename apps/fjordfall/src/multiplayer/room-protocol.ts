import Ajv from 'ajv';

import { AREA } from '../drawing/extrusion.ts';
import type { PlayFrame } from '../play/solo-play.ts';
import { sounds } from '../rules/object-rule.ts';
import type { Proposal } from './room-document.ts';
import type { ProposalChunk } from './transfer.ts';
import { packetLimit } from './world-packet.ts';

export type Command =
    | { kind: 'chunk'; round: number; part: ProposalChunk; }
    | { kind: 'edit'; round: number; proposal: Proposal; }
    | {
        kind: 'action';
        camera?: boolean;
        round: number;
        aspect: number;
        seq: number;
        interact: boolean;
        lights: boolean;
        honk: boolean;
    }
    | { kind: 'depart'; round: number; };

export interface Snapshot {
    readonly kind: 'snapshot';
    readonly retained?: readonly string[];
    readonly round: number;
    readonly tick: number;
    readonly players: PlayFrame['players'];
    readonly poses: PlayFrame['poses'];
    readonly sounds: PlayFrame['sounds'];
    readonly views: readonly (Omit<PlayFrame, 'players' | 'poses' | 'sounds' | 'tick'> & { id: string; })[];
}
export type Signal =
    | Snapshot
    | { kind: 'presence'; }
    | { kind: 'refused'; }
    | { kind: 'pulse'; digest: string; paused?: boolean; revision: number; round: number; playing: boolean; }
    | { kind: 'cursor'; object: string; cell: number; }
    | {
        kind: 'move';
        lift?: number;
        round: number;
        aspect: number;
        move: number;
        turn: number;
        strafe: number;
        lookX: number;
        lookY: number;
    }
    | { kind: 'frame'; round: number; frame: PlayFrame; retained?: readonly string[]; };
export interface Transmission {
    readonly epoch: number;
    readonly recipient: string;
    readonly seq: number;
    readonly data: Signal;
}
export interface Verdict {
    readonly id: string;
    readonly error: string;
    readonly revision: number;
}

export const maxGuests = 15;
export const maxSounds = 128;
const validator = new Ajv({ strict: true });
function fields(properties: Record<string, object>, ...optional: string[]) {
    return {
        type: 'object',
        properties,
        required: Object.keys(properties).filter((key) => !optional.includes(key)),
        additionalProperties: false
    };
}
const id = { type: 'string', maxLength: 128 };
const seq = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const flag = { type: 'boolean' };
const aspect = { type: 'number', exclusiveMinimum: 0, maximum: 10000 };
const axis = { type: 'number', minimum: -1, maximum: 1 };
const number = { type: 'number', minimum: -1000000, maximum: 1000000 };
const position = { x: number, z: number, yaw: number };
const frameFields = {
    tick: seq,
    game: fields({
        scores: { type: 'array', maxItems: 16, items: fields({ name: id, points: seq }) },
        result: { type: 'string', maxLength: 2200 },
        seconds: seq,
        instruction: { type: 'string', maxLength: 180 },
        place: seq,
        progress: id,
        inventory: { type: 'array', maxItems: 64, items: id }
    }),
    players: { type: 'array', maxItems: maxGuests, items: fields({ ...position, y: number, id }) },
    camera: fields({ ...position, y: number, pitch: number }),
    poses: {
        type: 'array',
        maxItems: 64,
        items: fields({
            ...position,
            id,
            y: number,
            rx: number,
            rz: number,
            lit: flag,
            animations: { type: 'array', maxItems: 64, items: fields({ id, start: seq }) }
        })
    },
    occupied: id,
    prompt: id,
    speed: number,
    message: id,
    sounds: { type: 'array', maxItems: maxSounds, items: { enum: sounds } }
};
const frame = fields(frameFields, 'occupied', 'game');
const { tick, players, poses, sounds: cues, ...view } = frameFields;
const retained = { type: 'array', items: id, maxItems: 64, uniqueItems: true };
const snapshot = fields({
    kind: { const: 'snapshot' },
    round: seq,
    tick,
    players: { ...players, maxItems: 16 },
    poses,
    retained,
    sounds: cues,
    views: { type: 'array', maxItems: maxGuests, items: fields({ id, ...view }, 'occupied', 'game') }
}, 'retained');
export const isTransmission = validator.compile<Transmission>(fields({
    epoch: seq,
    recipient: id,
    seq,
    data: {
        oneOf: [
            snapshot,
            fields({ kind: { const: 'presence' } }),
            fields({ kind: { const: 'refused' } }),
            fields({
                kind: { const: 'pulse' },
                digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
                revision: seq,
                round: seq,
                playing: flag,
                paused: flag
            }, 'paused'),
            fields({
                kind: { const: 'cursor' },
                object: id,
                cell: { type: 'integer', minimum: -1, maximum: AREA - 1 }
            }),
            fields({
                kind: { const: 'move' },
                aspect,
                round: seq,
                move: axis,
                turn: axis,
                strafe: axis,
                lookX: number,
                lookY: number,
                lift: axis
            }, 'lift'),
            fields({ kind: { const: 'frame' }, round: seq, frame, retained }, 'retained')
        ]
    }
}));
export const isCommand = validator.compile<Command>({
    oneOf: [
        fields({
            kind: { const: 'chunk' },
            round: seq,
            part: fields({
                base: seq,
                id,
                index: seq,
                data: { type: 'string', maxLength: packetLimit },
                manifest: fields({ count: { type: 'integer', minimum: 1, maximum: 128 }, digest: id })
            })
        }),
        fields({
            kind: { const: 'edit' },
            round: seq,
            proposal: fields({ base: seq, data: { type: 'string', maxLength: packetLimit }, id })
        }),
        fields({
            kind: { const: 'action' },
            aspect,
            round: seq,
            seq,
            interact: flag,
            lights: flag,
            honk: flag,
            camera: flag
        }, 'camera'),
        fields({ kind: { const: 'depart' }, round: seq })
    ]
});
export const isVerdict = validator.compile<Verdict>(
    fields({ id, error: { type: 'string', maxLength: 512 }, revision: seq })
);

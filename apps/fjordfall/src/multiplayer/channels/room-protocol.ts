import Ajv from 'ajv';

import { AREA, MAX_DEPTH, type SceneHit } from '../../drawing/extrusion.ts';
import type { PlayFrame } from '../../play/solo-play.ts';
import { sounds } from '../../rules/rule-actions.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { ProposalChunk } from '../publication/transfer.ts';
import { packetLimit } from '../publication/world-packet.ts';
import type { Proposal } from '../room-document.ts';

export interface LeaseGrant {
    readonly owner: string;
    readonly object: string;
    readonly token: string;
    readonly request: string;
    readonly base: number;
}
export interface LeasePreview {
    readonly name: string;
    readonly depth: number;
    readonly pixels: string;
}
export type Command =
    | {
        kind: 'lease';
        round: number;
        operation: 'claim' | 'release';
        object: string;
        id: string;
        base: number;
        seq: number;
        stamp: number;
    }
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
export const reactions = ['Wave', 'Nice work', 'Thanks', 'Ready', 'Help please', 'Can I build?'] as const;
export const annotations = ['Paint here', 'Build here', 'Check this'] as const;
export type Phrase = typeof reactions[number] | typeof annotations[number];
export interface FaceMarker {
    readonly artist: string;
    readonly hit: SceneHit;
    readonly stamp: number;
}

export type Signal =
    | Snapshot
    | { kind: 'quick'; round: number; phrase: Phrase | 'Meet here'; cell: number; }
    | { kind: 'announcement'; round: number; phrase: Phrase; cell: number; sender: string; }
    | { kind: 'announcement'; round: number; phrase: 'Meet here'; cell: number; sender: string; point: GroundPoint; }
    | { kind: 'presence'; }
    | { kind: 'refused'; }
    | { kind: 'lease-live'; round: number; token: string; stamp: number; preview?: LeasePreview; }
    | {
        kind: 'pulse';
        digest: string;
        paused?: boolean;
        restoredAt?: number;
        reviews?: readonly string[];
        revision: number;
        round: number;
        playing: boolean;
        stamp?: number;
        leases?: readonly LeaseGrant[];
    }
    | { kind: 'cursor'; object: string; cell: number; }
    | { kind: 'cursor'; round: number; revision: number; hit: SceneHit | false; stamp: number; }
    | { kind: 'cursor'; round: number; revision: number; markers: readonly FaceMarker[]; }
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
/** The host missed the edit, because around a reconnect it or the sender is not in the room. The edit may be sent again. */
export const absentSender = 'Room admission refused.';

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
const lease = { ...id, minLength: 1 };
const seq = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const faceHit = fields({
    id: lease,
    block: { type: 'integer', minimum: 0, maximum: AREA * MAX_DEPTH - 1 },
    face: { type: 'integer', minimum: 0, maximum: 5 }
});
const cursor = { kind: { const: 'cursor' }, round: seq, revision: seq };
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
function quickMessage(kind: 'quick' | 'announcement') {
    const common = { kind: { const: kind }, round: seq, ...(kind === 'announcement' ? { sender: lease } : {}) };
    return [
        fields({
            ...common,
            phrase: { const: 'Meet here' },
            cell: { const: -1 },
            ...(kind === 'announcement' ? { point: fields({ x: number, z: number }) } : {})
        }),
        fields({ ...common, phrase: { enum: reactions }, cell: { const: -1 } }),
        fields({ ...common, phrase: { enum: annotations }, cell: { type: 'integer', minimum: 0, maximum: AREA - 1 } })
    ];
}
export const isTransmission = validator.compile<Transmission>(fields({
    epoch: seq,
    recipient: id,
    seq,
    data: {
        oneOf: [
            snapshot,
            ...quickMessage('quick'),
            ...quickMessage('announcement'),
            fields({ kind: { const: 'presence' } }),
            fields({ kind: { const: 'refused' } }),
            fields({
                kind: { const: 'lease-live' },
                round: seq,
                stamp: seq,
                token: lease,
                preview: fields({
                    name: { type: 'string', maxLength: 48 },
                    depth: { type: 'integer', minimum: 1, maximum: 16 },
                    pixels: { type: 'string', maxLength: 1536, pattern: '^[a-fA-F0-9]{1536}$' }
                })
            }, 'preview'),
            fields(
                {
                    kind: { const: 'pulse' },
                    digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
                    revision: seq,
                    restoredAt: seq,
                    reviews: { type: 'array', maxItems: 16, items: id },
                    stamp: seq,
                    leases: {
                        type: 'array',
                        maxItems: 16,
                        items: fields({ owner: id, object: id, token: lease, request: lease, base: seq })
                    },
                    round: seq,
                    playing: flag,
                    paused: flag
                },
                'paused',
                'restoredAt',
                'reviews',
                'stamp',
                'leases'
            ),
            fields({ ...cursor, stamp: seq, hit: { oneOf: [faceHit, { const: false }] } }),
            fields({
                ...cursor,
                markers: {
                    type: 'array',
                    maxItems: maxGuests,
                    items: fields({ artist: lease, hit: faceHit, stamp: seq })
                }
            }),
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
            kind: { const: 'lease' },
            operation: { enum: ['claim', 'release'] },
            round: seq,
            object: id,
            id: lease,
            base: seq,
            seq,
            stamp: seq
        }),
        fields({
            kind: { const: 'chunk' },
            round: seq,
            part: fields({
                base: seq,
                lease,
                id,
                index: seq,
                data: { type: 'string', maxLength: packetLimit },
                manifest: fields({ count: { type: 'integer', minimum: 1, maximum: 128 }, digest: id })
            }, 'lease')
        }),
        fields({
            kind: { const: 'edit' },
            round: seq,
            proposal: fields({ base: seq, data: { type: 'string', maxLength: packetLimit }, id, lease }, 'lease')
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

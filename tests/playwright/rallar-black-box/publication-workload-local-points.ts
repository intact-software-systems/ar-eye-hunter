import { HETZNER_DISTRIBUTED_MANIFEST_GROUP } from '../../../apps/rallar-black-box/src/hetzner/hetzner-manifest-entry.ts';
import {
    PUBLICATION_WORKLOAD_API_DEFAULT_TOPOLOGY_CONFIG,
    PUBLICATION_WORKLOAD_GRANTED_ONE_ROOM_POINT,
    type PublicationWorkloadPoint
} from '../../../apps/rallar-black-box/src/hetzner/publication-workload-manifest-entries.ts';
import { PUBLICATION_WORKLOAD_GAME_FRAME_BYTES } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/game-frames/publication-workload-game-frame-bytes.ts';
import type { PublicationWorkloadParameters } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';

const SECOND_ROOM_GROUP = { ...HETZNER_DISTRIBUTED_MANIFEST_GROUP, groupId: 'hetzner-headless-room-2' };

/** One room of one publisher and two subscribers on rtc: 60 live frames 500 ms apart. */
const ONE_ROOM_PARAMETERS: PublicationWorkloadParameters = {
    groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
    participantCount: 3,
    publisherCount: 1,
    carrier: 'rtc',
    publishIntervalMs: 500,
    windowMs: 30_000,
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    payloadBytes: 256,
    ttlMs: 5_000,
    minReceiveRatio: 0.95,
    minSendSuccessRatio: 0.95,
    readyTimeoutMs: 45_000,
    arrival: { kind: 'together' },
    loss: { kind: 'none' },
    churn: { kind: 'none' },
    topic: { kind: 'room' },
    subscriberAlmDiagnostics: false,
    lateness: { kind: 'not-measured' },
    topology: { kind: 'not-checked' },
    clock: { kind: 'own' }
};

/** The one-room point with its publisher's lateness measured. */
const ONE_ROOM_LATENESS_PARAMETERS: PublicationWorkloadParameters = {
    ...ONE_ROOM_PARAMETERS,
    lateness: { kind: 'measured' }
};

/** The payload of the per-pose director event AR Eye sent until #1078; the pose-frames point keeps its recipe. */
const RETIRED_POSE_EVENT_PAYLOAD_BYTES = 1_867;

/**
 * The family has no default, so every value is this proof's own choice. The second point's six agents are the most a
 * recorded 4-CPU run of the headless worker passed with (`docs/github-actions-black-box-headless-runbook.md`), and its
 * delivery level is the first hosted campaign's for several publishers
 * (`playground/alm/alm-first-hosted-campaign-targets.md`, section 2.3). The two loss points take the conformance lane's
 * seeded loss, a quarter from seed 7, whose first lost frames the lane already pins. The granted point is the one-room
 * point on the family's granted topic, in a room of five that holds one member of each kind the topic excludes. The
 * three lateness points are the one-room point with its lateness measured: at 500 ms, the cost of the diagnostics beside
 * `one-room`; at the 100 ms cadence; and at 50 ms, above it. The three game-frame points send payloads of the sizes the
 * games' own builders give: the per-pose event AR Eye's director sent until #1078, a Relic motion frame, and the AR Eye arena
 * snapshot of eight players at its once a second. The pose and the motion point take the game's rate as the cadence, 50
 * and 33 ms, and offer above it, 40 and 25 ms apart: a loop sleeps one interval after each send returns, so an offer at
 * the cadence's own interval would leave the lane idle between sends and no boundary would pace a frame. The motion
 * point runs on `rtc-with-ws-fallback`: the RTC carrier hands on 20 of a session's own sends a second, and over `rtc`
 * alone it refused the rest of the 28 a second this cadence admits, in three runs of three. The sizes are the games';
 * the carriage is the family's own live publication, which is not how a game sends a pose or a motion frame.
 */
export const PUBLICATION_WORKLOAD_LOCAL_POINTS: readonly PublicationWorkloadPoint[] = [
    {
        name: 'one-room',
        description: 'One room of one publisher and two subscribers: 60 live frames 500 ms apart on rtc.',
        parameters: {
            ...ONE_ROOM_PARAMETERS,
            // The lane's API runs on its defaults, which plan three sessions, below the tree's five, as a star.
            topology: { kind: 'stated', effective: PUBLICATION_WORKLOAD_API_DEFAULT_TOPOLOGY_CONFIG, layout: 'star' }
        }
    },
    {
        name: 'two-rooms',
        description:
            'Two rooms of two publishers and one subscriber each: 30 live frames a publisher 500 ms apart on rtc.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP, SECOND_ROOM_GROUP],
            participantCount: 3,
            publisherCount: 2,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 15_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            minReceiveRatio: 0.9,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            arrival: { kind: 'together' },
            loss: { kind: 'none' },
            churn: { kind: 'none' },
            topic: { kind: 'room' },
            subscriberAlmDiagnostics: false,
            lateness: { kind: 'not-measured' },
            topology: { kind: 'not-checked' },
            clock: { kind: 'own' }
        }
    },
    {
        name: 'one-room-ws-loss',
        description: 'The one-room point on ws under a seeded quarter loss: seed 7 drops 18 of the 60 frames.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 3,
            publisherCount: 1,
            carrier: 'ws',
            publishIntervalMs: 500,
            windowMs: 30_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            // Over ws the seed decides which frames are lost, so the expectation is exact: every frame is admitted,
            // and each subscriber gets exactly the 42 the loss lets pass.
            minReceiveRatio: 1,
            minSendSuccessRatio: 1,
            readyTimeoutMs: 45_000,
            arrival: { kind: 'together' },
            loss: { kind: 'seeded', ratio: 0.25, seed: 7 },
            churn: { kind: 'none' },
            topic: { kind: 'room' },
            subscriberAlmDiagnostics: false,
            lateness: { kind: 'not-measured' },
            topology: { kind: 'not-checked' },
            clock: { kind: 'own' }
        }
    },
    {
        name: 'one-room-rtc-loss',
        description: 'The one-room point on rtc under a seeded quarter loss: a refused send is sent again.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 3,
            publisherCount: 1,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 30_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            // The family's band for a loaded machine, not a loss allowance: a product that stopped resubmitting a
            // refused frame would, by the seed's own draws, lose at least 18 of its 120 sends and fail it; no run has
            // shown this.
            minReceiveRatio: 0.95,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            arrival: { kind: 'together' },
            loss: { kind: 'seeded', ratio: 0.25, seed: 7 },
            churn: { kind: 'none' },
            topic: { kind: 'room' },
            subscriberAlmDiagnostics: false,
            lateness: { kind: 'not-measured' },
            topology: { kind: 'not-checked' },
            clock: { kind: 'own' }
        }
    },
    {
        name: 'one-room-churn',
        description: 'One room of three on rtc for 45 s: one subscriber leaves after 6 s and rejoins 3 s later, twice.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 3,
            publisherCount: 1,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 45_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            minReceiveRatio: 0.95,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            arrival: { kind: 'together' },
            loss: { kind: 'none' },
            churn: {
                kind: 'cycles',
                of: 'membership',
                churnersPerRoom: 1,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            },
            topic: { kind: 'room' },
            subscriberAlmDiagnostics: false,
            lateness: { kind: 'not-measured' },
            topology: { kind: 'not-checked' },
            clock: { kind: 'own' }
        }
    },
    {
        name: 'six-agent-churn',
        description: 'One room of one publisher and five subscribers for 45 s, two of which leave and rejoin twice.',
        parameters: {
            groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
            participantCount: 6,
            publisherCount: 1,
            carrier: 'rtc',
            publishIntervalMs: 500,
            windowMs: 45_000,
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: 256,
            ttlMs: 5_000,
            minReceiveRatio: 0.95,
            minSendSuccessRatio: 0.95,
            readyTimeoutMs: 45_000,
            arrival: { kind: 'together' },
            loss: { kind: 'none' },
            churn: {
                kind: 'cycles',
                of: 'membership',
                churnersPerRoom: 2,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            },
            topic: { kind: 'room' },
            subscriberAlmDiagnostics: false,
            lateness: { kind: 'not-measured' },
            topology: { kind: 'not-checked' },
            clock: { kind: 'own' }
        }
    },
    PUBLICATION_WORKLOAD_GRANTED_ONE_ROOM_POINT,
    {
        name: 'granted-subscription-churn',
        description:
            'The granted-one-room room on rtc for 45 s: one of its two subscribers unsubscribes after 6 s and ' +
            'subscribes again 3 s later, twice.',
        parameters: {
            ...PUBLICATION_WORKLOAD_GRANTED_ONE_ROOM_POINT.parameters,
            // The API's clock takes no churn.
            clock: { kind: 'own' },
            windowMs: 45_000,
            churn: {
                kind: 'cycles',
                of: 'subscription',
                churnersPerRoom: 1,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            }
        }
    },
    {
        name: 'granted-subscription-churn-ws',
        description: 'The granted-subscription-churn point on ws.',
        parameters: {
            ...PUBLICATION_WORKLOAD_GRANTED_ONE_ROOM_POINT.parameters,
            // The API's clock takes no churn.
            clock: { kind: 'own' },
            carrier: 'ws',
            windowMs: 45_000,
            churn: {
                kind: 'cycles',
                of: 'subscription',
                churnersPerRoom: 1,
                cycleCount: 2,
                presentMs: 6_000,
                absentMs: 3_000
            }
        }
    },
    {
        name: 'one-room-lateness',
        description: 'The one-room point with its publisher\'s lateness measured: 60 live frames 500 ms apart on rtc.',
        parameters: ONE_ROOM_LATENESS_PARAMETERS
    },
    {
        name: 'one-room-at-cadence',
        description: 'The one-room point at its 100 ms cadence, its lateness measured: 300 live frames on rtc.',
        parameters: { ...ONE_ROOM_LATENESS_PARAMETERS, publishIntervalMs: 100 }
    },
    {
        name: 'one-room-above-cadence',
        description: 'The one-room point above its 100 ms cadence, its lateness measured: 600 live frames 50 ms apart.',
        parameters: { ...ONE_ROOM_LATENESS_PARAMETERS, publishIntervalMs: 50 }
    },
    {
        name: 'one-room-pose-frames',
        description:
            'AR Eye pose events, 1,867 bytes as its director sent each until #1078, at the 20 Hz cadence it had: 750 live frames 40 ms apart on rtc.',
        parameters: {
            ...ONE_ROOM_LATENESS_PARAMETERS,
            publishIntervalMs: 40,
            publication: { cadenceMs: 50, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: RETIRED_POSE_EVENT_PAYLOAD_BYTES
        }
    },
    {
        name: 'one-room-motion-frames',
        description:
            'Relic motion frames, 464 bytes, at the game\'s 33 ms cadence: 1,200 live frames 25 ms apart, rtc then ws.',
        parameters: {
            ...ONE_ROOM_LATENESS_PARAMETERS,
            carrier: 'rtc-with-ws-fallback',
            publishIntervalMs: 25,
            publication: { cadenceMs: 33, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            payloadBytes: PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.relicHunters.motion.payloadBytes
        }
    },
    {
        name: 'one-room-snapshot-frames',
        description: 'AR Eye arena snapshots of eight players, 21,110 bytes, once a second: 30 live frames on rtc.',
        parameters: {
            ...ONE_ROOM_LATENESS_PARAMETERS,
            publishIntervalMs: 1_000,
            payloadBytes: PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.arEyeHunter.directorSnapshot.payloadBytes
        }
    }
];

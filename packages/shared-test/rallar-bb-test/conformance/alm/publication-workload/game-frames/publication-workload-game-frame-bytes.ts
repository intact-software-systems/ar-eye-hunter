/**
 * The bytes of the frames AR Eye Hunter and Relic Hunters send on their live paths, measured once from the games' own
 * builders at a realistic mid-match state, so a publication workload point can send frames the games really send.
 * `payloadBytes` is the frame's own JSON: a data-channel lane frame whole, which no ALM limit counts, or an ALM
 * envelope's `payload.resource` (an edge-order wrapper included), which the 64 KiB payload limit counts.
 * `envelopeBytes` is the whole ALM envelope the origin hands its carrier; an RTC copy adds its frozen audience and
 * visited set on top, about 78 bytes per room member. The fixtures' edge-order positions are 1 and 2, where a match's
 * run to thousands: a director event of a real match is a few bytes larger.
 * `packages/tests/ar-eye-hunter-v1/arena-live-frame-bytes.test.ts` and
 * `packages/tests/relic-hunters/relic-live-frame-bytes.test.ts` fail when a game's frame stops matching these.
 */
export const PUBLICATION_WORKLOAD_GAME_FRAME_BYTES = {
    arEyeHunter: {
        /** `player-pose` to every peer: raw lane `motion`, 20 Hz a player while it moves. */
        playerPose: { payloadBytes: 1_524 },
        /** `player-pose-intent` to the director: raw lane `motion`, 20 Hz a player while a director is fresh. */
        playerPoseIntent: { payloadBytes: 1_528 },
        /** `director-pose-frame` of six players: ALM `room.ar-eye-hunter.director.live.v1` over RTC then WS, one per 100 ms. */
        directorPoseFrame: { payloadBytes: 7_137, envelopeBytes: 9_005 },
        /** The shot a client resolved, as its intent: ALM `room.ar-eye-hunter.director.intent.v1` over RTC then WS, per shot. */
        shotIntent: { payloadBytes: 1_103, envelopeBytes: 2_211 },
        /** `player-hit-intent`: ALM `room.ar-eye-hunter.director.intent.v1` over RTC then WS, per predicted player hit. */
        hitIntent: { payloadBytes: 1_025, envelopeBytes: 2_127 },
        /** `pickup-intent`, claiming its pickup: ALM `room.ar-eye-hunter.director.intent.v1` over WS, per pickup. */
        pickupIntent: { payloadBytes: 778, envelopeBytes: 1_744 },
        /**
         * `director-combat-tick`: ALM `room.ar-eye-hunter.director.event.v1` over RTC then WS, at most one per 125 ms
         * while players shoot, with every shot and accepted hit of that time. Its size with one shot, and with one hit.
         */
        combatTickOfOneShot: { payloadBytes: 1_218, envelopeBytes: 2_329 },
        combatTickOfOneHit: { payloadBytes: 2_113, envelopeBytes: 3_330 },
        /** `director-pickup-accepted`: ALM `room.ar-eye-hunter.director.event.v1` over RTC then WS, per accepted pickup. */
        pickupEvent: { payloadBytes: 1_685, envelopeBytes: 2_848 },
        /** A shot with no fresh director, to every peer: raw lane `combat`, per shot. */
        peerShot: { payloadBytes: 648 },
        /** The director heartbeat: ALM `room.ar-eye-hunter.director.heartbeat.v1` over WS, every 5 s. */
        heartbeat: { payloadBytes: 292, envelopeBytes: 1_177 },
        /** The arena snapshot, 8 players three minutes into a match: raw lane `arena-snapshot`, per accepted hit or pickup. */
        laneSnapshot: { payloadBytes: 20_881 },
        /** The same snapshot: ALM `room.ar-eye-hunter.director.snapshot.v1` over RTC then WS, at most once a second. */
        directorSnapshot: { payloadBytes: 21_110, envelopeBytes: 24_492 }
    },
    relicHunters: {
        /** `relic-motion` to every peer: raw lane `realtime`, every 33 ms while moving and every 150 ms idle. */
        motion: { payloadBytes: 464 },
        /** A 4-hunter snapshot in round 4: ALM `relic-hunters.authority.snapshot.v1` over RTC, every 2 s a player. */
        snapshotRepair: { payloadBytes: 14_819, envelopeBytes: 17_727 },
        /** `submit-action` to the server: ALM `relic.command.v1` WS unicast, per command. */
        command: { payloadBytes: 249, envelopeBytes: 1_147 },
        /** The server's room snapshot after each accepted command: ALM `relic.snapshot.v1` WS broadcast; payload only. */
        serverSnapshot: { payloadBytes: 14_622 },
        /** The server's recorded-action event to the submitting hunter: ALM `relic.hunter.v1` WS; payload only. */
        hunterEvent: { payloadBytes: 234 },
        /** The server's round transition: ALM `relic.event.v1` WS broadcast, twice a round; payload only. */
        roundTransition: { payloadBytes: 198 }
    }
} as const;

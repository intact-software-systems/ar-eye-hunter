import { lerpRallarMotionVec3 } from '@shared/rallar-motion/mod.ts';

import type { PlayerArenaState, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';

/** How far back a guest's shot may look for its target. */
export const SHOWN_PLACE_REACH_MS = 150;

/** Pages send at most twenty positions a second, so only a burst of late ones fills it; the oldest go first. */
export const HELD_PLACES_PER_PLAYER = 16;

interface HeldPlace {
    readonly seq: number;
    readonly position: Vec3Tuple;
    readonly respawnedAtEpochMs: number | undefined;
    readonly heldSinceMonotonicMs: number;
}

export namespace ArenaHeldPlaces {
    export interface Recording {
        readonly player: PlayerArenaState;
        /** Everyone the arena holds; the places of a player it no longer holds are forgotten. */
        readonly players: readonly PlayerArenaState[];
        readonly directorEpoch: number | undefined;
        readonly nowMonotonicMs: number;
    }

    export interface Shot {
        readonly target: PlayerArenaState;
        /** The seq of the position the page that fired checked its shot against. It comes from that page unchecked. */
        readonly shownSeq: number | undefined;
        readonly directorEpoch: number | undefined;
        readonly nowMonotonicMs: number;
    }
}

/**
 * Where the director held each player lately, by its own clock. A guest fires at a position the director sent it a
 * moment ago, and its shot is judged there. The shot names that position by its seq and never states a place itself.
 */
export class ArenaHeldPlaces {
    private readonly placesBySession = new Map<string, readonly HeldPlace[]>();
    private directorEpoch: number | undefined;

    record({ player, players, directorEpoch, nowMonotonicMs }: ArenaHeldPlaces.Recording): void {
        if (directorEpoch !== this.directorEpoch) {
            // Another page directed the room in between, so what this one held before is no place it held lately.
            this.placesBySession.clear();
            this.directorEpoch = directorEpoch;
        }
        for (const sessionId of this.placesBySession.keys()) {
            if (!players.some((held) => held.sessionId === sessionId)) {
                this.placesBySession.delete(sessionId);
            }
        }
        const place: HeldPlace = {
            seq: player.seq,
            position: player.position,
            respawnedAtEpochMs: player.vitals.respawnedAtEpochMs,
            heldSinceMonotonicMs: nowMonotonicMs
        };
        const earlier = this.getReachable(player, nowMonotonicMs).filter((held) => held.seq < player.seq);
        this.placesBySession.set(player.sessionId, [...earlier, place].slice(-HELD_PLACES_PER_PLAYER));
    }

    /**
     * The position the shot names or, if that one did not reach the director, the point between the ones before and
     * after it, by their seqs. For one from before the reach, the position held when the reach began, which can have come
     * earlier. Without a seq, or with one newer than all held, there is none.
     */
    getShown({ target, shownSeq, directorEpoch, nowMonotonicMs }: ArenaHeldPlaces.Shot): Vec3Tuple | undefined {
        if (!Number.isSafeInteger(shownSeq) || directorEpoch !== this.directorEpoch) {
            return undefined;
        }
        const reachable = this.getReachable(target, nowMonotonicMs);
        const nextIndex = reachable.findIndex((held) => held.seq >= shownSeq!);
        const next = reachable[nextIndex];
        const before = reachable[nextIndex - 1];
        if (!next || !before) {
            return next?.position;
        }
        return lerpRallarMotionVec3(before.position, next.position, (shownSeq! - before.seq) / (next.seq - before.seq));
    }

    /** The places since the player's last return, from the one held when the reach began. */
    private getReachable({ sessionId, vitals }: PlayerArenaState, nowMonotonicMs: number): readonly HeldPlace[] {
        const places = (this.placesBySession.get(sessionId) ?? [])
            .filter((held) => held.respawnedAtEpochMs === vitals.respawnedAtEpochMs);
        const reachBegan = nowMonotonicMs - SHOWN_PLACE_REACH_MS;
        return places.slice(Math.max(0, places.findLastIndex((held) => held.heldSinceMonotonicMs <= reachBegan)));
    }
}

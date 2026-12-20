import {
    useCallback,
    useEffect,
    useRef,
    useState
} from 'react';

import type { CompanionGesture } from '../../scene/companions/companion-reaction.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { companionId } from '../../world/bonds/introductions.ts';
import { haveMet, type CompanionBond } from '../../world/companion-choice.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { FavouriteExchange } from '../../world/trick-preference.ts';
import type { ActiveCompanion, usePlayCompanion } from '../companions/use-play-companion.ts';
import { useAmbientWildlife } from '../settings/device-settings.tsx';
import type { NeighbourPlay } from './neighbour-game.tsx';
import { pairDance } from './use-greeting.ts';
import { useNearbyPlay } from './use-nearby-play.ts';
import { useVisit } from './use-visit.ts';

export type Visit = 'Dance' | 'Copy' | 'Ride' | 'Party';
export interface Meeting {
    readonly activity?: Visit;
    readonly neighbours?: CompanionGesture['neighbours'];
    readonly ride?: GroundPoint & { land(): boolean; };
    readonly guest: CompanionBond;
    readonly resident: CompanionBond;
    readonly visitor: string;
    readonly first: boolean;
    readonly exchange?: FavouriteExchange;
    readonly automatic?: boolean;
}

export function useIntroductions(scene: FjordScene, state: ReturnType<typeof usePlayCompanion>, idea?: string) {
    const ambient = useAmbientWildlife();
    const met = useRef(new Set<string>());
    const [meeting, show] = useState<Meeting>();
    const [game, invite] = useState<NeighbourPlay>();
    const stop = useCallback(() => invite(undefined), []);
    const play = state && !state.forgetFailed && !state.adventure && !state.waiting && state.bond.travelling
        ? state
        : undefined;
    const visitor = play?.visitor;
    const world = play?.world;
    const guest = play?.bond;
    const identity = guest && companionId(guest);
    const lively = ambient && play?.onFoot && !play.quiet;
    useEffect(() => {
        met.current.clear();
        show(undefined);
        stop();
    }, [identity, visitor, world, stop]);
    const encounter = { play, meeting, game, lively, canPlay, show };
    useVisit({ ...encounter, scene, idea, invite, stop });
    function canPlay(friend: CompanionBond, place?: GroundPoint) {
        return play?.friends.includes(friend) && play.solo.current?.canIntroduce(friend.object, place) &&
            !document.querySelector('dialog[open]');
    }
    function welcome(host: CompanionBond) {
        if (!play) {
            return;
        }
        const neighbours = play.friends.filter((friend) =>
            friend.object !== host.object && friend.world === play.world.id && !friend.outing &&
            play.solo.current?.canIntroduce(friend.object)
        ).map((friend) => {
            if (friend.personality !== 'Shy') {
                met.current.add(friend.object);
            }
            return { id: friend.object, watching: friend.personality === 'Shy' };
        });
        return {
            neighbours,
            exchange: { resident: true, trick: pairDance(play.bond, host), duet: true }
        };
    }
    useNearbyPlay({ ...encounter, welcome, met });
    function introduce(resident: CompanionBond, activity?: Visit) {
        if (
            !play || !guest || !visitor || resident.world !== world?.id ||
            !play.solo.current?.canIntroduce(resident.object)
        ) {
            return false;
        }
        const ride = activity === 'Ride' ? play.solo.current.offerLift(resident.object) : undefined;
        if (activity === 'Ride' && !ride) {
            return false;
        }
        met.current.add(resident.object);
        stop();
        const first = !haveMet(guest, resident);
        show({
            guest,
            resident,
            visitor,
            first,
            ride,
            activity,
            ...activity === 'Party' ? welcome(resident) : {},
            ...activity === 'Copy'
                ? { exchange: { resident: false, duet: true, echo: true, trick: pairDance(guest, resident) } }
                : activity === 'Dance'
                ? { exchange: { resident: true, trick: pairDance(guest, resident), duet: true } }
                : {}
        });
        if (first) {
            void play.studio.companion.introduce(resident);
        }
        return true;
    }
    return { meeting, introduce, game, stop, stopVisit: () => show(undefined) };
}

export interface Encounter {
    readonly play: ActiveCompanion | undefined;
    readonly lively: boolean | undefined;
    readonly meeting: Meeting | undefined;
    readonly game: NeighbourPlay | undefined;
    readonly canPlay: (friend: CompanionBond, place?: GroundPoint) => boolean | undefined;
    readonly show: (next: Meeting | undefined) => void;
}

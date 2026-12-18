import { useEffect, useRef, useState } from 'react';

import { companionReaction } from '../../scene/companion-reaction.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { haveMet, type CompanionBond } from '../../world/companion-choice.ts';
import { companionId, friendPair } from '../../world/decode-stored-bond.ts';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
import { useAmbientWildlife } from '../settings/device-settings.tsx';

const greetings = [
    { label: '★ Star hop', reaction: 'Bounce' },
    { label: '◆ Diamond bow', reaction: 'Proud' },
    { label: '♥ Heart peek', reaction: 'Peek' },
    { label: '✿ Flower sway', reaction: 'Look' }
] as const;

export function sharedGreeting(a: CompanionBond, b: CompanionBond) {
    const pair = friendPair(companionId(a), companionId(b));
    let seed = 0;
    for (const letter of pair) {
        seed = (seed * 31 + letter.charCodeAt(0)) >>> 0;
    }
    return greetings[(seed >>> 8) % greetings.length];
}

interface Meeting {
    readonly guest: CompanionBond;
    readonly resident: CompanionBond;
    readonly visitor: string;
    readonly first: boolean;
}

function useGreeting(scene: FjordScene, meeting: Meeting | undefined, show: (next: Meeting | undefined) => void) {
    useEffect(() => {
        if (!meeting) {
            return;
        }
        const { guest, resident, visitor } = meeting;
        return scene.introduceFriends({
            id: visitor,
            reaction: companionReaction(guest.personality ?? 'Curious', 'Visit'),
            answer: {
                id: resident.object,
                reaction: companionReaction(resident.personality ?? 'Curious', 'Home'),
                together: sharedGreeting(guest, resident).reaction
            }
        }, () => show(undefined));
    }, [meeting, scene, show]);
}

export function useIntroductions(scene: FjordScene, state: ReturnType<typeof usePlayCompanion>) {
    const ambient = useAmbientWildlife();
    const met = useRef(new Set<string>());
    const [meeting, show] = useState<Meeting>();
    const play = state && !state.forgetFailed && !state.adventure && !state.waiting && state.bond.travelling
        ? state
        : undefined;
    const visitor = play?.visitor;
    const world = play?.world;
    const guest = play?.bond;
    const identity = guest && companionId(guest);
    useEffect(() => {
        met.current.clear();
        show(undefined);
    }, [identity, visitor, world]);
    useGreeting(scene, meeting, show);
    useEffect(() => {
        if (!ambient || !play || !guest || !visitor || meeting) {
            return;
        }
        const candidates = play.friends.filter((friend) =>
            friend.world === world?.id &&
            !met.current.has(friend.object) && haveMet(guest, friend)
        );
        if (!candidates.length) {
            return;
        }
        const timer = window.setInterval(() => {
            const resident = candidates.find((friend) => play.solo.current?.canIntroduce(friend.object));
            if (resident) {
                met.current.add(resident.object);
                show({ guest, resident, visitor, first: false });
            }
        }, 750);
        return () => window.clearInterval(timer);
    }, [ambient, guest, visitor, world, meeting, play?.friends, play?.solo]);
    function introduce(resident: CompanionBond) {
        if (
            !play || !guest || !visitor || resident.world !== world?.id ||
            !play.solo.current?.canIntroduce(resident.object)
        ) {
            return false;
        }
        met.current.add(resident.object);
        const first = !haveMet(guest, resident);
        show({ guest, resident, visitor, first });
        if (first) {
            void play.studio.companion.introduce(resident);
        }
        return true;
    }
    return { meeting, introduce };
}

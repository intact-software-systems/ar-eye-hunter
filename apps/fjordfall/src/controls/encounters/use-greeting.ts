import { useEffect, useEffectEvent } from 'react';

import { companionReaction } from '../../scene/companions/companion-reaction.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { companionId, friendPair } from '../../world/bonds/introductions.ts';
import type { CompanionBond } from '../../world/companion-choice.ts';
import type { Meeting } from './use-introductions.ts';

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

interface GreetingScene {
    readonly scene: FjordScene;
    readonly meeting?: Meeting;
    readonly idea?: string;
}

export function useGreeting({ scene, meeting, idea }: GreetingScene, finish: (met: Meeting) => void) {
    const done = useEffectEvent(finish);
    useEffect(() => {
        if (!meeting) {
            return;
        }
        const { guest, resident, visitor } = meeting;
        return scene.introduceFriends({
            id: visitor,
            focus: idea,
            exchange: meeting.exchange,
            ride: meeting.ride,
            neighbours: meeting.neighbours,
            reaction: companionReaction(guest.personality ?? 'Curious', 'Visit'),
            answer: {
                id: resident.object,
                reaction: companionReaction(resident.personality ?? 'Curious', 'Home'),
                together: sharedGreeting(guest, resident).reaction
            }
        }, () => done(meeting));
    }, [meeting, scene, idea]);
}
export function pairDance(
    visitor: CompanionBond,
    resident: CompanionBond
): import('../../world/companion-choice.ts').CompanionTrick {
    return {
        name: 'Our dance',
        moves: [
            resident.tricks?.[0]?.moves[0] ?? (resident.personality === 'Playful' ? 'Hop' : 'Wiggle'),
            visitor.tricks?.[0]?.moves[0] ?? 'Spin'
        ]
    };
}

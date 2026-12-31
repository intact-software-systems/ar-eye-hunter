import { useEffect, useState } from 'react';

import { blockedLanding } from '../../play/companions/playground-friends.ts';
import { harmless } from '../../scene/companions/neighbour-toy.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { haveMet } from '../../world/companion-choice.ts';
import { useAmbientWildlife } from '../settings/device-settings.tsx';
import type { ActiveCompanion } from './use-play-companion.ts';

interface InvitationProps {
    readonly scene: FjordScene;
    readonly reset: number;
    readonly friend: ActiveCompanion | undefined;
}

export function useFriendInvitation({ scene, reset, friend }: InvitationProps) {
    const [invitation, inviteOver] = useState('');
    const visitor = friend?.visitor;
    const ambient = useAmbientWildlife();
    const curious = ambient && friend?.onFoot && !friend.quiet && friend.bond.travelling && !friend.adventure &&
        !friend.waiting;
    useEffect(() => {
        if (visitor && curious && friend) {
            const neighbours = friend.friends.filter((peer) =>
                peer.world === friend.world.id && !peer.outing && haveMet(peer, friend.bond)
            );
            const personality = friend.bond.personality ?? 'Curious';
            const play = friend.solo.current;
            const landing = friend.bond.movement === 'Fly' ? blockedLanding(friend.world) : undefined;
            const favourite = favouriteToy(friend);
            return scene.noticeInventions(visitor, {
                favourite: landing ?? favourite,
                neighbours: neighbours.map((peer) => peer.object),
                personality,
                inspect(target, id) {
                    const toy = target && friend.world.objects.find((item) => item.id === target);
                    inviteOver(
                        toy && target === landing
                            ? 'Follow me · Check the crossing'
                            : toy
                            ? (target === favourite ? 'Let’s play with ' : 'Come see ') + toy.name
                            : ''
                    );
                    const peer = neighbours.find((other) =>
                        other.object === id && !other.house && other.personality !== 'Shy' &&
                        (other.movement ?? 'Ground') === 'Ground'
                    );
                    play?.inspectInvention(target, personality, peer?.object);
                }
            });
        }
    }, [scene, visitor, curious, reset, friend?.friends, friend?.bond, friend?.world]);

    return invitation;
}

function favouriteToy(friend: ActiveCompanion) {
    const game = friend.bond.game;
    return game?.world === friend.world.id
        ? friend.world.objects.find((item) =>
            item.id === game.toy && harmless(item) &&
            !friend.friends.some((peer) => peer.world === game.world && peer.object === item.id)
        )?.id
        : undefined;
}

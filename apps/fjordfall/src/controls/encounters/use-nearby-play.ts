import { useEffect } from 'react';

import { meetingPlace } from '../../play/companions/playground-friends.ts';
import { haveMet, type CompanionBond } from '../../world/companion-choice.ts';
import { favouriteExchange } from '../../world/trick-preference.ts';
import { pairDance } from './use-greeting.ts';
import type { Encounter, Meeting } from './use-introductions.ts';

interface NearbyProps extends Encounter {
    readonly welcome: (host: CompanionBond) => Pick<Meeting, 'neighbours' | 'exchange'> | undefined;
    readonly met: React.RefObject<Set<string>>;
}

export function useNearbyPlay({ play, meeting, game, lively, canPlay, show, welcome, met }: NearbyProps) {
    const world = play?.world;
    const visitor = play?.visitor;
    const guest = play?.bond;
    useEffect(() => {
        if (!lively || !play || !guest || !visitor || meeting || game) {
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
            const saved = guest.game;
            const place = world && meetingPlace(saved, world);
            const position = play.solo.current?.walkingView();
            const nearby = place && position && Math.hypot(position.x - place.x, position.z - place.z) <= 2;
            const resident = candidates.find((friend) => available(friend, canPlay));
            if (resident) {
                met.current.add(resident.object);
                if (
                    nearby && resident.object === saved?.peer && !resident.outing &&
                    guest.personality !== 'Shy' && resident.personality !== 'Shy'
                ) {
                    show({
                        guest,
                        resident,
                        visitor,
                        first: false,
                        automatic: true,
                        activity: 'Dance',
                        exchange: {
                            resident: true,
                            trick: favouriteExchange(guest, resident)?.trick ?? pairDance(guest, resident),
                            duet: true
                        }
                    });
                    return;
                }
                const party = resident.house &&
                    (resident.house.left !== 'Empty' || resident.house.right !== 'Empty' || resident.house.mural);
                show({
                    guest,
                    resident,
                    visitor,
                    first: false,
                    automatic: true,
                    activity: party ? 'Party' : undefined,
                    ...party ? welcome(resident) : {}
                });
            }
        }, 750);
        return () => window.clearInterval(timer);
    }, [lively, guest, visitor, world, meeting, game, play?.friends, play?.solo]);
}

function available(friend: CompanionBond, canPlay: Encounter['canPlay']) {
    const { outing } = friend;
    if (!outing) {
        return canPlay(friend);
    }
    return !outing.paused && !('post' in outing) && canPlay(friend, outing);
}

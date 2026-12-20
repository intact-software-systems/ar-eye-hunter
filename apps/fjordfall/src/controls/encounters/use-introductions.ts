import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { meetingPlace } from '../../play/playground-friends.ts';

import { companionReaction, type CompanionGesture } from '../../scene/companion-reaction.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import { companionId, friendPair } from '../../world/bonds/introductions.ts';
import { haveMet, type CompanionBond } from '../../world/companion-choice.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { favouriteExchange, type FavouriteExchange } from '../../world/trick-preference.ts';
import type { usePlayCompanion } from '../session/use-play-companion.ts';
import { useAmbientWildlife } from '../settings/device-settings.tsx';
import type { NeighbourPlay } from './neighbour-game.tsx';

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

export type Visit = 'Dance' | 'Copy' | 'Ride' | 'Party';
interface Meeting {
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

interface GreetingScene {
    readonly scene: FjordScene;
    readonly meeting?: Meeting;
    readonly idea?: string;
}

function useGreeting({ scene, meeting, idea }: GreetingScene, finish: (met: Meeting) => void) {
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
    useEffect(() => {
        if (
            meeting && !meeting.activity && !meeting.exchange && meeting.resident.movement !== 'Fly' &&
            meeting.resident.movement !== 'Swim'
        ) {
            play?.solo.current?.greetNeighbour(
                meeting.resident.object,
                meeting.guest.personality ?? 'Curious',
                meeting.resident.personality ?? 'Curious'
            );
        }
    }, [meeting, play?.solo]);
    const host = meeting?.resident ?? game?.resident;
    useEffect(() => {
        if (host && !host.outing) {
            return play?.solo.current?.pauseForGame(host.object);
        }
    }, [host, play?.solo]);
    useGreeting({ scene, meeting, idea }, (met) => {
        show(undefined);
        met.ride?.land();
        if (met.activity || !lively || !play || (met.automatic && guest !== met.guest) || !canPlay(met.resident)) {
            return;
        }
        const exchange = met.automatic && !met.exchange && favouriteExchange(met.guest, met.resident);
        if (exchange) {
            show({ ...met, exchange });
            return;
        }
        if (idea && met.automatic && met.exchange) {
            return;
        }
        const saved = met.guest.game;
        const favourite = saved?.world === play.world.id && saved.peer === met.resident.object ? saved : undefined;
        const toy = scene.neighbourToy({
            preferred: favourite?.toy,
            flyer: met.guest.movement === 'Fly',
            visitor: met.visitor,
            resident: met.resident.object,
            friends: play.friends.filter((friend) => friend.world === play.world.id).map((friend) => friend.object)
        });
        const shy = met.guest.personality === 'Shy' || met.resident.personality === 'Shy';
        invite({
            ...met,
            favourite,
            origin: met.exchange && play.solo.current?.walkingView(),
            exchange: met.exchange?.trick.name,
            toy,
            shy
        });
    });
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
    const check = useEffectEvent(() => {
        if (meeting?.activity && !canPlay(meeting.resident)) {
            show(undefined);
        }
        if (meeting?.automatic && (guest !== meeting.guest || !lively || !canPlay(meeting.resident))) {
            show(undefined);
        }
        if (game?.origin) {
            const player = play?.solo.current?.walkingView();
            if (!player || Math.hypot(player.x - game.origin.x, player.z - game.origin.z) > 2) {
                stop();
                return;
            }
        }
        if (game && (!lively || (game.exchange && guest !== game.guest) || !canPlay(game.resident))) {
            stop();
        }
    });
    useEffect(() => {
        if (game || meeting?.automatic || meeting?.activity) {
            check();
            const timer = window.setInterval(check, 200);
            return () => window.clearInterval(timer);
        }
    }, [game, lively, meeting]);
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
            const resident = candidates.find((friend) => {
                const { outing } = friend;
                if (!outing) {
                    return canPlay(friend);
                }
                return !outing.paused && !('post' in outing) && canPlay(friend, outing);
            });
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

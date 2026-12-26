import { useEffect, useEffectEvent } from 'react';

import type { FjordScene } from '../../scene/fjord-scene.ts';
import { favouriteExchange } from '../../world/trick-preference.ts';
import type { NeighbourPlay } from './neighbour-game.tsx';
import { useGreeting } from './use-greeting.ts';
import type { Encounter } from './use-introductions.ts';

interface VisitProps extends Encounter {
    readonly scene: FjordScene;
    readonly idea: string | undefined;
    readonly invite: (game: NeighbourPlay) => void;
    readonly stop: () => void;
}

export function useVisit(props: VisitProps) {
    const { scene, idea, play, meeting, game, canPlay, show, invite, lively } = props;
    const guest = play?.bond;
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

    useVisitRange(props);
}

function useVisitRange({ meeting, game, play, show, stop, lively, canPlay }: VisitProps) {
    const guest = play?.bond;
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
}

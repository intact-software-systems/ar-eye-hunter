import { House } from 'lucide-react';
import { useEffect, useEffectEvent } from 'react';

import { RoomDeparture } from '../../multiplayer/room-copy-actions.tsx';
import type { Studio } from '../../world/studio.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { listenForWorkspaceBack } from './dialog-back.ts';
import './home-button.css';

interface HomeButtonProps {
    readonly studio: Studio;
    readonly home: () => void;
    readonly input?: PlayerInput;
}

export function HomeButton({ studio, home, input }: HomeButtonProps) {
    function goHome() {
        input?.clear();
        if (studio.snapshot().testing) {
            studio.finishTest(false);
        }
        home();
    }
    const leavePlay = useEffectEvent(goHome);
    const playing = !!input && !studio.room;
    useEffect(() => {
        if (playing) {
            return listenForWorkspaceBack(studio, leavePlay);
        }
    }, [playing, studio]);
    const label = (
        <>
            <House />Home
        </>
    );
    if (studio.room) {
        return (
            <RoomDeparture studio={studio} room={studio.room} input={input} home={home}>
                {label}
            </RoomDeparture>
        );
    }
    return <button className="go-home" aria-label="Home screen" onClick={goHome}>{label}</button>;
}

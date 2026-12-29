import { SeatControls, type SeatingProps } from '@shared-react/room-event/seat-controls.tsx';

import { activityNames, isNightCourt } from '../night-activities.ts';

export function EveningSeating({ view, ...actions }: Omit<SeatingProps, 'activityNames' | 'fallback' | 'playing'>) {
    const courts = view.courts.filter(({ activity, capacity }) => isNightCourt(activity, capacity));
    const standalone = courts.some(({ activity }) => activity === 'hearts') &&
        !courts.some(({ activity }) => activity === 'trivia');
    return (
        <>
            {standalone && <StandaloneTrivia />}
            <SeatControls
                {...actions}
                view={{ ...view, courts }}
                activityNames={activityNames}
                fallback="Game"
                playing
            />
        </>
    );
}

function StandaloneTrivia() {
    const party = URL.parse(import.meta.env.VITE_GAME_NIGHT_PARTY_URL);
    return (
        <p>
            No six-seat Trivia table this evening. {party && (party.protocol === 'https:' || party.protocol === 'http:')
                ? <a href={party.origin} target="_blank" rel="noreferrer">Play standalone Trivia</a>
                : 'Open Party separately to play standalone Trivia.'}
        </p>
    );
}

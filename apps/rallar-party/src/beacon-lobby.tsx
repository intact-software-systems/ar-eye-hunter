import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';

import { beaconAliases } from '../beacon-protocol.ts';
import type { BeaconCourse } from '../public-description.ts';
import type { BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconWarmup } from './beacon-input.tsx';
import { beaconText } from './beacon-language.ts';

/** Who is in the room, as this page sees it. */
export interface BeaconRoomPeople {
    /** The present players in the order in which a start seats them. */
    readonly playerIds: readonly string[];
    readonly ownId: string | undefined;
    readonly isWatching: boolean;
}

interface BeaconLobbyProps extends Pick<RoomMatch, 'view' | 'start'> {
    readonly people: BeaconRoomPeople;
    readonly course: BeaconCourse;
    readonly isCourt: boolean;
    readonly language: BeaconLanguage;
}

/** Before a race: who is here, the warm-up and the start. */
export function BeaconLobby({ view, start, people, course, isCourt, language }: BeaconLobbyProps) {
    const text = beaconText[language];
    const { playerIds, ownId, isWatching } = people;
    return (
        <>
            <p>{isCourt ? text.court : text.private}</p>
            <p>{text.rules}</p>
            <h2>{text.players} · {playerIds.length.toLocaleString(language)}</h2>
            <ul>
                {playerIds.map((id, index) => (
                    <li key={id}>{beaconAliases[index]} {id === ownId && <span>{text.you}</span>}</li>
                ))}
            </ul>
            <p aria-live="polite">{toLobbyStatus(view, language)}</p>
            {view.refusal && view.status === 'waiting-for-start' && <p role="alert">{text.startFailed}</p>}
            {isWatching
                ? <p>{text.watching}</p>
                : <button className="confirm" disabled={!view.canStart} onClick={start}>{text.start}</button>}
            {!isWatching && <BeaconWarmup course={course} language={language} />}
        </>
    );
}

function toLobbyStatus({ status }: RoomMatch['view'], language: BeaconLanguage): string {
    const text = beaconText[language];
    if (status === 'opening') {
        return text.opening;
    }
    return status === 'waiting-for-players' ? text.needPlayers : text.anyoneStarts;
}

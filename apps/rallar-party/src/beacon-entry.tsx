import { useState } from 'react';

import { InvitationPreview } from '@shared-react/temporary-game/game-invitations.tsx';
import { GameMessagesContext } from '@shared-react/temporary-game/game-messages.ts';
import { gameTranslations } from '@shared-react/temporary-game/game-translations.ts';
import { readTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import {
    readSavedRoom,
    SeatedGame,
    useTemporaryGameNavigation
} from '@shared-react/temporary-game/temporary-game.tsx';
import { useInvitationProblem } from '@shared-react/temporary-game/use-invitation-problem.ts';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import { beaconRoomName } from '../beacon-protocol.ts';
import {
    beaconCourses,
    beaconDescription,
    beaconScope,
    courseNames,
    isBeaconCourse,
    type BeaconCourse
} from '../public-description.ts';
import { languages, type BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconWarmup } from './beacon-input.tsx';
import { beaconText, useBeaconLanguage } from './beacon-language.ts';
import { BeaconSeat } from './beacon-seat.tsx';
import './beacon.css';

const court = location.search ? undefined : readTemporaryGameCourt();

export default function BeaconEntry() {
    const { language, choose, loading, failed } = useBeaconLanguage();
    const text = beaconText[language];
    return (
        <GameMessagesContext.Provider value={gameTranslations[language]}>
            <div className="beacon" lang={language}>
                <label className="beacon-language">
                    {text.language}
                    <select disabled={loading} value={language} onChange={(event) => choose(event.target.value)}>
                        {Object.entries(languages).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
                    </select>
                </label>
                {failed && <p role="status">{text.storage}</p>}
                <GuestRace language={language} />
            </div>
        </GameMessagesContext.Provider>
    );
}

function GuestRace({ language }: { readonly language: BeaconLanguage; }) {
    const { entry, setEntry, link, setLink } = useTemporaryGameNavigation(() => {
        if (court === null || location.hash) {
            return;
        }
        return court ?? (new URLSearchParams(location.search).size === 1 ? readSavedRoom(beaconScope) : undefined);
    });
    const [problem, setProblem] = useInvitationProblem(entry, beaconScope, setLink);
    if (court === null || !entry && location.search) {
        return <p role="alert">{beaconText[language].invalid}</p>;
    }
    if (entry) {
        return (
            <SeatedGame entry={entry} scope={beaconScope}>
                {(seat) => <BeaconSeat seat={seat} language={language} />}
            </SeatedGame>
        );
    }

    return (
        <RaceInvitation
            language={language}
            link={link}
            problem={problem}
            update={(value) => {
                setLink(value);
                setProblem(undefined);
            }}
            join={(invitation) => invitation ? setEntry(invitation) : setProblem('join')}
            host={(course) =>
                setEntry({ kind: 'host', capacity: beaconDescription.capacity, displayName: beaconRoomName(course) })}
        />
    );
}

function formatBeaconName(name: string) {
    const course = beaconCourses.find((candidate) => beaconRoomName(candidate) === name);
    return course ? 'Beacon Dash · ' + courseNames[course] : name;
}

interface RaceInvitationProps {
    readonly language: BeaconLanguage;
    readonly link: string;
    readonly problem: string | undefined;
    update(link: string): void;
    join(invitation: ReturnType<typeof readTemporaryGameLink>): void;
    host(course: BeaconCourse): void;
}

function RaceInvitation({ language, link, problem, update, join, host }: RaceInvitationProps) {
    const text = beaconText[language];
    const [course, setCourse] = useState<BeaconCourse>('en');
    const invitation = readTemporaryGameLink(link, location.href, beaconScope);
    return (
        <main>
            <img className="beacon-coast" src="/beacon-dash.svg" alt="" />
            <h1>Beacon Dash</h1>
            <strong>{text.private}</strong>
            <p>{text.objective}</p>
            <p>{text.rules}</p>
            {!invitation && (
                <HostCourse
                    language={language}
                    course={course}
                    setCourse={setCourse}
                    host={() => host(course)}
                />
            )}
            <div className="guest-invitation">
                <label>
                    {text.invitation}
                    <input
                        type="url"
                        autoComplete="off"
                        value={link}
                        onChange={(event) => {
                            update(event.target.value);
                        }}
                    />
                </label>
                {invitation && <InvitationPreview key={link} invitation={invitation} formatName={formatBeaconName} />}
                <button onClick={() => join(invitation)}>
                    {invitation?.kind === 'watch' ? text.watch : text.join}
                </button>
                {problem && <p role="alert">{text.invalid}</p>}
            </div>
            {!invitation && <BeaconWarmup key={course} course={course} language={language} />}
        </main>
    );
}

interface HostCourseProps {
    readonly language: BeaconLanguage;
    readonly course: BeaconCourse;
    setCourse(course: BeaconCourse): void;
    host(): void;
}
function HostCourse({ language, course, setCourse, host }: HostCourseProps) {
    const text = beaconText[language];
    return (
        <>
            <label>
                {text.course}
                <select
                    value={course}
                    onChange={(event) => {
                        const value = event.target.value;
                        if (isBeaconCourse(value)) {
                            setCourse(value);
                        }
                    }}
                >
                    {beaconCourses.map((id) => <option key={id} value={id}>{courseNames[id]}</option>)}
                </select>
            </label>
            <button
                className="confirm"
                onClick={host}
            >
                {text.host}
            </button>
        </>
    );
}

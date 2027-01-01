import { useState } from 'react';

import { InvitationPreview } from '@shared-react/temporary-game/game-invitations.tsx';
import { GameMessagesContext } from '@shared-react/temporary-game/game-messages.ts';
import { gameTranslations } from '@shared-react/temporary-game/game-translations.ts';
import { PublicGameViewer } from '@shared-react/temporary-game/public-game-viewer.tsx';
import { hasPublicGameLink, readTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import {
    GameSession,
    readSavedRoom,
    useTemporaryGameNavigation
} from '@shared-react/temporary-game/temporary-game.tsx';
import { useInvitationProblem } from '@shared-react/temporary-game/use-invitation-problem.ts';
import { readTemporaryGameCourt } from '@shared-web/game/temporary-game-seat.ts';

import { beaconCourses, courseNames, isBeaconCourse, type BeaconCourse } from '../beacon-course.ts';
import {
    beaconCapacity,
    beaconRoomName,
    beaconScope,
    decodeBeaconView,
    receivedBeaconAction
} from '../beacon-protocol.ts';
import { languages, type BeaconLanguage } from './beacon-catalogue.ts';
import { BeaconWarmup } from './beacon-input.tsx';
import { beaconText, useBeaconLanguage } from './beacon-language.ts';
import { BeaconGame, BeaconPublic } from './beacon-race.tsx';
import './beacon.css';

const publicLink = hasPublicGameLink(location.search);
const court = publicLink || location.search ? undefined : readTemporaryGameCourt();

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
                {publicLink
                    ? (
                        <PublicGameViewer
                            scope={beaconScope}
                            renderPublic={(view) => <BeaconPublic view={view} language={language} />}
                        />
                    )
                    : <PrivateRace language={language} />}
            </div>
        </GameMessagesContext.Provider>
    );
}

function PrivateRace({ language }: { readonly language: BeaconLanguage; }) {
    const { entry, setEntry, link, setLink } = useTemporaryGameNavigation(() => {
        if (court === null || location.hash) {
            return;
        }
        return court ?? (new URLSearchParams(location.search).size === 1 ? readSavedRoom(beaconScope) : undefined);
    });
    const [problem, setProblem] = useInvitationProblem(entry, beaconScope, setLink);
    const text = beaconText[language];
    if (court === null || !entry && location.search) {
        return <p role="alert">{text.invalid}</p>;
    }
    if (entry) {
        return (
            <GameSession
                entry={entry}
                scope={beaconScope}
                capacity={beaconCapacity}
                hostLabel={text.host}
                gameTitle="Beacon Dash"
                decodeView={decodeBeaconView}
                received={receivedBeaconAction}
                renderPublic={(view) => <BeaconPublic view={view} language={language} />}
            >
                {(play) => <BeaconGame {...play} language={language} />}
            </GameSession>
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
            host={(course) => setEntry({ kind: 'host', capacity: beaconCapacity, displayName: beaconRoomName(course) })}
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
                {invitation && (
                    <InvitationPreview key={link} invitation={invitation} formatName={formatBeaconName} publication />
                )}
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

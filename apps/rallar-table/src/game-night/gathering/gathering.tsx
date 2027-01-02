import { useEffect, useState } from 'react';

import { NearbySearch } from '@shared-react/room-nearby/nearby-search.tsx';
import '@shared-react/room-nearby/nearby.css';
import { rallar, type RallarRoomMember } from '@shared-web/browser/rallar.ts';
import type { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { toParticipantCode } from '@shared/api/room-events/to-participant-code.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { rememberApprovedTable } from '../../private/remember-approved-table.ts';
import { readPairingSecret, readPartyInvitation } from '../../read-invitation.ts';
import { GameNightShare } from '../../table-invitation.tsx';
import { TableNearbyHost } from '../../table-nearby-host.tsx';
import { scope } from '../../table-participants.ts';
import { setupTableGuest, stopGameNight } from '../event.ts';
import { saveApprovedVisit } from '../game-night-admission.ts';
import { gameNightNavigation } from '../game-night-navigation.ts';
import { forgetRoomVisit, useRoomVisits } from '../game-night-visits.ts';
import { tableRollout } from '../table-rollout.ts';
import { PartyEntry } from './party-entry.tsx';
import { PartyInvitation } from './party-invitation.tsx';
import { openParty, type PartyRoom } from './party-room.ts';
import '../lobby.css';

interface OpenRoom {
    /** Opens the Game Night, or the private table, that navigation remembers. */
    openNight(): void;
    openTable(): void;
}

interface GatheringProps extends OpenRoom {
    readonly action: 'host' | 'find' | 'resume' | 'link';
    readonly value: string;
    readonly pairingSecret?: string;
}

function back() {
    gameNightNavigation.returnToLibrary(false);
}

export function PairParty({ link, ...openRoom }: OpenRoom & { readonly link: string; }) {
    const parties = useRoomVisits(tableRollout.parties, 'party');
    const [chosen, choose] = useState<string>();
    const secret = readPairingSecret(link);
    const groupId = chosen ?? (parties.length === 1 ? parties[0] : undefined);
    if (secret && groupId) {
        return <Gathering action="resume" value={groupId} pairingSecret={secret} {...openRoom} />;
    }
    return (
        <main className="page lobby night">
            <button className="back" onClick={back}>Back to library</button>
            <h1>Connect your party</h1>
            {!secret ? <p role="alert">Invalid pairing link.</p> : (
                <>
                    <p>Open this link on the phone hosting your party.</p>
                    {parties.map((id, index) => (
                        <button key={id} onClick={() => choose(id)}>Review party {index + 1}</button>
                    ))}
                </>
            )}
        </main>
    );
}

function usePartyRoom({ action, value }: GatheringProps) {
    const [ready, setReady] = useState(false);
    const [room, setRoom] = useState<PartyRoom>();
    const [error, setError] = useState('');
    const [controller] = useState(() => new AbortController());
    const { signal } = controller;
    function show(party: PartyRoom) {
        if (signal.aborted) {
            return;
        }
        gameNightNavigation.openParty(party.roomRef.groupId);
        setRoom(party);
    }
    useEffect(() => {
        async function start() {
            if (action === 'find') {
                gameNightNavigation.findNearby();
            }
            await setupTableGuest(signal);
            signal.throwIfAborted();
            if (action === 'resume') {
                if (!validateRallarRouteId(value).ok) {
                    throw new Error('Invalid party address.');
                }
                show(await openParty({ ...scope, groupId: value }, null, signal));
            }
            if (!signal.aborted) {
                setReady(true);
            }
        }
        void start().catch((error) => {
            if (!signal.aborted) {
                setError(toError(error).message);
            }
        });
        return () => {
            controller.abort();
            stopGameNight();
        };
    }, [action, value, controller, signal]);

    return { ready, room, error, signal, show };
}

export function Gathering(props: GatheringProps) {
    const { action, value, pairingSecret, openNight, openTable } = props;
    const { ready, room, error, signal, show } = usePartyRoom(props);
    const invitation = action === 'link' ? readPartyInvitation(value) : null;
    async function admitted(visit: NearbyAdmission.Visit, displayName: string, signal: AbortSignal) {
        if (visit.kind === 'event') {
            await saveApprovedVisit(visit.roomRef, displayName, signal);
            openNight();
        }
        else if (await rememberApprovedTable(visit.roomRef, signal)) {
            openTable();
        }
        else {
            show(await openParty(visit.roomRef, null, signal));
        }
    }

    const allowed = action === 'find' ? tableRollout.nearby : tableRollout.parties;
    if (action === 'find' && ready && !room) {
        return (
            <main className="page lobby night">
                <NearbySearch
                    scope={scope}
                    subject="table"
                    subjects="tables"
                    onAdmitted={admitted}
                    onClose={back}
                />
            </main>
        );
    }
    return (
        <main className="page lobby night">
            <button className="back" onClick={back}>Back to library</button>
            {!allowed && <p role="alert">This gathering option is disabled on this site.</p>}
            {error && <p role="alert">{error}</p>}
            {error && action === 'resume' && (
                <button
                    onClick={async () => {
                        await forgetRoomVisit('party', value);
                        back();
                    }}
                >
                    Forget shortcut
                </button>
            )}
            {allowed && !error && !ready && <p role="status">Opening party…</p>}
            {allowed && ready && !room && (invitation === undefined
                ? <p role="alert">Invalid party invitation.</p>
                : <PartyEntry invitation={invitation} signal={signal} show={show} />)}
            {room && <Party room={room} pairingSecret={pairingSecret} openNight={openNight} />}
        </main>
    );
}

function Party(
    { room, pairingSecret, openNight }: {
        readonly room: PartyRoom;
        readonly pairingSecret: string | undefined;
        openNight(): void;
    }
) {
    const [members, setMembers] = useState<readonly RallarRoomMember[]>([]);
    useEffect(() =>
        rallar.rooms.onChange((state) => {
            if (state.currentRoomId === room.roomRef.groupId) {
                setMembers(state.members.filter((member) => member.status === 'active'));
            }
        }), [room]);
    const host = members.some((member) => member.isOwner && member.principalId === room.principalId);
    return (
        <>
            <h1>{room.title}</h1>
            <h2>Party · {members.length}</h2>
            <ul aria-label="Party members">
                {members.map((member) => (
                    <li key={member.principalId}>
                        {member.principalId === room.principalId ? 'You' : member.displayName ?? 'Guest'}{' '}
                        {toParticipantCode(member.principalId)}
                        {member.isOwner ? ' · Host' : ''}
                    </li>
                ))}
            </ul>
            {tableRollout.parties && (
                <PartyInvitation
                    source={room.roomRef}
                    host={host}
                    pairingSecret={pairingSecret}
                    openNight={openNight}
                />
            )}
            {host && <TableNearbyHost roomRef={room.roomRef} subject="party" />}
            {host && room.link && <GameNightShare link={room.link} label="Party link" />}
        </>
    );
}

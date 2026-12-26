import { rallar, type RallarRoomMember } from '@shared-web/browser/rallar.ts';
import type { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { useEffect, useState, type SubmitEvent } from 'react';

import { readPairingSecret, readPartyInvitation } from '../../read-invitation.ts';
import { GameNightShare } from '../../table-invitation.tsx';
import { scope } from '../../table-participants.ts';
import { setupTableGuest, stopGameNight } from '../event.ts';
import { saveApprovedVisit } from '../game-night-admission.ts';
import { gameNightNavigation } from '../game-night-navigation.ts';
import { forgetPartyVisit, useRoomVisits } from '../game-night-visits.ts';
import { NearbyHost } from '../nearby/nearby-host.tsx';
import { NearbySearch } from '../nearby/nearby-search.tsx';
import { tableRollout } from '../table-rollout.ts';
import { toParticipantCode } from '../to-participant-code.ts';
import { PartyInvitation } from './party-invitation.tsx';
import { createParty, openParty, type PartyRoom } from './party-room.ts';
import '../lobby.css';

interface GatheringProps {
    readonly action: 'host' | 'find' | 'resume' | 'link';
    readonly value: string;
    readonly pairingSecret?: string;
    openNight(): void;
}

function back() {
    gameNightNavigation.returnToLibrary(false);
}

export function PairParty({ link, openNight }: { link: string; openNight(): void; }) {
    const parties = useRoomVisits(tableRollout.parties, 'party');
    const [chosen, choose] = useState<string>();
    const secret = readPairingSecret(link);
    const groupId = chosen ?? (parties.length === 1 ? parties[0] : undefined);
    if (secret && groupId) {
        return <Gathering action="resume" value={groupId} pairingSecret={secret} openNight={openNight} />;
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

export function Gathering({ action, value, openNight, pairingSecret }: GatheringProps) {
    const [ready, setReady] = useState(false);
    const [room, setRoom] = useState<PartyRoom>();
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [controller] = useState(() => new AbortController());
    const { signal } = controller;
    function show(party: PartyRoom) {
        if (signal.aborted) {
            return;
        }
        history.replaceState({}, '', '?party=' + encodeURIComponent(party.roomRef.groupId));
        setRoom(party);
    }
    useEffect(() => {
        async function start() {
            if (action === 'find') {
                history.replaceState({}, '', '?find');
            }
            await setupTableGuest(signal);
            signal.throwIfAborted();
            if (action === 'resume') {
                if (!validateRallarRouteId(value).ok) {
                    throw new Error('Invalid party address.');
                }
                show(await openParty({ ...scope, groupId: value }, null, signal));
            }
            if (action === 'link' && !readPartyInvitation(value)) {
                throw new Error('Invalid party invitation.');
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

    async function admitted(visit: NearbyAdmission.Visit, displayName: string, signal: AbortSignal) {
        if (visit.kind === 'event') {
            await saveApprovedVisit(visit.roomRef, displayName, signal);
            openNight();
        }
        else {
            show(await openParty(visit.roomRef, null, signal));
        }
    }

    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) {
            return;
        }
        const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
        if (action === 'host' && !isRoomGuestDisplayName(name)) {
            setError('Choose a party name of up to 64 characters.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            const invite = action === 'link' ? readPartyInvitation(value) : null;
            if (invite === undefined) {
                throw new Error('Invalid party invitation.');
            }
            const ref = invite?.lobby ?? await createParty(name, signal);
            show(await openParty(ref, invite, signal));
        }
        catch (error) {
            if (!signal.aborted) {
                setError(toError(error).message);
            }
        }
        finally {
            if (!signal.aborted) {
                setBusy(false);
            }
        }
    }
    const allowed = action === 'find' ? tableRollout.nearby : tableRollout.parties;
    if (action === 'find' && ready && !room) {
        return (
            <main className="page lobby night">
                <NearbySearch onAdmitted={admitted} onClose={back} />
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
                        await forgetPartyVisit(value);
                        back();
                    }}
                >
                    Forget shortcut
                </button>
            )}
            {allowed && !error && !ready && <p role="status">Opening party…</p>}
            {allowed && ready && !room && (
                <form onSubmit={submit}>
                    <h1>{action === 'host' ? 'Host party' : 'Join party'}</h1>
                    {action === 'host' && (
                        <label>
                            Party name<input required name="name" maxLength={64} />
                        </label>
                    )}
                    <button className="primary" disabled={busy}>
                        {action === 'host' ? 'Create party' : 'Join party'}
                    </button>
                </form>
            )}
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
            {host && <NearbyHost roomRef={room.roomRef} />}
            {host && room.link && <GameNightShare link={room.link} label="Party link" />}
        </>
    );
}

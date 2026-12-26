import { rallar } from '@shared-web/browser/rallar.ts';
import { EventInvitations } from '@shared-web/browser/rooms/events/event-invitations.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { useEffect, useState } from 'react';
import { toPairingLink } from '../../read-invitation.ts';
import { InvitationQr } from '../../table-invitation.tsx';
import { readAdmission, saveApprovedVisit } from '../game-night-admission.ts';
import { gameNightNavigation } from '../game-night-navigation.ts';
import { nightGames, readNightTitle } from '../round.ts';
import './party-invitation.css';

interface PartyScreen {
    readonly source: GroupRef;
    readonly host: boolean;
    readonly pairingSecret: string | undefined;
    openNight(): void;
}

interface OrganizerScreen {
    readonly source: GroupRef;
    readonly lobby: GroupRef;
}

export function PartyInvitation(screen: PartyScreen | OrganizerScreen) {
    const [resource] = useState(() => new EventInvitations(rallar, screen.source));
    const [state, setState] = useState(() => resource.getState());
    useEffect(() => {
        const unsubscribe = resource.onChange(setState);
        void resource.start();
        return () => {
            unsubscribe();
            resource.stop();
        };
    }, [resource]);
    const { view, busy, error, retryPending } = state;
    const inactive = !view || view.status === 'declined' || view.status === 'revoked';
    return (
        <section className="party-invitation" aria-label="Party invitation">
            {error && <p role="alert">{error}</p>}
            {retryPending && <button disabled={busy} onClick={() => void resource.retry()}>Retry invitation</button>}
            <fieldset disabled={busy || retryPending}>
                {inactive && view && <p role="status">Invitation {view.status}.</p>}
                {inactive && <StartInvitation screen={screen} resource={resource} />}
                {!inactive && <Decision view={view} resource={resource} />}
                {!inactive && view.status === 'accepted' && 'openNight' in screen &&
                    <JoinNight key={view.invitationId} view={view} resource={resource} openNight={screen.openNight} />}
                {(view || error) && <button onClick={() => void resource.refresh()}>Refresh invitation</button>}
            </fieldset>
        </section>
    );
}

function StartInvitation({ screen, resource }: { screen: PartyScreen | OrganizerScreen; resource: EventInvitations; }) {
    if ('lobby' in screen) {
        return <button onClick={() => void resource.open(screen.lobby)}>Invite another party</button>;
    }
    const { pairingSecret, host, source, openNight } = screen;
    if (!host) {
        return pairingSecret ? <p>Only the host can offer this party.</p> : null;
    }
    if (pairingSecret) {
        return (
            <>
                <p>Offer this party to the other host. Compare your matching codes before accepting.</p>
                <button className="primary" onClick={() => void resource.act({ action: 'offer', pairingSecret })}>
                    Offer party
                </button>
            </>
        );
    }
    return (
        <button
            className="primary"
            onClick={() => {
                gameNightNavigation.hostFromParty(source.groupId);
                openNight();
            }}
        >
            Host Game Night
        </button>
    );
}

interface InvitationProps {
    readonly resource: EventInvitations;
    readonly view: EventInvitationView;
}

function Decision({ resource, view }: InvitationProps) {
    const { status, side, leader, matchingCode, invitationId, available, placesNeeded } = view;
    const sender = leader && side === 'sender';
    const link = resource.pairingSecret && toPairingLink(resource.pairingSecret);
    const title = readNightTitle(view.title);
    return (
        <>
            <h2>{title ? nightGames[title.game] + ' · ' + title.host : view.title}</h2>
            {view.counterpart && (
                <p>
                    Other party · <bdi>{view.counterpart}</bdi>
                </p>
            )}
            {link && (
                <>
                    <p>Share privately with one party host. Compare the code with them before you confirm.</p>
                    <InvitationQr link={link} />
                    <label>
                        Pairing link<input readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
                    </label>
                </>
            )}
            {matchingCode && status === 'offered' && (
                <p>
                    Matching code <code aria-label="Matching code">{matchingCode}</code>
                </p>
            )}
            {matchingCode && status === 'offered' && sender && (
                <button onClick={() => void resource.act({ action: 'confirm', invitationId, matchingCode })}>
                    Confirm invitation
                </button>
            )}
            {status === 'offered' && !sender && <p role="status">Waiting for the organizer to confirm.</p>}
            {available !== null && (
                <p>{available} {available === 1 ? 'place' : 'places'} available. Places are not reserved.</p>
            )}
            {available !== null && placesNeeded > available && (
                <p role="alert">There may not be space for both parties.</p>
            )}
            {status === 'pending' && (sender ? <p>Waiting for the other host.</p> : (
                <>
                    <p>Everyone chooses whether to play. Your party stays together.</p>
                    <button className="primary" onClick={() => void resource.act({ action: 'accept', invitationId })}>
                        Accept invitation
                    </button>
                    <button onClick={() => void resource.act({ action: 'decline', invitationId })}>
                        Decline invitation
                    </button>
                </>
            ))}
            {status === 'accepted' && <p role="status">Invitation accepted.</p>}
            {sender && (
                <button onClick={() => void resource.act({ action: 'revoke', invitationId })}>Revoke invitation</button>
            )}
        </>
    );
}

function JoinNight({ resource, view, openNight }: InvitationProps & { openNight(): void; }) {
    const [name, setName] = useState('');
    const [staying, stay] = useState(false);
    const [error, setError] = useState('');
    const [lifetime] = useState(() => new AbortController());
    useEffect(() => () => lifetime.abort(), [lifetime]);
    const { invitationId, lobby, admitted } = view;
    async function enter() {
        const { signal } = lifetime;
        const displayName = name.trim();
        setError('');
        if (!admitted && !isRoomGuestDisplayName(displayName)) {
            setError('Enter a player name.');
            return;
        }
        try {
            const guest = new GuestEventTransfer(lobby);
            if (!await guest.savedAccess()) {
                await resource.act({
                    action: 'claim',
                    lobby,
                    invitationId,
                    displayName: admitted ? null : displayName
                });
                if (resource.getState().error || signal.aborted) {
                    return;
                }
            }
            const saved = await readAdmission(lobby);
            signal.throwIfAborted();
            if (!saved || saved.pendingRequestId) {
                await saveApprovedVisit(lobby, displayName || 'Guest', signal);
            }
            else {
                gameNightNavigation.activate(lobby.groupId);
            }
            signal.throwIfAborted();
            openNight();
        }
        catch {
            if (!signal.aborted) {
                setError('Could not open Game Night. Try again.');
            }
        }
    }
    return (
        <>
            {error && <p role="alert">{error}</p>}
            {!admitted && (
                <label>
                    Player name<input maxLength={64} value={name} onChange={(event) => setName(event.target.value)} />
                </label>
            )}
            <button className="primary" onClick={() => void enter()}>
                {admitted ? 'Resume Game Night' : 'Join Game Night'}
            </button>
            {!admitted && (staying
                ? <p>You can join later while the invitation is open.</p>
                : <button onClick={() => stay(true)}>Stay in party</button>)}
        </>
    );
}

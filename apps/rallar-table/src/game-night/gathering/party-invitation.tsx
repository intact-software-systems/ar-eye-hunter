import { useEffect, useState } from 'react';

import { EventMatchmakingPanel } from '@shared-react/matchmaking-panel.tsx';
import { EventMatchmaking } from '@shared-web/browser/matchmaking/event-matchmaking.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { EventInvitations } from '@shared-web/browser/rooms/events/event-invitations.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';

import { toPairingLink } from '../../read-invitation.ts';
import { InvitationQr } from '../../table-invitation.tsx';
import { gameNightNavigation } from '../game-night-navigation.ts';
import { nightGames, readNightTitle } from '../round.ts';
import { matchedNight, supportsNightActivity } from '../table-layout.ts';
import { tableRollout } from '../table-rollout.ts';
import { JoinNight } from './join-night.tsx';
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
    readonly opposing: boolean;
}

export function PartyInvitation(screen: PartyScreen | OrganizerScreen) {
    const [resource] = useState(() => new EventInvitations(rallar, screen.source));
    const [state, setState] = useState(() => resource.getState());
    const [pairingSecret, setPairingSecret] = useState('pairingSecret' in screen ? screen.pairingSecret : undefined);
    useEffect(() => {
        const unsubscribe = resource.onChange((next) => {
            if (next.view?.side === 'recipient' && next.view.status === 'offered') {
                setPairingSecret(undefined);
            }
            setState(next);
        });
        void resource.start();
        return () => {
            unsubscribe();
            resource.stop();
        };
    }, [resource]);
    const { busy, error, retryPending } = state;
    const inactive = !state.view || state.view.status === 'declined' || state.view.status === 'revoked';
    const view = 'lobby' in screen && state.view && !isSameGroupRef(state.view.lobby, screen.lobby)
        ? null
        : state.view;
    const playable = supportsNightActivity(view?.matchedActivity);
    return (
        <section className="party-invitation" aria-label="Party invitation">
            {error && <p role="alert">{error}</p>}
            {retryPending && <button disabled={busy} onClick={() => void resource.retry()}>Retry invitation</button>}
            <fieldset disabled={busy || retryPending}>
                {inactive && view && <p role="status">Invitation {view.status}.</p>}
                {inactive && <StartInvitation screen={screen} resource={resource} pairingSecret={pairingSecret} />}
                {!inactive && view && <Decision view={view} resource={resource} playable={playable} />}
                {view && playable && view.status === 'accepted' && 'openNight' in screen &&
                    <JoinNight key={view.invitationId} view={view} resource={resource} openNight={screen.openNight} />}
                {(view || error) && <button onClick={() => void resource.refresh()}>Refresh invitation</button>}
            </fieldset>
        </section>
    );
}

function StartInvitation({ screen, resource, pairingSecret }: {
    screen: PartyScreen | OrganizerScreen;
    resource: EventInvitations;
    pairingSecret: string | undefined;
}) {
    if ('lobby' in screen) {
        return screen.opposing
            ? null
            : <button onClick={() => void resource.open(screen.lobby)}>Invite another party</button>;
    }
    const { host, source, openNight } = screen;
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
        <>
            {tableRollout.matchmaking && <FindOpponents key={source.groupId} source={source} openNight={openNight} />}
            <button
                className="primary"
                onClick={() => {
                    gameNightNavigation.hostFromParty(source.groupId);
                    openNight();
                }}
            >
                Host Game Night
            </button>
        </>
    );
}

function FindOpponents({ source, openNight }: Pick<PartyScreen, 'source' | 'openNight'>) {
    const [owner] = useState(() => new EventMatchmaking(rallar, source));
    return (
        <div>
            <p>Checkers · Two tables · Play someone from the other party.</p>
            <EventMatchmakingPanel
                owner={owner}
                activity={matchedNight.game}
                hostLabel="Host matched Game Night"
                onHost={({ searchId, expiresAtEpochMs }) => {
                    if (searchId && expiresAtEpochMs !== null) {
                        gameNightNavigation.hostFromParty({ source, searchId, expiresAtEpochMs });
                        openNight();
                    }
                }}
            />
        </div>
    );
}

interface InvitationProps {
    readonly resource: EventInvitations;
    readonly view: EventInvitationView;
    readonly playable: boolean;
}

function invitationHeading(view: EventInvitationView) {
    if (view.matchedActivity !== undefined) {
        return nightGames[matchedNight.game];
    }
    const title = readNightTitle(view.title);
    return title ? nightGames[title.game] + ' · ' + title.host : view.title;
}

function Decision({ resource, view, playable }: InvitationProps) {
    const { status, side, leader, matchingCode, invitationId, available, placesNeeded } = view;
    const sender = leader && side === 'sender';
    const link = resource.pairingSecret && toPairingLink(resource.pairingSecret);
    return (
        <>
            <h2>{playable ? invitationHeading(view) : 'Unsupported activity'}</h2>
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
                <>
                    <p>
                        Matching code <code aria-label="Matching code">{matchingCode}</code>
                    </p>
                    {sender && (
                        <button onClick={() => void resource.act({ action: 'confirm', invitationId, matchingCode })}>
                            Confirm invitation
                        </button>
                    )}
                </>
            )}
            {available !== null && (
                <p>{available} {available === 1 ? 'place' : 'places'} available. Places are not reserved.</p>
            )}
            {available !== null && placesNeeded > available && (
                <p role="alert">There may not be space for both parties.</p>
            )}
            {status === 'pending' && sender && <p>Waiting for the other host.</p>}
            {leader && side === 'recipient' && (
                <RecipientDecision
                    view={view}
                    resource={resource}
                    playable={playable}
                />
            )}
            {status === 'accepted' && <p role="status">Invitation accepted.</p>}
            {sender && (
                <button onClick={() => void resource.act({ action: 'revoke', invitationId })}>Revoke invitation</button>
            )}
        </>
    );
}

function RecipientDecision({ resource, view, playable }: InvitationProps) {
    const { status, invitationId } = view;
    if (status !== 'offered' && status !== 'pending') {
        return null;
    }
    return (
        <>
            {status === 'offered' && <p role="status">Waiting for the organizer to confirm.</p>}
            {playable && status === 'pending' && (
                <>
                    <p>Everyone chooses whether to play. Your party stays together.</p>
                    <button className="primary" onClick={() => void resource.act({ action: 'accept', invitationId })}>
                        Accept invitation
                    </button>
                </>
            )}
            <button onClick={() => void resource.act({ action: 'decline', invitationId })}>
                {status === 'offered' ? 'Withdraw offer' : 'Decline invitation'}
            </button>
        </>
    );
}

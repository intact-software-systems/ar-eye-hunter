import { useEffect, useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { toGameNightLink } from '../read-invitation.ts';
import { GameNightShare } from '../table-invitation.tsx';
import { scope } from '../table-participants.ts';
import { PairDisplay } from './display/pair-display.tsx';
import { followMembers, type GameNightVisit } from './event.ts';
import { PartyInvitation } from './gathering/party-invitation.tsx';
import { NearbyHost } from './nearby/nearby-host.tsx';
import type { EventActions } from './seating.tsx';
import { tableRollout } from './table-rollout.ts';
import { toParticipantCode } from './to-participant-code.ts';

interface HostingProps extends EventActions {
    readonly view: RoomEvent.View;
}

interface OrganizerControlsProps extends HostingProps {
    readonly event: RallarRoomEvent;
    readonly visit: GameNightVisit;
}

export function OrganizerControls({ event, visit, act, disabled, view }: OrganizerControlsProps) {
    const { handover } = view;
    const opposing = visit.invitationSecret === null && !!visit.opposing;
    return (
        <fieldset disabled={disabled}>
            <h2>Participants</h2>
            {handover && (
                <button
                    onClick={() =>
                        act('cancelling the hosting offer', {
                            action: 'cancel-handover',
                            offerId: handover.offerId
                        })}
                >
                    Cancel hosting offer
                </button>
            )}
            <Participants event={event} visit={visit} act={act} handover={handover} />
            {tableRollout.parties && visit.sourceParty && (
                <PartyInvitation
                    source={{ ...scope, groupId: visit.sourceParty }}
                    lobby={visit.lobby}
                    opposing={opposing}
                />
            )}
            {!opposing && <NearbyHost roomRef={visit.lobby} />}
            {tableRollout.showStandings && <PairDisplay key={view.lobby.groupId} lobbyId={view.lobby.groupId} />}
            {visit.invitationSecret !== null && <GameNightShare link={toGameNightLink(visit)} />}
            <CloseGameNight close={() => act('closing Game Night', { action: 'close' })} />
        </fieldset>
    );
}

export function HostingOffer({ view, act, disabled }: HostingProps) {
    const { handover, recoveryClaim } = view;
    if (handover?.recipientId === view.principalId) {
        return (
            <div className="night-offer">
                <span role="status">You’ve been invited to host Game Night.</span>
                <button
                    disabled={disabled}
                    onClick={() =>
                        act('accepting hosting', {
                            action: 'accept-handover',
                            offerId: handover.offerId
                        })}
                >
                    Accept hosting
                </button>
            </div>
        );
    }
    if (recoveryClaim) {
        return (
            <div className="night-offer">
                <span role="status">The host is away. You can take over.</span>
                <button
                    disabled={disabled}
                    onClick={() =>
                        act('claiming hosting', {
                            action: 'claim-organizer',
                            lossId: recoveryClaim
                        })}
                >
                    Claim hosting
                </button>
            </div>
        );
    }
    return null;
}

function CloseGameNight({ close }: { close(): void; }) {
    const [confirm, setConfirm] = useState(false);
    if (!confirm) {
        return <button onClick={() => setConfirm(true)}>Close Game Night</button>;
    }
    return (
        <>
            <p>Close the lobby for everyone?</p>
            <button onClick={close}>Confirm close</button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
        </>
    );
}

interface ParticipantsProps {
    readonly event: RallarRoomEvent;
    readonly visit: GameNightVisit;
    readonly act: EventActions['act'];
    readonly handover: RoomEvent.Handover | null;
}

function Participants({ event, visit, act, handover }: ParticipantsProps) {
    const { roster, state, stale } = useRoster(event, visit);
    const view = stale || state.error ? null : state.view;
    return (
        <>
            {state.error && <p role="alert">Cannot load participants.</p>}
            <ul aria-label="Participants" aria-live="polite">
                {view?.players.map(({ principalId, displayName }) => (
                    <li key={principalId}>
                        {principalId === view.organizerId
                            ? <bdi>{visit.displayName} · Host</bdi>
                            : (
                                <Participant
                                    principalId={principalId}
                                    displayName={displayName === principalId ? 'Guest' : displayName}
                                    courts={view.courts}
                                    handover={handover}
                                    act={act}
                                />
                            )}
                    </li>
                ))}
            </ul>
            <button className="link" onClick={() => roster.refresh()}>Refresh participants</button>
        </>
    );
}

interface ParticipantProps {
    readonly principalId: string;
    readonly displayName: string;
    readonly courts: RoomEvent.OrganizerView['courts'];
    readonly handover: RoomEvent.Handover | null;
    readonly act: EventActions['act'];
}

function Participant({ principalId, displayName, courts, handover, act }: ParticipantProps) {
    const court = courts.findIndex(({ seats }) =>
        seats.some((seat) => seat.principalId === principalId && seat.deadline === null)
    );
    const seated = court >= 0;
    const label = displayName + ' ' + toParticipantCode(principalId) + (seated ? ' · Table ' + (court + 1) : '');
    function offer() {
        act('offering hosting', { action: 'offer-handover', recipientId: principalId });
    }
    function remove() {
        act('removing a participant', { action: 'remove', targetId: principalId });
    }
    return (
        <>
            <bdi>{label}</bdi>
            {!handover && <button aria-label={'Offer hosting to ' + label} onClick={offer}>Offer hosting</button>}
            {handover?.recipientId === principalId && <span>Hosting offered</span>}
            {seated
                ? <span>Release the table before removing this player.</span>
                : <RemoveParticipant remove={remove} label={label} />}
        </>
    );
}

interface RemoveParticipantProps {
    remove(): void;
    readonly label: string;
}

function RemoveParticipant({ remove, label }: RemoveParticipantProps) {
    const [confirm, setConfirm] = useState(false);
    if (!confirm) {
        return <button aria-label={'Remove ' + label} onClick={() => setConfirm(true)}>Remove</button>;
    }
    return (
        <div>
            <p>
                End <bdi>{label}</bdi>’s access and free their place?
            </p>
            <button onClick={remove}>Confirm remove</button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
        </div>
    );
}

function useRoster(event: RallarRoomEvent, visit: GameNightVisit) {
    const [roster] = useState(() => event.organizerView());
    const [state, setState] = useState(roster.getState());
    useEffect(() => {
        const unsubscribe = roster.onChange(setState);
        const stop = followMembers(visit, () => roster.refresh());
        void roster.start();
        return () => {
            stop();
            unsubscribe();
            roster.stop();
        };
    }, [roster, visit]);

    const revision = event.getState().view?.revision;
    const stale = revision !== undefined && state.view !== null && state.view.revision < revision;
    useEffect(() => {
        if (stale) {
            void roster.refresh();
        }
    }, [roster, stale, revision]);

    return { roster, state, stale };
}

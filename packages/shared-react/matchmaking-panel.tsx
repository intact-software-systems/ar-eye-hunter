import { useEffect, useState } from 'react';

import type { AuthenticatedResource } from '@shared-web/browser/api/authenticated-resource.ts';
import type { EventMatchmaking } from '@shared-web/browser/matchmaking/event-matchmaking.ts';
import type { RallarMatchmaking } from '@shared-web/browser/matchmaking/rallar-matchmaking.ts';
import type { RallarParty } from '@shared-web/browser/parties/rallar-party.ts';
import type { EventMatchSnapshot } from '@shared/api/matchmaking/event-match.ts';
import type { MatchmakingEndedReason, MatchmakingSnapshot } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import type { PartyView } from '@shared/api/parties/party-view.ts';

export interface MatchmakingPanelProps {
    readonly owner: Pick<
        RallarMatchmaking,
        'getState' | 'onChange' | 'start' | 'stop' | 'find' | 'cancel' | 'confirm' | 'enter' | 'retry' | 'refresh'
    >;
    readonly party: Pick<RallarParty, 'getState' | 'onChange'>;
    readonly findLabel: string;
    readonly offerOpponents?: true;
}

export interface EventMatchmakingPanelProps {
    readonly owner: Pick<
        EventMatchmaking,
        'getState' | 'onChange' | 'start' | 'stop' | 'find' | 'cancel' | 'retry' | 'refresh'
    >;
    readonly activity: string;
    readonly hostLabel?: string;
    readonly disabled?: boolean;
    onHost(proposal: EventMatchSnapshot): void;
}

interface SearchFeedbackProps {
    readonly owner: Pick<RallarMatchmaking, 'retry' | 'refresh'>;
    readonly state: AuthenticatedResource.State<MatchmakingSnapshot | EventMatchSnapshot>;
}

const ENDED_MESSAGES: Readonly<Record<MatchmakingEndedReason, string>> = {
    'search-timeout': 'No group was found before the search ended.',
    'confirmation-timeout': 'Confirmation timed out. All reservations were released.',
    cancelled: 'Search cancelled.',
    declined: 'A player declined. All reservations were released.',
    'admission-denied': 'The group could not enter a room. All reservations were released.'
};

export function MatchmakingPanel({ owner, party, findLabel, offerOpponents }: MatchmakingPanelProps) {
    const [partyState, setPartyState] = useState(party.getState());
    useEffect(() => party.onChange(setPartyState), [party]);
    const state = useMatchmakingState(owner);
    const disabled = state.busy || state.retryPending;
    return (
        <section className="panel stack" aria-label="Find players">
            <strong>Find players</strong>
            <p>Form a new group. Everyone confirms before a room is created.</p>
            {partyState.view?.party && (
                <p>
                    The party leader searches when everyone is present. Your party stays together. {offerOpponents
                        ? 'Fill remaining seats with other players or find another party of the same size.'
                        : 'Other searching players fill any remaining seats.'}
                </p>
            )}
            {state.view && (
                <MatchmakingProgress
                    owner={owner}
                    partyView={partyState.view}
                    snapshot={state.view}
                    disabled={disabled}
                    findLabel={findLabel}
                    offerOpponents={offerOpponents}
                />
            )}
            <SearchFeedback state={state} owner={owner} />
        </section>
    );
}

export function EventMatchmakingPanel(props: EventMatchmakingPanelProps) {
    const { owner, activity, onHost, hostLabel = 'Host event' } = props;
    const state = useMatchmakingState(owner);
    const { view } = state;
    const disabled = props.disabled || state.busy || state.retryPending;
    return (
        <section aria-label="Party matchmaking">
            {view?.status === 'idle' && (
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void owner.find(activity)}
                >
                    Find another party
                </button>
            )}
            {view && view.status !== 'idle' && (
                <>
                    <p role="status">
                        {view.status === 'searching'
                            ? 'Searching for another party'
                            : `Party of ${view.opponentSize} found`}
                        {' · '}Your party of {view.size} · {view.activity}
                        {view.expiresAtEpochMs !== null && (
                            <>· Until {new Date(view.expiresAtEpochMs).toLocaleTimeString()}</>
                        )}
                    </p>
                    {view.activity !== activity && <p>Select the original activity or cancel this search.</p>}
                    {view.status === 'proposed' && view.activity === activity && (view.host
                        ? <button type="button" disabled={disabled} onClick={() => onHost(view)}>{hostLabel}</button>
                        : <p>Waiting for the other host to send an invitation.</p>)}
                    <button type="button" disabled={disabled} onClick={() => void owner.cancel()}>Cancel search</button>
                </>
            )}
            <SearchFeedback owner={owner} state={state} />
        </section>
    );
}

function useMatchmakingState<View>(
    owner: Pick<AuthenticatedResource<View, never>, 'getState' | 'onChange' | 'start' | 'stop'>
): AuthenticatedResource.State<View> {
    const [observation, setObservation] = useState(() => ({ owner, state: owner.getState() }));
    useEffect(() => {
        const unsubscribe = owner.onChange((state) => setObservation({ owner, state }));
        void owner.start();
        return () => {
            unsubscribe();
            owner.stop();
        };
    }, [owner]);
    return observation.owner === owner ? observation.state : owner.getState();
}

function SearchFeedback({ state, owner }: SearchFeedbackProps) {
    return (
        <>
            {!state.view && !state.error && <p role="status">Checking your search…</p>}
            {state.busy && <p role="status">Updating your search…</p>}
            {state.error && <p role="alert">{state.error}</p>}
            {state.retryPending && (
                <button type="button" disabled={state.busy} onClick={() => void owner.retry()}>
                    Retry matchmaking request
                </button>
            )}
            <button type="button" disabled={state.busy} onClick={() => void owner.refresh()}>Refresh search</button>
        </>
    );
}

interface MatchmakingProgressProps extends Pick<MatchmakingPanelProps, 'owner' | 'findLabel' | 'offerOpponents'> {
    readonly partyView: PartyView | null;
    readonly snapshot: MatchmakingSnapshot;
    readonly disabled: boolean;
}

function MatchmakingProgress(
    { owner, snapshot, disabled, findLabel, partyView, offerOpponents }: MatchmakingProgressProps
) {
    const { state } = snapshot;
    if (state.status === 'searching') {
        return (
            <>
                <p role="status">Searching for players · {remainingSeconds(snapshot)} seconds left</p>
                <button type="button" disabled={disabled} onClick={() => void owner.cancel()}>Cancel search</button>
            </>
        );
    }
    if (state.status === 'confirming') {
        return <MatchmakingConfirmation owner={owner} snapshot={snapshot} disabled={disabled} />;
    }
    const party = partyView?.party;
    const canFind = !disabled && partyView !== null &&
        (!party ||
            (party.leaderPrincipalId === partyView.principalId &&
                party.members.every((member) => member.presence === 'present')));
    return (
        <>
            {state.status === 'matched' && (
                <>
                    <p role="status">Your group is ready. Enter the room, then the leader starts gameplay.</p>
                    <button type="button" disabled={disabled} onClick={() => void owner.enter()}>
                        Enter matched room
                    </button>
                </>
            )}
            {state.status === 'ended' && (
                <p role="status">{ENDED_MESSAGES[state.reason]} Start a new search when ready.</p>
            )}
            <button
                type="button"
                className={state.status === 'matched' ? undefined : 'primary'}
                disabled={!canFind}
                onClick={() => void owner.find(party ?? undefined)}
            >
                {party ? 'Find a game with party' : findLabel}
            </button>
            {offerOpponents && party && (
                <button
                    type="button"
                    disabled={!canFind}
                    onClick={() =>
                        void owner.find({ ref: party.ref, rosterRevision: party.rosterRevision, opponents: true })}
                >
                    Find another party
                </button>
            )}
        </>
    );
}

function MatchmakingConfirmation(
    { owner, snapshot, disabled }: Pick<MatchmakingProgressProps, 'owner' | 'snapshot' | 'disabled'>
) {
    const { state } = snapshot;
    if (state.status !== 'confirming') {
        return null;
    }
    const confirmed = state.players.find((player) => player.principalId === snapshot.principalId)?.confirmed === true;
    return (
        <>
            <p role="status">Players found · {remainingSeconds(snapshot)} seconds to confirm</p>
            <ul>
                {state.players.map((player) => (
                    <li key={player.principalId}>
                        {player.principalId === snapshot.principalId ? 'You' : player.principalId}
                        {player.matchSide && ` · Team ${player.matchSide.toUpperCase()}`}
                        {': '}
                        {player.confirmed ? 'Confirmed' : 'Not confirmed'}
                    </li>
                ))}
            </ul>
            {confirmed
                ? <p>Waiting for the other players.</p>
                : (
                    <button type="button" className="primary" disabled={disabled} onClick={() => void owner.confirm()}>
                        Confirm match
                    </button>
                )}
            <button type="button" disabled={disabled} onClick={() => void owner.cancel()}>Decline match</button>
        </>
    );
}

function remainingSeconds(snapshot: MatchmakingSnapshot): number {
    const { state } = snapshot;
    return state.status === 'searching' || state.status === 'confirming'
        ? Math.max(0, Math.ceil((state.expiresAtEpochMs - snapshot.observedAtEpochMs) / 1000))
        : 0;
}

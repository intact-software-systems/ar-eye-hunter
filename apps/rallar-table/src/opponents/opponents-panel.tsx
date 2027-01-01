import { useEffect, useState } from 'react';

import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import { catalogue } from '../catalogue.ts';
import {
    newTableReferee,
    RefereeChoice,
    RefereeNotice
} from '../party/referee-choice.tsx';
import {
    isClassic,
    resolveAuthority,
    type FriendAuthority
} from '../private/private-table-rules.ts';
import type { TableChoice, TableRoom } from '../table-room.ts';
import {
    accept,
    invite,
    offeredGame,
    type OpenTable
} from './direct-invitation.ts';
import type { Offer } from './offer.ts';
import { opponents } from './opponents.ts';
import { requestOffer } from './request-offer.ts';
import './opponents.css';

interface PanelProps {
    readonly busy: boolean;
    readonly enter: (request: OpenTable | TableChoice) => void;
}

interface Waiting {
    readonly name: string;
    readonly cancel: AbortController;
}

export function OpponentsPanel({ busy, enter }: PanelProps) {
    const [waiting, setWaiting] = useState<Waiting>();
    const { saved, failed, forget } = useOpponents();
    function challenge(id: string, name: string, choice: TableChoice) {
        const cancel = new AbortController();
        setWaiting({ name, cancel });
        const open = invite(choice, id, cancel.signal);
        enter((signal) => open(signal).finally(() => setWaiting(undefined)));
    }
    return (
        <>
            {waiting && (
                <div role="status">
                    <p>Waiting for {waiting.name}</p>
                    <button onClick={() => waiting.cancel.abort()}>Cancel invitation</button>
                </div>
            )}
            <section className="opponents" hidden={!!waiting}>
                <Incoming busy={busy} enter={enter} />
                <h2>Recent opponents</h2>
                {failed && <p role="alert">Unable to access saved opponents.</p>}
                {!saved.length && <p>After playing a friend, remember them here for your next game.</p>}
                <fieldset disabled={busy}>
                    {saved.map(([id, name]) => (
                        <Challenge
                            key={id}
                            name={name}
                            forget={() => void forget(id)}
                            send={(choice) => challenge(id, name, choice)}
                            share={enter}
                        />
                    ))}
                    {saved.length > 0 && <button onClick={() => void forget()}>Clear opponents</button>}
                </fieldset>
            </section>
        </>
    );
}

function useOpponents() {
    const [saved, setSaved] = useState<readonly (readonly [string, string])[]>([]);
    const [failed, setFailed] = useState(false);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        let active = true;
        void readOpponents().then((entries) => {
            if (active) {
                setSaved(entries);
            }
        }).catch(() => setFailed(true));
        return () => {
            active = false;
        };
    }, [revision]);
    async function forget(id?: string) {
        try {
            const store = await opponents();
            if (id) {
                await store.delete(id);
            }
            else {
                await store.clear();
            }
            setRevision((n) => n + 1);
        }
        catch {
            setFailed(true);
        }
    }
    return { saved, failed, forget };
}

async function readOpponents() {
    const store = await opponents();
    const entries = await store.getEntries();
    return entries.filter(([id, name]) => id && typeof name === 'string' && name.trim());
}

interface ChallengeProps {
    readonly name: string;
    readonly send: (choice: TableChoice) => void;
    readonly share: (choice: TableChoice) => void;
    readonly forget: () => void;
}

function Challenge({ name, send, forget, share }: ChallengeProps) {
    const [game, setGame] = useState<TableRoom['game']>(catalogue[0]);
    const [classic, setClassic] = useState<FriendAuthority>(newTableReferee);
    const choice = { game, authority: resolveAuthority(game.id, classic), playerCount: 2 };
    return (
        <div className="challenge">
            <h3>{name}</h3>
            <select
                aria-label={'Game to invite ' + name + ' to'}
                value={game.id}
                onChange={(event) => setGame(catalogue.find((item) => item.id === event.target.value)!)}
            >
                {catalogue.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            {isClassic(game.id) && (
                <RefereeChoice label={'Referee for ' + name} authority={classic} choose={setClassic} />
            )}
            <button className="primary" onClick={() => send(choice)}>Invite {name}</button>
            <button onClick={() => share(choice)}>Create QR table</button>
            <button className="link" onClick={forget}>Forget {name}</button>
        </div>
    );
}

function useInvitations(busy: boolean) {
    const [offers, setOffers] = useState<readonly Offer[]>([]);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (busy) {
            return;
        }
        const abort = new AbortController();
        const stop = startRepeating({
            timers: createDefaultTimers(),
            intervalMs: 5000,
            firstRun: 'now',
            async run() {
                try {
                    const response = await requestOffer({ kind: 'list' }, abort.signal);
                    if (!abort.signal.aborted) {
                        setOffers(response.offers);
                        setFailed(response.state === 'unavailable');
                    }
                }
                catch {
                    if (!abort.signal.aborted) {
                        setFailed(true);
                    }
                }
            }
        });
        return () => {
            stop();
            abort.abort();
        };
    }, [busy]);
    async function decline(groupId: string) {
        try {
            const response = await requestOffer({ kind: 'decline', groupId });
            if (response.state === 'unavailable') {
                setFailed(true);
            }
            else {
                setOffers((items) => items.filter((item) => item.groupId !== groupId));
            }
        }
        catch {
            setFailed(true);
        }
    }
    return { offers, failed, decline };
}

function Incoming({ busy, enter }: PanelProps) {
    const { offers, failed, decline } = useInvitations(busy);
    return (
        <>
            <h2>Invitations</h2>
            {failed
                ? <p>Invitations unavailable. Ask your friend for a table link and code.</p>
                : offers.length === 0 && <p>No invitations yet. Keep this page open to receive one.</p>}
            {offers.map((offer) => {
                const game = offeredGame(offer);
                return (
                    <div className="challenge" key={offer.groupId}>
                        <p>Player {offer.owner} invited you to {game?.name ?? 'a newer game'} · 2 players</p>
                        {game && <RefereeNotice authority={offer.authority} />}
                        <button disabled={busy || !game} onClick={() => enter(accept(offer))}>Accept</button>
                        <button disabled={busy} onClick={() => void decline(offer.groupId)}>Decline</button>
                    </div>
                );
            })}
        </>
    );
}

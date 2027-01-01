import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { useEffect, useState } from 'react';
import { catalogue } from '../catalogue.ts';
import type { TableRoom } from '../table-room.ts';
import { accept, invite, offeredGame, type OpenTable } from './direct-invitation.ts';
import type { Offer } from './offer.ts';
import { opponents, readOpponents } from './opponents.ts';
import { requestOffer } from './request-offer.ts';
import './opponents.css';

interface PanelProps {
    readonly busy: boolean;
    readonly enter: (request: OpenTable | TableRoom['game']) => void;
}

interface OpponentsPanelProps extends PanelProps {
    /** The account whose opponents these are. */
    readonly owner: string;
}

interface Waiting {
    readonly name: string;
    readonly cancel: AbortController;
}

export function OpponentsPanel({ owner, busy, enter }: OpponentsPanelProps) {
    const [waiting, setWaiting] = useState<Waiting>();
    const [saved, setSaved] = useState<readonly (readonly [string, string])[]>([]);
    const [failed, setFailed] = useState(false);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
        let active = true;
        void readOpponents(owner).then((entries) => {
            if (active) {
                setSaved(entries);
            }
        }).catch(() => setFailed(true));
        return () => {
            active = false;
        };
    }, [owner, revision]);
    async function forget(id?: string) {
        try {
            const store = await opponents(owner);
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
                            send={(game) => {
                                const cancel = new AbortController();
                                setWaiting({ name, cancel });
                                enter(async (signal) => {
                                    try {
                                        return await invite(game, id, cancel.signal)(signal);
                                    }
                                    finally {
                                        setWaiting(undefined);
                                    }
                                });
                            }}
                            share={enter}
                        />
                    ))}
                    {saved.length > 0 && <button onClick={() => void forget()}>Clear opponents</button>}
                </fieldset>
            </section>
        </>
    );
}

interface ChallengeProps {
    readonly name: string;
    readonly send: (game: TableRoom['game']) => void;
    readonly share: (game: TableRoom['game']) => void;
    readonly forget: () => void;
}

function Challenge({ name, send, forget, share }: ChallengeProps) {
    const [game, setGame] = useState<TableRoom['game']>(catalogue[0]);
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
            <button className="primary" onClick={() => send(game)}>Invite {name}</button>
            <button onClick={() => share(game)}>Create QR table</button>
            <button className="link" onClick={forget}>Forget {name}</button>
        </div>
    );
}

function Incoming({ busy, enter }: PanelProps) {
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
                        <button disabled={busy || !game} onClick={() => enter(accept(offer))}>Accept</button>
                        <button disabled={busy} onClick={() => void decline(offer.groupId)}>Decline</button>
                    </div>
                );
            })}
        </>
    );
}

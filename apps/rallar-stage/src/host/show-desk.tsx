import { useEffect, useState, useSyncExternalStore, type SubmitEvent } from 'react';

import { ConnectionNotice } from '../connection/connection-notice.tsx';
import { SHOW_LINE_MAX_LENGTH } from '../show/show-state.ts';
import type { HostStage } from './host-stage.ts';
import { ShowLinks } from './show-links.tsx';

interface ShowDeskProps {
    readonly stage: HostStage;
    startAnother(): void;
}

export function ShowDesk({ stage, startAnother }: ShowDeskProps) {
    const state = useSyncExternalStore(stage.onChange, stage.getState);
    const { show, connection, present, isBehind, isOver } = state;

    useEffect(() => {
        stage.start();
        return () => stage.stop();
    }, [stage]);

    if (isOver) {
        return (
            <section className="card">
                <h2>“{show.showName}” has ended</h2>
                <p>Nobody can join it any more.</p>
                <div className="actions">
                    <button type="button" onClick={startAnother}>Open another show</button>
                </div>
            </section>
        );
    }
    const isEnding = show.phase === 'ended';
    return (
        <>
            <ConnectionNotice connection={connection} reconnect={() => stage.reconnect()} />
            {connection.kind === 'here' && isBehind && (
                <p className="notice" role="status">Not everyone may see the latest yet. Trying again…</p>
            )}
            {/* The tab that took over can change the show, so this one shows nothing that may be old. */}
            <div className="desk" hidden={connection.kind === 'replaced'}>
                <section className="card" aria-label="The show">
                    <h2>{show.showName}</h2>
                    <p className="on-screen">
                        <span>On the big screen now</span>
                        <output aria-label="On the big screen now">{show.line || 'Nothing yet'}</output>
                    </p>
                    <LineForm putOnScreen={(line) => stage.putOnScreen(line)} isDisabled={isEnding} />
                    <EndShow isEnding={isEnding} end={() => stage.end()} />
                    <InTheRoom names={present} />
                </section>
                <ShowLinks roomId={state.roomId} invitationSecret={show.invitationSecret} />
            </div>
        </>
    );
}

function InTheRoom({ names }: { readonly names: readonly string[]; }) {
    return (
        <>
            <h3>In the room: {names.length}</h3>
            {names.length === 0
                ? <p>Nobody yet</p>
                : <ul className="present">{names.map((name, index) => <li key={index}>{name}</li>)}</ul>}
        </>
    );
}

interface LineFormProps {
    readonly isDisabled: boolean;
    putOnScreen(line: string): void;
}

function LineForm({ putOnScreen, isDisabled }: LineFormProps) {
    const submit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        putOnScreen(String(new FormData(event.currentTarget).get('line')).trim());
        event.currentTarget.reset();
    };

    return (
        <form onSubmit={submit}>
            <label htmlFor="line">Next line</label>
            <input id="line" name="line" maxLength={SHOW_LINE_MAX_LENGTH} autoComplete="off" required />
            <div className="actions">
                <button type="submit" disabled={isDisabled}>Put it on the screen</button>
                <button type="button" className="quiet" disabled={isDisabled} onClick={() => putOnScreen('')}>
                    Clear the screen
                </button>
            </div>
        </form>
    );
}

interface EndShowProps {
    readonly isEnding: boolean;
    end(): void;
}

/** The end cannot be taken back, so it asks once more. */
function EndShow({ isEnding, end }: EndShowProps) {
    const [isAsking, setAsking] = useState(false);
    if (isEnding) {
        return <p role="status">Ending the show…</p>;
    }
    return (
        <div className="actions end-show">
            {isAsking
                ? (
                    <>
                        <button type="button" className="danger" onClick={end}>End it for everyone</button>
                        <button type="button" className="quiet" onClick={() => setAsking(false)}>Keep going</button>
                    </>
                )
                : <button type="button" className="quiet" onClick={() => setAsking(true)}>End the show</button>}
        </div>
    );
}

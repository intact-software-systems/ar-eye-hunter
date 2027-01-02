import { useEffect, useState, useSyncExternalStore } from 'react';

import { ConnectionNotice } from '../connection/connection-notice.tsx';
import type { HostStage } from './host-stage.ts';
import { QuestionDesk } from './question-desk.tsx';
import { ShowLinks } from './show-links.tsx';
import { StageControls } from './stage-controls.tsx';

interface ShowDeskProps {
    readonly stage: HostStage;
    startAnother(): void;
}

export function ShowDesk({ stage, startAnother }: ShowDeskProps) {
    const state = useSyncExternalStore(stage.onChange, stage.getState);
    const { hosted, connection, present, isBehind, isOver } = state;
    const { show } = hosted;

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
                    <StageControls stage={stage} hosted={hosted} isDisabled={isEnding} />
                </section>
                <section className="card" aria-label="The audience">
                    <QuestionDesk stage={stage} hosted={hosted} isDisabled={isEnding} />
                    <InTheRoom names={present} />
                    <EndShow isEnding={isEnding} end={() => stage.end()} />
                </section>
                <ShowLinks roomId={state.roomId} invitationSecret={show.invitationSecret} />
            </div>
        </>
    );
}

function InTheRoom({ names }: { readonly names: readonly string[] | undefined; }) {
    if (!names) {
        return (
            <>
                <h3>In the room</h3>
                <p>Shown as soon as this page is connected.</p>
            </>
        );
    }
    return (
        <>
            <h3>In the room: {names.length}</h3>
            {names.length === 0
                ? <p>Nobody yet</p>
                : <ul className="present">{names.map((name, index) => <li key={index}>{name}</li>)}</ul>}
        </>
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
            {/* The same button in the same place: it keeps the focus, and a second press or click ends nothing. */}
            <button type="button" className="quiet" onClick={() => setAsking(!isAsking)}>
                {isAsking ? 'Keep going' : 'End the show'}
            </button>
            {isAsking && <button type="button" className="danger" onClick={end}>End it for everyone</button>}
        </div>
    );
}

import type { StageConnection } from './stage-connection.ts';

interface ConnectionNoticeProps {
    readonly connection: StageConnection.State;
    reconnect(): void;
}

/** What the person at this page reads about its own connection; nothing while it is fine or only just dropped. */
export function ConnectionNotice({ connection, reconnect }: ConnectionNoticeProps) {
    switch (connection.kind) {
        case 'here':
            return null;
        case 'entering':
            return connection.isSlow
                ? <p className="notice" role="status">Can’t reach the server. Trying again…</p>
                : null;
        case 'replaced':
            return (
                <div className="notice" role="alert">
                    <p>This show is open in another tab of this browser.</p>
                    <button type="button" onClick={reconnect}>Use this tab</button>
                </div>
            );
        case 'lost':
            return (
                <div className="notice" role="alert">
                    <p>The connection to the show is lost.</p>
                    <button type="button" onClick={reconnect}>Try again</button>
                </div>
            );
    }
}

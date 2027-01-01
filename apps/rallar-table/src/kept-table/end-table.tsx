import { useState } from 'react';

interface EndTableProps {
    /** The game did not start yet, so there is only a table to close. */
    readonly isWaiting: boolean;
    /** Rejects when it could not. */
    end(): Promise<void>;
}

/** Ends a kept game, or closes its table, after a second press, because nobody can take that back. */
export function EndTable({ isWaiting, end }: EndTableProps) {
    const [isAsking, setAsking] = useState(false);
    const [isEnding, setEnding] = useState(false);
    const [hasFailed, setFailed] = useState(false);
    const words = isWaiting ? waitingWords : playingWords;
    if (!isAsking) {
        return <button className="link" onClick={() => setAsking(true)}>{words.open}</button>;
    }
    async function confirm() {
        setEnding(true);
        setFailed(false);
        try {
            await end();
        }
        catch {
            setEnding(false);
            setFailed(true);
        }
    }
    return (
        <fieldset disabled={isEnding}>
            <legend>{words.question}</legend>
            <button onClick={() => setAsking(false)}>{words.stay}</button>
            <button onClick={() => void confirm()}>{words.confirm}</button>
            {hasFailed && <p role="alert">{words.failed} Check your connection and try again.</p>}
        </fieldset>
    );
}

const playingWords = {
    open: 'End game',
    question: 'End this game for both of you? You cannot continue it later.',
    stay: 'Keep playing',
    confirm: 'End for both',
    failed: 'Could not end the game.'
};
const waitingWords = {
    open: 'Close table',
    question: 'Close this table? You cannot return to it later.',
    stay: 'Keep table',
    confirm: 'Close now',
    failed: 'Could not close the table.'
};

import { useState } from 'react';

/** Ends a kept game after a second press, because nobody can take that back. `end` rejects when it could not. */
export function EndGame({ end }: { end(): Promise<void>; }) {
    const [isAsking, setAsking] = useState(false);
    const [isEnding, setEnding] = useState(false);
    const [hasFailed, setFailed] = useState(false);
    if (!isAsking) {
        return <button className="link" onClick={() => setAsking(true)}>End game</button>;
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
            <legend>End this game for both of you? You cannot continue it later.</legend>
            <button onClick={() => setAsking(false)}>Keep playing</button>
            <button onClick={() => void confirm()}>End for both</button>
            {hasFailed && <p role="alert">Could not end the game. Check your connection and try again.</p>}
        </fieldset>
    );
}

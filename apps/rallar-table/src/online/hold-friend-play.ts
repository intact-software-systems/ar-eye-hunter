import { FRIEND_PLAY_QUESTION } from './friend-play-lock.ts';

let isHeld = false;

/** Runs `play` under the lock for friend play, and tells the worker so meanwhile. */
export async function holdFriendPlay(play: () => Promise<void>): Promise<void> {
    isHeld = true;
    try {
        await play();
    }
    finally {
        isHeld = false;
    }
}

/** Whether a lobby of this page has the connection for friend play now. */
export function holdsFriendPlay(): boolean {
    return isHeld;
}

/** Every page of the app answers, so the worker knows when no tab holds friend play. */
export function answerFriendPlayQuestion(): void {
    navigator.serviceWorker?.addEventListener('message', ({ data, ports }) => {
        if (data === FRIEND_PLAY_QUESTION) {
            ports[0]?.postMessage(isHeld);
        }
    });
}

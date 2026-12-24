import { isRetryableApiViewFailure } from '../../api/read-api-view.ts';
import { isSessionRejection } from './presence-reconnect.ts';

/** A check reads again this often after an answer the page cannot use; the next notice reads again anyway. */
const UNUSABLE_ANSWER_RETRIES = 3;

/** Decides whether a failed check reads the room again: nothing else asks again for it, unlike for a return. */
export class RoomCheckRetries {
    private unusableAnswers = 0;

    recordSuccess(): void {
        this.unusableAnswers = 0;
    }

    /** Returns whether to read again: always after a failure that may pass, never for a rejected session. */
    recordFailure(error: Error): boolean {
        if (isRetryableApiViewFailure(error)) {
            return true;
        }
        this.unusableAnswers++;
        return !isSessionRejection(error) && this.unusableAnswers <= UNUSABLE_ANSWER_RETRIES;
    }
}

import type { Unsubscribe } from '../../../cache/RepositoryInterfaces.ts';
import { SynchronousNotifications } from '../../../cache/synchronous-notifications.ts';
import type { ALInboundAdmissionMutation } from '../al-inbound-admission-store.ts';
import { toALSessionWrittenConversations, type ALSessionConversationChange } from './al-session-conversation-read.ts';

/**
 * What one inbound store object tells the lanes over it of its commits to conversation records, each change with the
 * commit's number (`ALSessionConversationChange.commitNumber`).
 */
export class ALSessionConversationChanges {
    private readonly notifications = new SynchronousNotifications<ALSessionConversationChange>((error) =>
        console.error('Conversation change listener failed', error)
    );
    private commitNumber = 0;

    subscribe(listener: (change: ALSessionConversationChange) => void): Unsubscribe {
        return this.notifications.subscribe(listener);
    }

    /**
     * Taken inside a write once it read the rows it guards, so of two commits of one record the later, which read the
     * earlier's, takes the higher number: a write that read the same rows conflicts instead of committing.
     */
    takeCommitNumber(): number {
        this.commitNumber += 1;
        return this.commitNumber;
    }

    /** The conversation records commit `commitNumber` wrote among `mutations`. */
    publishWritten(commitNumber: number, mutations: readonly ALInboundAdmissionMutation[]): void {
        this.publish({ commitNumber, written: toALSessionWrittenConversations(mutations), removedTrackKeys: [] });
    }

    publish(change: ALSessionConversationChange | undefined): void {
        if (change !== undefined) {
            this.notifications.capture([change]).publish();
        }
    }
}

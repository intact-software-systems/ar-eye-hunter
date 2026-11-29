import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { GroupScope } from '../../api/group-types.ts';
import { decodeViewInvalidationMessage, hasViewInvalidatedTopic } from '../../api/views/view-invalidation.ts';

/** Proof-authorized observers have no admitted room session. Their only delivery is a redacted reread hint. */
export class SessionViewObservers {
    private readonly listeners = new Map<string, Set<() => void>>();

    subscribe(scope: GroupScope, principalId: string, listener: () => void): () => void {
        const key = JSON.stringify([scope.applicationId, scope.workspaceId, principalId]);
        const group = this.listeners.get(key) ?? new Set<() => void>();
        group.add(listener);
        this.listeners.set(key, group);
        return () => {
            if (group.delete(listener) && !group.size) this.listeners.delete(key);
        };
    }

    acceptCommitted(message: ALMessage): void {
        if (!this.listeners.size || !hasViewInvalidatedTopic(message)) return;
        const notice = decodeViewInvalidationMessage(message);
        if (notice.resource !== 'sessions') return;
        const key = JSON.stringify([notice.scope.applicationId, notice.scope.workspaceId, notice.principalId]);
        this.listeners.get(key)?.forEach(listener => listener());
    }

    resync(): void {
        this.listeners.forEach(group => group.forEach(listener => listener()));
    }
}

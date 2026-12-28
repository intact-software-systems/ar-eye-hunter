import { crdtCatchUpHttpApi } from '@shared-web/browser/crdt/crdt-catch-up-http-api.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import {
    createRallarCrdtDocument,
    toRallarCrdtDocumentKey,
    type RallarCrdtDocumentRef,
    type RallarCrdtJsonValue
} from '@shared/crdt/mod.ts';
import { TryWithPolicy } from '@shared/resilience/try-with-policy.ts';

import type { CloudDocument, CloudStorage } from './cloud-library.ts';

const scope = { applicationId: 'fjordfall', workspaceId: 'default' };
const readback = TryWithPolicy.defaults().maxAttempts(7).retryIntervalMsecs(100).maxRetryIntervalMsecs(1200).retryIf(
    (error) => error instanceof AwaitingAppend
);

class AwaitingAppend extends Error {}

function toDocumentRef(document: CloudDocument): RallarCrdtDocumentRef {
    return document.kind === 'principal'
        ? {
            ...scope,
            documentType: 'fjordfall-library',
            documentId: 'versions',
            scope: 'principal',
            principalId: document.principalId
        }
        : { ...scope, documentType: 'fjordfall-copy', documentId: document.documentId, scope: 'app' };
}

export class RallarStorage implements CloudStorage {
    private readonly session: AuthSession;
    constructor(session: AuthSession) {
        this.session = session;
    }

    private active() {
        return rallar.session()?.sessionId === this.session.sessionId;
    }

    // Only the authenticated durable log can confirm an append. Live admission and peer snapshots cannot.
    async read(document: CloudDocument) {
        const ref = toDocumentRef(document);
        const key = toRallarCrdtDocumentKey(ref);
        const replica = createRallarCrdtDocument<RallarCrdtJsonValue>({ ref, initialValue: {} });
        let afterSequence: number | undefined;
        for (let page = 0; page < 16 && this.active(); page++) {
            const requestId = crypto.randomUUID();
            const reply = await crdtCatchUpHttpApi.catchUpDocument({
                protocolVersion: 1,
                document: ref,
                requestId,
                replicaId: replica.replicaId,
                createdAtEpochMs: Date.now(),
                includeSnapshot: page === 0,
                afterSequence,
                maxUpdateCount: 32
            }, { authSession: this.session, signal: AbortSignal.timeout(10000) });
            if (
                !this.active() || reply.requestId !== requestId || reply.protocolVersion !== 1 ||
                toRallarCrdtDocumentKey(reply.document) !== key ||
                toRallarCrdtDocumentKey(reply.page.document) !== key || reply.page.records.length > 32
            ) {
                break;
            }
            if (reply.snapshot) {
                if (page !== 0 || toRallarCrdtDocumentKey(reply.snapshot.document) !== key) {
                    break;
                }
                replica.importSnapshot(reply.snapshot);
            }
            for (const { update } of reply.page.records) {
                if (toRallarCrdtDocumentKey(update.document) !== key || replica.apply(update).status === 'rejected') {
                    throw new Error('Corrupt library update.');
                }
            }
            if (reply.page.hasMore === false && !replica.dependencyState().dependencyBlockedCount) {
                const value = replica.read();
                if (
                    value && typeof value === 'object' && !Array.isArray(value) &&
                    Object.values(value).every((item) => typeof item === 'string')
                ) {
                    return value as Record<string, string>;
                }
                break;
            }
            if (!reply.page.lastSequence || reply.page.lastSequence <= (afterSequence ?? 0)) {
                break;
            }
            afterSequence = reply.page.lastSequence;
        }
        throw new Error('Incomplete account library.');
    }

    async append(document: CloudDocument, id: string, value: string) {
        if (!this.active()) {
            return false;
        }
        const ref = toDocumentRef(document);
        const doc = await rallar.crdt.open<Record<string, string>>(ref.documentType, {
            ...scope,
            documentType: ref.documentType,
            documentId: ref.documentId,
            scope: document.kind === 'principal' ? document : { kind: 'app' },
            transport: 'ws',
            persist: false,
            tabSync: false,
            initialValue: {}
        });
        try {
            if (!this.active()) {
                return false;
            }
            const added = await doc.applyLocal({
                kind: 'batch',
                operations: [{ kind: 'map.set', path: [], key: id, value }]
            });
            if (added.left || doc.failedPendingUpdates().length) {
                return false;
            }
            return await readback.run(async () => {
                const stored = await this.read(document);
                if (!Object.hasOwn(stored, id)) {
                    throw new AwaitingAppend();
                }
                return stored[id] === value;
            });
        }
        finally {
            await doc.close();
        }
    }
}

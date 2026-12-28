import type {
    RallarLiveNoneKept,
    RallarTypedMessageChannelDefinition
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';

export namespace BrowserNoneKeptLosses {
    export type Route = Pick<RallarTypedMessageChannelDefinition, 'topicId' | 'typeId'>;

    export interface Dependencies {
        readonly readMiddleware: () => ApiMiddleware | undefined;
    }
}

/** The `onNoneKept` callbacks of the page's live channels: a receiver's report names the topic and type it is about. */
export class BrowserNoneKeptLosses {
    private readonly dependencies: BrowserNoneKeptLosses.Dependencies;
    private readonly listenersByRoute = new Map<string, (loss: RallarLiveNoneKept) => void>();

    constructor(dependencies: BrowserNoneKeptLosses.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Kept per topic and type: the latest declaration that names one stands. */
    declare(route: BrowserNoneKeptLosses.Route, onNoneKept: (loss: RallarLiveNoneKept) => void): void {
        this.listenersByRoute.set(toRouteKey(route), onNoneKept);
        this.attach(this.dependencies.readMiddleware());
    }

    /** A page whose channels declare no callback asks its connects for no report. */
    attach(context: ApiMiddleware | undefined): void {
        if (this.listenersByRoute.size > 0) {
            context?.middleware.webSocketQueueBox.onNoneKeptDo((report) => this.notify(report));
        }
    }

    /** The server hands a page a report that names this page alone. */
    private notify({ fromPeerId, refusedChannel }: ALNoneKeptReport): void {
        try {
            this.listenersByRoute.get(toRouteKey(refusedChannel))?.({
                peerId: fromPeerId,
                lateByMs: refusedChannel.origins[0].lateByMs
            });
        }
        catch (error) {
            console.error('Error notifying Rallar none-kept handler', error);
        }
    }
}

function toRouteKey({ topicId, typeId }: BrowserNoneKeptLosses.Route): string {
    return JSON.stringify([topicId ?? typeId, typeId]);
}

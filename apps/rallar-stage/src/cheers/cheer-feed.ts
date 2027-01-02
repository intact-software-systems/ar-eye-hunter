import type { RallarFacade, RallarMessage, RallarTypedMessageChannel } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { toError } from '@shared/resilience/to-error.ts';

export const CHEER_KINDS = ['clap', 'heart', 'star'] as const;
export type CheerKind = typeof CHEER_KINDS[number];

interface Cheer {
    readonly number: number;
    readonly kind: CheerKind;
}

/** At most one cheer goes out in this time; of the taps in between, the last one of each kind waits for its turn. */
const SEND_INTERVAL_MS = 400;
const SHOWN_MS = 2_000;
const MOST_SHOWN = 12;

/**
 * Cheers go between the devices only and live for a second: a lost one stays lost. Whoever sends them too fast fills
 * the places there are, and no more.
 */
export class CheerFeed {
    private readonly roomRef: GroupRef;
    private readonly channel: RallarTypedMessageChannel<CheerKind>;
    private readonly subscriptions = new SubscriptionScope();
    private readonly changes = new SynchronousNotifications<void>((error) => console.error('Cheers failed', error));
    private shown: readonly Cheer[] = [];
    private count = 0;

    constructor(rallar: RallarFacade, roomRef: GroupRef) {
        this.roomRef = roomRef;
        this.channel = rallar.messages.room<CheerKind>({
            topicId: 'room.stage.cheers',
            typeId: 'stage.cheer',
            purpose: 'live',
            access: 'members',
            publication: { cadenceMs: SEND_INTERVAL_MS, retainNewest: 1, drain: { messages: 1, bytes: 4_096 } },
            roomRef
        });
    }

    start(): void {
        this.subscriptions.add(this.channel.onRtc((kind, message) => this.receive(kind, message)));
    }

    stop(): void {
        this.subscriptions.unsubscribe();
    }

    readonly onChange = (listener: () => void): () => void => this.changes.subscribe(listener).unsubscribe;
    readonly getShown = (): readonly Cheer[] => this.shown;

    /** The sender sees its own cheer once it has left. */
    async send(kind: CheerKind): Promise<void> {
        try {
            const sent = await this.channel.sendRtc(kind, { resourceId: kind });
            const { lifecycle } = await sent.wait();
            if (lifecycle.state === 'transport-accepted') {
                this.show(kind);
            }
        }
        catch (error) {
            console.warn('The cheer is lost:', toError(error).message);
        }
    }

    private receive(kind: CheerKind, { raw }: RallarMessage<CheerKind>): void {
        const messageRoom = readALTargetGroupRef(raw);
        if (CHEER_KINDS.includes(kind) && messageRoom && isSameGroupRef(messageRoom, this.roomRef)) {
            this.show(kind);
        }
    }

    private show(kind: CheerKind): void {
        if (this.shown.length >= MOST_SHOWN) {
            return;
        }
        this.count += 1;
        const cheer = { number: this.count, kind };
        this.change([...this.shown, cheer]);
        setTimeout(() => this.change(this.shown.filter((other) => other !== cheer)), SHOWN_MS);
    }

    private change(shown: readonly Cheer[]): void {
        this.shown = shown;
        this.changes.publishLatest(undefined);
    }
}

import type { rallar } from '@shared-web/browser/rallar.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

/**
 * What the product of one way alone has, as far as the trial uses it. On the branch and under the other ways there is
 * none; the page of a way that has it is bundled with the product's own, by `../run/way-product-plugin.ts`.
 */
export const NARROW_RESENDS: NarrowResendsProduct | undefined = undefined;
export const EDGE_DELIVERY: EdgeDeliveryProduct | undefined = undefined;

export interface NarrowResendsProduct {
    readonly prototype: {
        toResend(input: { readonly msg: ALMessage; }): ALMessage | 'none' | undefined;
    };
}

export interface EdgeDeliveryProduct {
    /** They switch it on for the page's own sends, with its own default times. */
    readonly rtcDefaults: NonNullable<Parameters<typeof rallar.setDefaults>[0]>['rtc'];
    readonly copyTypeIds: readonly string[];
    readonly confirmationTypeIds: readonly string[];
    readonly delivery: { readonly prototype: EdgeDeliveryPrototype; };
    readonly senderLedger: { readonly prototype: EdgeSenderLedgerPrototype; };
    readonly carrier: { readonly prototype: EdgeCarrierPrototype; };
    /** Where joined confirmations go to a channel; `observe-full-channels.ts` watches it. */
    readonly submission: { readonly prototype: object; };
}

export interface EdgeDeliveryPrototype {
    /** Undefined for a send that goes today's way. */
    admitSend(message: ALMessage, carrierGap: string): Promise<ALOutboundEnqueueResult | undefined>;
    /** Called once for each copy, the first and each that goes again, just before the carrier is offered it. */
    toFrame(copy: EdgeProductCopy): ALMessage;
}

export interface EdgeProductCopy {
    /** Of the message, not of the frame. */
    readonly msgId: string;
    /** From 1. */
    readonly number: number;
    readonly recipients: readonly string[];
}

export interface EdgeSenderLedgerPrototype {
    acceptRefusal(msgId: string, copyNumber: number, nowMs: number): void;
    /** Answers whether it is the first that the copy left. */
    acceptDeparture(copy: Pick<EdgeProductCopy, 'msgId' | 'number'>, nowMs: number): boolean;
    takeDueWork(
        readRoomSessionIds: (message: ALMessage) => ReadonlySet<string> | undefined,
        nowMs: number
    ): object;
    readReceipt(msgId: string): { readonly endsAtMs: number | undefined; } | undefined;
}

export interface EdgeCarrierPrototype {
    enqueueLegIfAbsent(message: ALMessage, carrierGap: string): Promise<ALOutboundEnqueueResult>;
    enqueueUncharged(message: ALMessage): Promise<ALOutboundEnqueueResult>;
    /** Takes a frame back that waits in the carrier. */
    cancel(frameId: string, traceId: string): object | string | undefined;
}

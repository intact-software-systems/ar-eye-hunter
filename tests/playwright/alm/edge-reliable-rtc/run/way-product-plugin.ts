import type { Plugin } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const SETTING_PATH = /narrow-resend-setting\.ts$/;
const WAY_PRODUCT_PATH = /page\/way-product\.ts$/;
const NO_NARROW_RESEND = 'NARROW_RESEND: NarrowResendSetting | undefined = undefined;';

const NARROW_RESENDS_PRODUCT = `
export { RtcNarrowResends as NARROW_RESENDS } from '@shared/multicast/narrow-resend/rtc-narrow-resends.ts';
export const EDGE_DELIVERY = undefined;
`;

const EDGE_DELIVERY_PRODUCT = `
import {
    AL_EDGE_CONFIRMATION_TYPE_ID,
    AL_EDGE_COPY_TYPE_ID,
    AL_EDGE_EVERY_WAY_COPY_TYPE_ID,
    AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID
} from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { EDGE_DELIVERY_DEFAULT_POLICY } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { EdgeDelivery } from '@shared/alm/edge-delivery/edge-delivery.ts';
import { EdgeSenderLedger } from '@shared/alm/edge-delivery/edge-sender-ledger.ts';
import { RtcOutboundSubmission } from '@shared/multicast/rtc-outbound-submission.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
export const NARROW_RESENDS = undefined;
export const EDGE_DELIVERY = {
    rtcDefaults: { edgeDelivery: EDGE_DELIVERY_DEFAULT_POLICY },
    copyTypeIds: [AL_EDGE_COPY_TYPE_ID, AL_EDGE_EVERY_WAY_COPY_TYPE_ID],
    confirmationTypeIds: [AL_EDGE_CONFIRMATION_TYPE_ID, AL_EDGE_OTHER_WAY_CONFIRMATION_TYPE_ID],
    delivery: EdgeDelivery,
    senderLedger: EdgeSenderLedger,
    carrier: WebRtcOverlayMulticastManager,
    submission: RtcOutboundSubmission
};
`;

/** The page of Edge. It is not built where the product has no edge delivery. */
export function createEdgeDeliveryPlugin(): Plugin {
    return {
        name: 'edge-delivery',
        setup: ({ onLoad }) => {
            onLoad({ filter: WAY_PRODUCT_PATH }, ({ path }) => toWayProduct(path, EDGE_DELIVERY_PRODUCT));
        }
    };
}

/**
 * The page of M2Plus: its product ships without the narrow resend and its waits, those of `ends-joining`, so they are set
 * here. The receipt ends at the latest `endsAfterMs` after the first copy left.
 */
export function createNarrowResendPlugin(endsAfterMs: number): Plugin {
    return {
        name: 'narrow-resend',
        setup: ({ onLoad }) => {
            onLoad({ filter: WAY_PRODUCT_PATH }, ({ path }) => toWayProduct(path, NARROW_RESENDS_PRODUCT));
            onLoad({ filter: SETTING_PATH }, async ({ path }) => ({
                contents: toNarrowlyResendingProduct(await readFile(path, 'utf8'), endsAfterMs),
                loader: 'ts'
            }));
        }
    };
}

export function toNarrowlyResendingProduct(source: string, endsAfterMs: number): string {
    if (!source.includes(NO_NARROW_RESEND)) {
        throw new Error('The product does not state the narrow resend where the trial sets it.');
    }
    const setting = { wait: { initialMs: 500, minMs: 500, maxMs: 8_000, endsAfterMs } };
    return source.replace(
        NO_NARROW_RESEND,
        `NARROW_RESEND: NarrowResendSetting | undefined = ${JSON.stringify(setting)};`
    );
}

function toWayProduct(path: string, contents: string) {
    return { contents, loader: 'ts' as const, resolveDir: dirname(path) };
}

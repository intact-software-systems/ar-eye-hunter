import type { BrowserMessageInputValidator } from '@shared-web/browser/messages/browser-message-input-validator.ts';
import type { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import type { BrowserRallarMessageSubscriptions } from '@shared-web/browser/messages/browser-rallar-message-subscriptions.ts';
import {
    validateEdgeOrderSend,
    type EdgeOrderSendOptions
} from '@shared-web/browser/messages/edge-order/validate-edge-order-send.ts';
import type { BrowserNoneKeptLosses } from '@shared-web/browser/messages/none-kept/browser-none-kept-losses.ts';
import {
    validateBrowserLiveSend,
    type BrowserLiveSendOptions
} from '@shared-web/browser/messages/publication/validate-browser-live-send.ts';
import type {
    RallarRoomMessageChannelDefinition,
    RallarTopicSubscription,
    RallarTypedMessageChannel,
    RallarTypedMessageChannelDefinition,
    RallarTypedMessageSendOptions,
    RallarTypedPayloadListener,
    RallarTypedRtcSendOptions,
    RallarTypedWsSendOptions
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { BrowserChannelRecoveryOwners } from '@shared-web/browser/messages/tab-inbound/browser-channel-recovery-owners.ts';
import type { BrowserTypedChannelPolicy } from '@shared-web/browser/messages/to-browser-message-send-defaults.ts';
import type { BrowserTopicSubscriptions } from '@shared-web/browser/messages/topic-subscription/browser-topic-subscriptions.ts';
import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { throwRallarValidation, type RallarValidationIssue } from '@shared/api/rallar-validation.ts';

export namespace BrowserTypedMessageChannels {
    export interface Input {
        readonly inputValidator: BrowserMessageInputValidator;
        readonly sender: BrowserRallarMessageSender;
        readonly rtc: Pick<RallarMessagesOperations['rtc'], 'onMessage'>;
        readonly ws: Pick<RallarMessagesOperations['ws'], 'onMessage'>;
        readonly recoveryOwners: BrowserChannelRecoveryOwners;
        readonly topicSubscriptions: Pick<BrowserTopicSubscriptions, 'hold'>;
        /** Where an edge-ordered channel declares its topic and type, so its arrivals are sorted before a listener. */
        readonly edgeOrder: Pick<BrowserRallarMessageSubscriptions, 'declareEdgeOrder'>;
        /** Where a live channel declares who hears of its lost receivers. */
        readonly noneKeptLosses: Pick<BrowserNoneKeptLosses, 'declare'>;
    }
}

export class BrowserTypedMessageChannels {
    private readonly input: BrowserTypedMessageChannels.Input;

    public constructor(input: BrowserTypedMessageChannels.Input) {
        this.input = input;
    }

    public channel<T>(
        definition: RallarTypedMessageChannelDefinition
    ): RallarTypedMessageChannel<T> {
        const issues = [
            ...this.input.inputValidator.validateTypedChannel(definition),
            ...validateRoomlessChannelOrder(definition)
        ];
        if (issues.length > 0) {
            throwRallarValidation(issues);
        }
        return this.createChannel<T>(definition);
    }

    private createChannel<T>(definition: RallarTypedMessageChannelDefinition): RallarTypedMessageChannel<T> {
        const route = { topicId: definition.topicId, typeId: definition.typeId };
        if (definition.recovery !== undefined) {
            this.input.recoveryOwners.setOwner(route, definition.recovery);
        }
        if (definition.order === 'edge') {
            this.input.edgeOrder.declareEdgeOrder(route, definition);
        }
        if (definition.onNoneKept !== undefined) {
            this.input.noneKeptLosses.declare(route, definition.onNoneKept);
        }
        const policy: BrowserTypedChannelPolicy = {
            purpose: definition.purpose,
            access: definition.access,
            durability: definition.durability,
            onStorageUnavailable: definition.onStorageUnavailable ?? 'refuse',
            publication: definition.publication && decodeALPublicationPolicy(definition.publication).right,
            order: definition.order
        };
        return {
            send: async (payload, options: RallarTypedMessageSendOptions<T> = {}) =>
                await this.input.sender.sendTyped(toChannelSend({ ...options, ...route, payload }, policy), policy),
            sendRtc: async (payload, options: RallarTypedRtcSendOptions<T> = {}) =>
                await this.input.sender.sendRtc(toChannelSend({ ...options, ...route, payload }, policy), policy),
            sendWs: async (payload, options: RallarTypedWsSendOptions<T> = {}) =>
                await this.input.sender.sendWs(toChannelSend({ ...options, ...route, payload }, policy), policy),
            onRtc: (listener) => {
                throwIfGrantedRtc(policy);
                return this.input.rtc.onMessage<T>(route, async (message) => {
                    await listener(message.payload, message);
                });
            },
            onWs: (listener) =>
                this.input.ws.onMessage<T>(route, async (message) => {
                    await listener(message.payload, message);
                }),
            subscribe: () => throwUnsupportedSubscribe()
        };
    }

    public room<T>(definition: RallarRoomMessageChannelDefinition): RallarTypedMessageChannel<T> {
        const issues = [
            ...this.input.inputValidator.validateRoomChannel(definition),
            ...this.input.inputValidator.validateTypedChannel(definition)
        ];
        if (issues.length > 0) {
            throwRallarValidation(issues);
        }
        const channel = this.createChannel<T>(definition);
        const roomDefaults = {
            roomId: definition.roomRef ? undefined : definition.roomId,
            roomRef: definition.roomRef
        };

        return {
            send: async (payload, options: RallarTypedMessageSendOptions<T> = {}) =>
                await channel.send(payload, {
                    ...roomDefaults,
                    strategy: options.strategy ?? 'rtc-with-ws-fallback',
                    ...options
                }),
            sendRtc: async (payload, options: RallarTypedRtcSendOptions<T> = {}) =>
                await channel.sendRtc(payload, {
                    ...roomDefaults,
                    ...options
                }),
            sendWs: async (payload, options: RallarTypedWsSendOptions<T> = {}) =>
                await channel.sendWs(payload, {
                    ...roomDefaults,
                    scope: options.scope ?? 'room',
                    ...options
                }),
            onRtc: (listener) => channel.onRtc(listener),
            onWs: (listener) => channel.onWs(listener),
            subscribe: (listener) => this.subscribeRoomTopic(definition, channel, listener)
        };
    }

    private subscribeRoomTopic<T>(
        definition: RallarRoomMessageChannelDefinition,
        channel: RallarTypedMessageChannel<T>,
        listener: RallarTypedPayloadListener<T>
    ): RallarTopicSubscription {
        const { roomRef, topicId } = definition;
        if (definition.access !== 'granted' || roomRef === undefined || topicId === undefined) {
            return throwUnsupportedSubscribe();
        }
        const removeWsListener = channel.onWs(async (payload, message) => {
            if (isRoomFrame(message.raw, roomRef)) {
                await listener(payload, message);
            }
        });
        // Not `onRtc`, which a granted channel refuses: only its own room's admitted granted multicast reaches here.
        const removeRtcListener = this.input.rtc.onMessage<T>(
            { topicId, typeId: definition.typeId },
            async (message) => {
                if (message.raw.targets?.mode === 'multicast' && isRoomFrame(message.raw, roomRef)) {
                    await listener(message.payload, message);
                }
            }
        );
        // The token's end detaches both, so a page that subscribes again after a refusal hears each copy once.
        const token = this.input.topicSubscriptions.hold({ roomRef, topicId }, () => {
            removeWsListener();
            removeRtcListener();
        });
        return {
            status: () => token.status(),
            wait: async () => await token.wait(),
            unsubscribe: async () => await token.unsubscribe()
        };
    }
}

/** A granted room channel's frame targets its room: another room's frame, or one naming no room, is never its. */
function isRoomFrame(message: ALMessage, roomRef: GroupRef): boolean {
    const targetRoomRef = readALTargetGroupRef(message);
    return targetRoomRef !== undefined && isSameGroupRef(targetRoomRef, roomRef);
}

/**
 * The send a channel hands its sender. A live channel's and an edge-ordered channel's are refused here, where the
 * policy is known, before a handle opens and before an edge-ordered send takes a position.
 */
function toChannelSend<TSend extends BrowserLiveSendOptions & EdgeOrderSendOptions>(
    send: TSend,
    policy: BrowserTypedChannelPolicy
): TSend {
    const issues = [
        ...(policy.publication === undefined ? [] : validateBrowserLiveSend(send)),
        ...(policy.order === 'edge' ? validateEdgeOrderSend(send) : [])
    ];
    if (issues.length > 0) {
        throwRallarValidation(issues);
    }
    return send;
}

/**
 * An edge-ordered stream is one channel in one room. A `room(...)` send always has one, the room it names or the
 * page's default or current room; a `channel(...)` send need not, so `channel(...)` takes no order.
 */
function validateRoomlessChannelOrder(
    definition: RallarTypedMessageChannelDefinition
): readonly RallarValidationIssue[] {
    return definition.order === undefined
        ? []
        : [{ path: '$.order', code: 'unsupported', message: 'Only a room channel is edge-ordered: use room(...).' }];
}

/** The server holds an election per room and topic, and only a granted topic's audience asks for one. */
function throwUnsupportedSubscribe(): never {
    return throwRallarValidation([{
        path: '$.access',
        code: 'unsupported',
        message: 'Only a granted room channel with a roomRef subscribes: an election is held per room and topic.'
    }]);
}

/** A granted channel's RTC copies reach its `subscribe(listener)` only, which judges them per room and token. */
function throwIfGrantedRtc(policy: BrowserTypedChannelPolicy): void {
    if (policy.access === 'granted') {
        throwRallarValidation([{
            path: '$.access',
            code: 'unsupported',
            message: 'A granted channel\'s RTC copies reach subscribe(listener) only; onRtc is not offered.'
        }]);
    }
}

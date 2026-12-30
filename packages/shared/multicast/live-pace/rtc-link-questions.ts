import { WayQuestion } from '../../alm/outbound/publication/way-question.ts';
import { isHeartbeatMessage, toPacingPing } from '../../services/web-rtc-heartbeat-service.ts';
import type { QRtcDataChannel } from '../../webrtc/qrtc-data-channel.ts';

const PING_TYPE = 'ping';
const CALLBACK_ID = 'live-pace';

export namespace RtcLinkQuestions {
    export type Channel = Pick<QRtcDataChannel, 'sendJson' | 'onRtcMessageDo'>;

    export interface Input {
        readonly readChannel: (peerId: string) => Channel | undefined;
        readonly nowMs: () => number;
    }
}

interface AskedLink {
    readonly channel: RtcLinkQuestions.Channel;
    readonly question: WayQuestion;
    nonce: number;
    /** The channel was too full to take the last question, which says as much as a late answer; it is asked again. */
    isQuestionRefused: boolean;
}

/** Asks each peer link with the platform's own ping, which the other side answers whether or not it paces anything. */
export class RtcLinkQuestions {
    readonly #input: RtcLinkQuestions.Input;
    readonly #links = new Map<string, AskedLink>();

    constructor(input: RtcLinkQuestions.Input) {
        this.#input = input;
    }

    /** Asks each link that has no open question; a link that is no longer among them is forgotten. */
    ask(peerIds: readonly string[]): void {
        [...this.#links.keys()].filter((peerId) => !peerIds.includes(peerId)).forEach((peerId) =>
            this.#links.delete(peerId)
        );
        for (const peerId of peerIds) {
            const link = this.#readLink(peerId);
            if (link !== undefined && !link.question.isOpen()) {
                link.nonce += 1;
                link.isQuestionRefused = link.channel.sendJson(toPacingPing(link.nonce)).status === 'dropped';
                if (!link.isQuestionRefused) {
                    link.question.recordAsked(this.#input.nowMs());
                }
            }
        }
    }

    isBusy(peerId: string): boolean {
        const link = this.#links.get(peerId);
        return link !== undefined && (link.isQuestionRefused || link.question.isAnswerLate(this.#input.nowMs()));
    }

    /** A connection that took another's place starts anew, with a way of its own. */
    #readLink(peerId: string): AskedLink | undefined {
        const channel = this.#input.readChannel(peerId);
        const known = this.#links.get(peerId);
        if (channel === undefined || known?.channel === channel) {
            return known;
        }
        const link: AskedLink = { channel, question: new WayQuestion(), nonce: 0, isQuestionRefused: false };
        this.#links.set(peerId, link);
        channel.onRtcMessageDo(CALLBACK_ID, {
            onMessage: async (message) => {
                if (
                    isHeartbeatMessage(message) && message.pingType === 'pong' &&
                    message.ts === toPacingPing(link.nonce).ts
                ) {
                    link.question.recordAnswered(this.#input.nowMs());
                }
            }
        }, PING_TYPE);
        return link;
    }
}

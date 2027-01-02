import type { RallarTypedMessageChannel } from '@shared-web/browser/rallar.ts';
import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import { isNewerLine } from '../show/guest-line.ts';
import { decodeStageLine, type GuestScene, type Scene, type StageLine } from '../show/scene.ts';
import { RepeatedSend } from './repeated-send.ts';
import { readTabCopy, writeTabCopy } from './tab-copy.ts';

export namespace StageTurn {
    export interface Kept {
        readonly turnId: number;
        /** The page once had the right to send in this turn. It stays true while the page is away for a moment. */
        readonly isReady: boolean;
        /** What the guest has written but not sent. */
        readonly draft: string;
        /** The guest's last line; null before the first. */
        readonly line: StageLine | null;
    }

    export interface State extends Kept {
        /** The host's page has the line, and with it everyone who follows or comes later. */
        readonly isLineShown: boolean;
    }

    export interface Input {
        readonly channel: Pick<RallarTypedMessageChannel<ApiJsonObject>, 'send'>;
        readonly roomId: string;
        readonly principalId: string;
        changed(): void;
    }

    export interface Surroundings {
        readonly scene: Scene | undefined;
        /** This page is in the room and knows that it has the right to. */
        readonly canSend: boolean;
    }
}

/**
 * This guest's own turn on stage. A line goes straight to everyone. The phone sends it again until the show that comes
 * from the host has it: a receipt would tell only of the pages that were there at that moment.
 */
export class StageTurn {
    private readonly input: StageTurn.Input;
    private readonly sends = new RepeatedSend();
    private kept: StageTurn.Kept | undefined;
    private scene: GuestScene | undefined;
    private canSend = false;

    constructor(input: StageTurn.Input) {
        this.input = input;
        this.kept = readTabCopy(this.toKeptKey(), decodeKept);
    }

    /** Undefined while this guest is not on stage. */
    getState(): StageTurn.State | undefined {
        const { kept, scene } = this;
        return kept && scene && {
            ...kept,
            isLineShown: kept.line !== null && !isNewerLine(kept.line, scene)
        };
    }

    write(draft: string): void {
        this.change({ draft });
    }

    /** Above every line of this turn, also one from another tab of this guest. */
    say(text: string): void {
        const used = [this.kept?.line, this.scene?.line].map((line) => line?.order ?? 0);
        this.change({ draft: '', line: { order: Math.max(Date.now(), ...used.map((order) => order + 1)), text } });
    }

    follow({ scene, canSend }: StageTurn.Surroundings): void {
        this.canSend = canSend;
        // A page that has just loaded knows no scene yet, and keeps what it wrote before.
        if (scene) {
            this.scene = scene.kind === 'guest' && scene.principalId === this.input.principalId ? scene : undefined;
            if (this.scene && this.scene.turnId !== this.kept?.turnId) {
                this.keep({ turnId: this.scene.turnId, isReady: false, draft: '', line: null });
            }
        }
        if (this.scene && this.kept && canSend && !this.kept.isReady) {
            this.keep({ ...this.kept, isReady: true });
        }
        this.sendMissing();
    }

    stop(): void {
        this.sends.stop();
    }

    private change(change: Partial<StageTurn.Kept>): void {
        if (this.kept) {
            this.keep({ ...this.kept, ...change });
            this.sendMissing();
            this.input.changed();
        }
    }

    private keep(kept: StageTurn.Kept): void {
        this.kept = kept;
        writeTabCopy(this.toKeptKey(), kept);
    }

    private sendMissing(): void {
        const { kept, scene, canSend } = this;
        const line = kept?.line;
        this.sends.follow(
            scene && line && canSend && isNewerLine(line, scene)
                ? {
                    key: String(line.order),
                    send: () =>
                        this.input.channel.send({ turnId: scene.turnId, line: { ...line } }, {
                            strategy: 'rtc-with-ws-fallback'
                        })
                }
                : undefined
        );
    }

    private toKeptKey(): string {
        return 'rallar-stage.on-stage.' + this.input.roomId;
    }
}

function decodeKept(copy: ApiJsonValue): StageTurn.Kept | undefined {
    if (!isApiJsonObject(copy)) {
        return undefined;
    }
    const { turnId, isReady, draft } = copy;
    const line = copy.line === null ? null : decodeStageLine(copy.line);
    return typeof turnId === 'number' && typeof isReady === 'boolean' && typeof draft === 'string' && line !== undefined
        ? { turnId, isReady, draft, line }
        : undefined;
}

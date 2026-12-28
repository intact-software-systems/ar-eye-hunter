import type { PageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { LostStart } from '../match/lost-start.ts';
import { TownMatchGame } from '../match/presentation/town-match-game.ts';
import { TownMatchSession } from '../match/town-match-session.ts';
import type { TownMatchState } from '../match/town-match.ts';
import type { GuestConnectionDiagnostics } from './guest-connection-diagnostics.ts';
import { LostStartNotice } from './lost-start-notice.ts';

/** Owns the current room's match lifetime independently of social-panel rerenders. */
export namespace OnlineMatch {
    export interface Input {
        readonly root: HTMLElement;
        readonly browser: RallarFacade;
        /** The town whose match the page shows. */
        readonly selectedTown: () => GroupRef | undefined;
        /** Told at each change of the room's match whether the page is at a safe point to reload. */
        readonly pageReload: PageReloadAtSafePoint;
        readonly onLeave: () => void;
        readonly onSolo: () => void;
        readonly diagnostics?: GuestConnectionDiagnostics;
    }
    export interface Button {
        readonly label: string;
        readonly action: () => void;
        readonly disabled: boolean;
    }
}

type CompletedRound = Pick<TownMatchState, 'matchId' | 'results'>;

/** The finished round whose winners the page may still name, until the match moves on or the round counts as interrupted. */
export function resolveCompletedRound(
    previous: CompletedRound | undefined,
    match: TownMatchState | undefined
): CompletedRound | undefined {
    if (match?.phase === 'finished') {
        return { matchId: match.matchId, results: match.results };
    }
    return match ? undefined : previous;
}

export class OnlineMatch {
    private renderKey = '';
    private completedRound: CompletedRound | undefined;

    get lastConfirmedResults(): TownMatchState['results'] | undefined {
        return this.completedRound?.results;
    }
    private session: TownMatchSession | undefined;
    private unsubscribe: (() => void) | undefined;
    private game: TownMatchGame | undefined;
    private lostStart = new LostStart();
    private readonly lostStartNotice = new LostStartNotice();

    private readonly root: HTMLElement;
    private readonly browser: RallarFacade;
    private readonly selectedTown: OnlineMatch.Input['selectedTown'];
    private readonly pageReload: PageReloadAtSafePoint;
    private readonly onLeave: () => void;
    private readonly onSolo: () => void;
    private readonly diagnostics: GuestConnectionDiagnostics | undefined;

    constructor(input: OnlineMatch.Input) {
        const { root, browser, onLeave, onSolo } = input;
        this.root = root;
        this.browser = browser;
        this.selectedTown = input.selectedTown;
        this.pageReload = input.pageReload;
        this.onLeave = onLeave;
        this.onSolo = onSolo;
        this.diagnostics = input.diagnostics;
    }

    reconcile(): void {
        const room = this.selectedTown();
        if (this.session && (!room || !isSameGroupRef(this.session.roomRef, room))) {
            this.stop();
        }
        if (room && !this.session) {
            this.session = new TownMatchSession({
                browser: this.browser,
                timers: createDefaultTimers(),
                subtle: crypto.subtle,
                newMatchId: () => crypto.randomUUID()
            }, { applicationId: room.applicationId, workspaceId: room.workspaceId, groupId: room.groupId });
            this.unsubscribe = this.session.onChange(() => this.render());
            this.session.start();
        }
        this.render();
    }

    /** The page leaves its match for the lobby or solo play, whose state is not the match's to judge. */
    stop(): void {
        this.pageReload.reloadIfSafe(false);
        this.unsubscribe?.();
        this.game?.stop();
        this.session?.stop();
        this.unsubscribe = undefined;
        this.game = undefined;
        this.session = undefined;
        this.lostStart = new LostStart();
        this.lostStartNotice.remove();
        this.renderKey = '';
        this.root.querySelector('#online-game')?.remove();
        const lobby = this.root.querySelector<HTMLElement>('.online');
        if (lobby) {
            lobby.hidden = false;
        }
    }

    private render(): void {
        const session = this.session;
        if (!session) {
            // Outside a room the page holds no round to drop.
            this.pageReload.reloadIfSafe(true);
            return;
        }
        this.pageReload.reloadIfSafe(session.isAtReloadSafePoint());
        const controls = this.root.querySelector<HTMLElement>('#match-controls');
        if (!controls) {
            return;
        }
        const view = session.getView();
        this.lostStart.observe(view);
        this.lostStartNotice.show(controls, this.lostStart.toText());
        const match = view.match;
        this.completedRound = resolveCompletedRound(this.completedRound, match);
        this.renderGame(view);
        this.diagnostics?.display(view);
        const key = JSON.stringify([
            this.game?.isReady(),
            this.game?.getError(),
            view.available,
            view.isDirector,
            view.waitingForLobbyPeers,
            view.error,
            view.appointmentEligibility,
            view.appointing,
            match?.matchId,
            match?.phase,
            match?.members
        ]);
        if (key === this.renderKey && controls.childElementCount > 0) {
            return;
        }
        this.renderKey = key;
        this.renderControls(controls, session, view);
    }

    private renderControls(controls: HTMLElement, session: TownMatchSession, view: TownMatchSession.View): void {
        const match = view.match;
        const ready = match?.members.find((member) => member.id === view.localId)?.ready;
        controls.replaceChildren();
        const status = document.createElement('p');
        status.textContent = view.error || this.game?.getError() ||
            (view.waitingForLobbyPeers
                ? 'Waiting for friends to connect. If a friend cannot ready up, reload Grumpy Town on their device.'
                : match && !this.game?.isReady()
                ? 'Preparing the town…'
                : match
                ? `${match.members.filter((member) => member.ready).length}/${match.members.length} ready · ${
                    view.isDirector ? 'You direct this match' : 'Player-hosted match'
                }`
                : view.appointing
                ? 'Appointing your browser as host…'
                : view.appointmentEligibility.allowed
                ? 'Appoint a player to direct this match.'
                : view.appointmentEligibility.reason ?? 'Waiting for an eligible host.');
        controls.append(status);
        if (!match || !view.available) {
            this.addButton(controls, {
                label: 'Host match',
                action: () => {
                    void session.appoint();
                },
                disabled: view.appointing || !view.appointmentEligibility.allowed
            });
        }
        if (match?.phase === 'lobby') {
            this.addButton(controls, {
                label: ready ? 'Not ready' : 'Ready',
                action: () => {
                    void session.act({ kind: 'ready', ready: !ready });
                },
                disabled: !view.available || !this.game?.isReady()
            });
            if (view.isDirector) {
                this.addButton(controls, {
                    label: 'Start round',
                    action: () => {
                        void this.lostStart.press(match, () => session.act({ kind: 'start' }));
                    },
                    disabled: !this.game?.isReady() || match.members.length < 2 ||
                        !match.members.every((member) => member.ready)
                });
            }
        }
    }

    private renderGame(view: TownMatchSession.View): void {
        const playing = view.match && view.match.phase !== 'lobby';
        const lobby = this.root.querySelector<HTMLElement>('.online');
        if (lobby) {
            lobby.hidden = Boolean(playing);
        }
        if (view.match && !this.game && this.session) {
            const root = document.createElement('div');
            root.id = 'online-game';
            this.root.append(root);
            this.game = new TownMatchGame({
                root,
                session: this.session,
                onLeave: this.onLeave,
                onSolo: this.onSolo
            });
        }
        this.game?.setVisible(Boolean(playing));
    }

    private addButton(root: HTMLElement, definition: OnlineMatch.Button): void {
        const button = document.createElement('button');
        button.textContent = definition.label;
        button.disabled = definition.disabled;
        button.onclick = definition.action;
        root.append(button);
    }
}

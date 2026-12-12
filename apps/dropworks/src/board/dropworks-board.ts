import { hasOneLineChallenge, isOneLine, standardBoard, withDifficulty } from '../challenges/one-line.ts';
import { BellRelay, BELL_RELAY_LAYOUTS } from '../challenges/bell-relay.ts';
import { FIXED_CHALLENGES, resolveChallenge } from '../challenges/challenge-catalog.ts';
import type { Challenge } from '../challenges/challenge-catalog.ts';
import type { ChallengeWorld, WorldMotion } from '../challenges/challenge-world.ts';
import { FERRY_INK_LIMIT, ferryInkUsed } from '../challenges/last-ferry-across.ts';
import { computeSurpriseBoard } from '../challenges/postcard-layout.ts';
import type { BoardStroke } from '../drawing/ink.ts';
import type { DrawingScene, SceneEdition } from '../scene/drawing-scene.ts';
import type { BoardPage } from './board-page.ts';
import { BoardViewport } from './board-viewport.ts';
import { DrawingInput } from './drawing-input.ts';
import { DropSimulation } from './drop-simulation.ts';
import { initDropButton } from './init-drop-button.ts';
import { SoloPlay } from './solo-play.ts';

export namespace DropworksBoard {
    /** How the board is played: alone, or in a shared workshop. A call that acts on the board names it. */
    export interface Play {
        canDraw(board: DropworksBoard): boolean;
        /** Reserves the stroke a pointer starts; undefined refuses the pointer. */
        beginStroke(board: DropworksBoard): DrawingInput.Reservation | undefined;
        previewStroke(stroke: BoardStroke): void;
        finishStroke(
            board: DropworksBoard,
            stroke: BoardStroke | undefined,
            reservation: DrawingInput.Reservation
        ): void;
        /** A simulated frame was drawn. */
        showFrame(world: ChallengeWorld, nowMs: number): void;
        finishDrop(board: DropworksBoard, result: string): void;
        undo(board: DropworksBoard): void;
        toggleDrop(board: DropworksBoard): void;
        chooseBoard(board: DropworksBoard, key: string): void;
        /** The result the latest drop ended on, or an empty string. */
        getResult(board: DropworksBoard): string;
        /** Sets the drop and undo buttons and the overlay's busy state. */
        showControls(board: DropworksBoard): void;
    }

    export interface Dependencies {
        readonly page: BoardPage;
        readonly scene: DrawingScene;
        /** Ends every listener the board registers. */
        readonly signal: AbortSignal;
    }
}

const SCENE_EDITIONS: readonly string[] = ['painted', 'blueprint', 'print'] satisfies readonly SceneEdition[];

/**
 * The board on the page: the challenge, its shown ink, the pointer overlay, the drop and the scene. Solo play decides
 * what the controls do until a shared workshop takes the board over.
 */
export class DropworksBoard {
    readonly page: BoardPage;
    readonly scene: DrawingScene;
    readonly input: DrawingInput;
    readonly player: DropSimulation;
    private readonly viewport: BoardViewport;
    private readonly observer: ResizeObserver;
    /** Each challenge keeps the solo player's strokes while another is shown. */
    private readonly drafts = new Map<string, BoardStroke[]>();
    private play: DropworksBoard.Play = new SoloPlay();
    private challenge: Challenge = FIXED_CHALLENGES.drawbridge;
    private strokes: BoardStroke[] = [];
    private motion: WorldMotion | null = null;
    private lost = false;

    constructor(dependencies: DropworksBoard.Dependencies) {
        const { page, scene, signal } = dependencies;
        this.page = page;
        this.scene = scene;
        const canvas = page.drawing;
        this.viewport = new BoardViewport({
            elements: { playArea: page.playArea, canvas, fullScreen: page.fullScreen, showTools: page.showTools },
            signal
        });
        this.input = new DrawingInput({
            elements: { canvas, palette: page.palette },
            viewport: this.viewport,
            signal,
            callbacks: {
                canDraw: () => this.canDraw(),
                begin: () => this.canDraw() && !this.lost ? this.play.beginStroke(this) : undefined,
                changed: () => this.refresh(false),
                preview: (points, style) => this.play.previewStroke({ points, style }),
                finish: (stroke, reservation) => this.play.finishStroke(this, stroke, reservation)
            }
        });
        this.player = new DropSimulation({
            frames: { request: (frame) => requestAnimationFrame(frame), cancel: (id) => cancelAnimationFrame(id) },
            nowMs: () => performance.now(),
            onFrame: (world, nowMs) => {
                scene.draw(world);
                this.play.showFrame(world, nowMs);
            },
            onFinish: (result) => this.play.finishDrop(this, result)
        });
        this.observer = new ResizeObserver(() => this.resize());
        this.listen(signal);
        this.selectChallenge(page.challenge.value);
        this.observer.observe(page.board);
        this.resize();
    }

    boardKey = 'drawbridge';

    showComicResult(result: string, motion: WorldMotion | null): void {
        const beat = this.page.comicBeat;
        const poses = (motion ?? this.motion)?.props;
        const prop = poses?.pancake ?? poses?.['blue-marble'];
        if (prop) {
            beat.style.setProperty('--landing-x', prop[0] / 16 * 100 + '%');
            beat.style.setProperty('--landing-y', (1 - prop[1] / 9) * 100 + '%');
        }
        beat.dataset.result = result;
    }

    getChallenge(): Challenge {
        return this.challenge;
    }

    getStrokes(): readonly BoardStroke[] {
        return this.strokes;
    }

    canDraw(): boolean {
        return this.play.canDraw(this);
    }

    /** A shared workshop decides what the board's controls do from now on. */
    enterWorkshop(play: DropworksBoard.Play): void {
        this.player.pause();
        this.play = play;
    }

    addStroke(stroke: BoardStroke): void {
        this.strokes.push(stroke);
    }

    removeLatestStroke(): void {
        this.strokes.pop();
    }

    /** Shows the room's confirmed ink in place of the board's own. */
    replaceStrokes(strokes: BoardStroke[]): void {
        this.strokes = strokes;
    }

    /** Shows another seat's drop motion in place of the local simulation; null returns to the simulation. */
    showMotion(motion: WorldMotion | null): void {
        this.motion = motion;
        this.render();
    }

    startDrop(): void {
        if (isOneLine(this.boardKey)) this.drafts.delete(this.boardKey);
        this.player.start(createChallengeWorld(this.challenge, this.strokes));
    }

    /** Shows a challenge with its kept strokes; a key no challenge has leaves the board as it is. */
    selectChallenge(board: string): void {
        const key = standardBoard(board);
        const challenge = resolveChallenge(board);
        if (challenge === undefined) {
            return;
        }
        this.boardKey = board;
        this.challenge = challenge;
        this.page.difficulty.closest('label')!.hidden = !hasOneLineChallenge(key);
        this.page.difficulty.value = isOneLine(board) ? 'hard' : 'standard';
        this.page.comicBeat.removeAttribute('data-result');
        this.page.shuffleRelay.hidden = challenge.kind !== 'relay';
        if (challenge.kind === 'relay') {
            const option = this.page.challenge.querySelector<HTMLOptionElement>('[data-relay]');
            if (option) {
                option.value = key;
            }
        }
        this.offerPostcard(key, challenge);
        this.page.challenge.value = key;
        this.player.pause();
        this.input.clearPointer();
        this.input.paint();
        this.player.clear();
        this.strokes = this.drafts.get(board) ?? [];
        this.drafts.set(board, this.strokes);
        this.showChallengeText(key, challenge);
        this.scene.setChallenge(key, createChallengeWorld(challenge, []));
        this.scene.setEdition(this.readEdition());
        this.refresh();
    }

    refresh(updateInk = true): void {
        const { page, input } = this;
        if (updateInk) {
            this.scene.setStrokes(this.strokes);
        }
        this.render();
        this.play.showControls(this);
        const canDraw = this.canDraw();
        page.drawing.setAttribute('aria-disabled', String(!canDraw));
        page.count.textContent = this.strokes.length + (this.strokes.length === 1 ? ' shape' : ' shapes');
        if (page.challenge.value === 'ferry') {
            const used = ferryInkUsed(this.strokes);
            const ink = used > FERRY_INK_LIMIT ? 'over budget' : 'used';
            page.count.textContent += ' · ' + used.toFixed(1) + '/' + FERRY_INK_LIMIT + ' ink ' + ink;
        }
        for (const button of input.buttons) {
            button.disabled = !canDraw || input.isDrawing();
        }
    }

    close(): void {
        this.viewport.close();
        this.input.reset();
        this.player.pause();
        this.observer.disconnect();
        this.scene.dispose();
    }

    private render(): void {
        if (this.motion !== null) {
            this.scene.drawMotion(this.motion);
        }
        else {
            this.scene.draw(this.player.world);
        }
    }

    private listen(signal: AbortSignal): void {
        const { page } = this;
        page.undo.addEventListener('click', () => this.play.undo(this), { signal });
        initDropButton({ button: page.drop, activate: () => this.play.toggleDrop(this), signal });
        page.hint.addEventListener('click', () => this.toggleHint(), { signal });
        page.edition.addEventListener('change', () => this.showEdition(), { signal });
        page.difficulty.addEventListener('change', () => {
            this.play.chooseBoard(this, withDifficulty(page.challenge.value, page.difficulty.value === 'hard'));
        }, { signal });
        const navigate = (direction: number): void => {
            const { options, selectedIndex } = page.challenge;
            const key = options[(selectedIndex + direction + options.length) % options.length].value;
            this.play.chooseBoard(this, withDifficulty(key, isOneLine(this.boardKey)));
        };
        page.previousBoard.addEventListener('click', () => navigate(-1), { signal });
        page.nextBoard.addEventListener('click', () => navigate(1), { signal });
        page.shuffleRelay.addEventListener('click', () => {
            const others = BELL_RELAY_LAYOUTS.filter((layout) => layout.key !== page.challenge.value);
            const next = others[Math.floor(Math.random() * others.length)];
            const key = withDifficulty(next.key, isOneLine(this.boardKey));
            this.drafts.delete(key);
            this.play.chooseBoard(this, key);
        }, { signal });
        page.surprise.addEventListener('click', () => this.chooseSurprise(), { signal });
        page.challenge.addEventListener('change', () => this.play.chooseBoard(this, withDifficulty(page.challenge.value, isOneLine(this.boardKey))), { signal });
        const element = this.scene.renderer.domElement;
        element.addEventListener('webglcontextlost', (event) => this.loseGraphics(event), { signal });
        element.addEventListener('webglcontextrestored', () => this.restoreGraphics(), { signal });
    }

    private chooseSurprise(): void {
        const key = computeSurpriseBoard(this.page.challenge.value, Math.random, this.play.getResult(this));
        this.drafts.delete(key);
        this.play.chooseBoard(this, key);
    }

    private toggleHint(): void {
        const { hint, hintText } = this.page;
        hintText.hidden = !hintText.hidden;
        hint.setAttribute('aria-expanded', String(!hintText.hidden));
    }

    private showEdition(): void {
        const edition = this.readEdition();
        this.page.board.dataset.edition = edition;
        this.scene.setEdition(edition);
        this.render();
    }

    private readEdition(): SceneEdition {
        const value = this.page.edition.value;
        return isSceneEdition(value) ? value : 'painted';
    }

    private loseGraphics(event: Event): void {
        event.preventDefault();
        this.lost = true;
        this.player.pause();
        this.page.status.textContent = 'Graphics paused. Waiting for graphics to recover.';
    }

    private restoreGraphics(): void {
        this.lost = false;
        this.resize();
        this.page.status.textContent = 'Graphics restored.';
        const world = this.player.world;
        if (world !== undefined && !world.result) {
            this.player.resume();
        }
    }

    private resize(): void {
        const canvas = this.page.drawing;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const ratio = Math.min(devicePixelRatio, 2);
        canvas.width = Math.max(1, Math.round(width * ratio));
        canvas.height = Math.max(1, Math.round(height * ratio));
        this.scene.resize(width, height);
        this.render();
        this.input.paint();
    }

    /** A postcard has one picker option, renamed for each layout; the strokes of the layout it replaces are dropped. */
    private offerPostcard(key: string, challenge: Challenge): void {
        if (challenge.kind !== 'postcard') {
            return;
        }
        const picker = this.page.challenge;
        let option = picker.querySelector<HTMLOptionElement>('[data-postcard]');
        if (option === null) {
            option = document.createElement('option');
            option.dataset.postcard = '';
            picker.append(option);
        }
        if (option.value !== key) {
            this.drafts.delete(option.value);
        }
        option.value = key;
        option.textContent = challenge.title;
    }

    private showChallengeText(key: string, challenge: Challenge): void {
        const page = this.page;
        page.title.textContent = challenge.title;
        document.title = 'Dropworks';
        page.objective.textContent = challenge.objective;
        page.board.setAttribute('aria-label', challenge.title + ' puzzle');
        page.board.dataset.challenge = key;
        page.board.dataset.scene = challenge.kind === 'postcard' ? challenge.layout.scene : challenge.kind === 'relay' ? 'relay' : key;
        page.hintText.textContent = challenge.hint;
        page.hintText.hidden = true;
        page.hint.setAttribute('aria-expanded', 'false');
        page.outcome.hidden = true;
        page.phase.textContent = 'Drawing';
        page.drop.textContent = 'Drop shapes ↓';
        page.status.textContent = isOneLine(this.boardKey) ? 'One continuous line. Undo to redraw before dropping.'
            : 'Draw anywhere on the board, then drop your shapes together.';
    }
}

function createChallengeWorld(challenge: Challenge, strokes: readonly BoardStroke[]): ChallengeWorld {
    if (challenge.kind === 'relay') {
        return new BellRelay(strokes, challenge.layout);
    }
    return challenge.kind === 'fixed' ? new challenge.World(strokes) : new challenge.World(strokes, challenge.layout);
}

function isSceneEdition(value: string): value is SceneEdition {
    return SCENE_EDITIONS.includes(value);
}

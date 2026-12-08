import { BoardViewport } from './board/board-viewport.ts';
import { DrawingInput } from './board/drawing-input.ts';
import { DropSimulation } from './board/drop-simulation.ts';
import { initDropButton } from './board/init-drop-button.ts';
import { FIXED_CHALLENGES, resolveChallenge } from './challenges/challenge-catalog.ts';
import { toWorldMotion } from './challenges/challenge-world.ts';
import { computeSurpriseBoard } from './challenges/postcard-layout.ts';
import { MAX_SHAPES, toBoardStroke, toDrawingInk } from './drawing/ink.ts';
import { DrawingScene } from './scene/drawing-scene.ts';

const board = document.querySelector('#board');
const canvas = document.querySelector('#drawing');
const drop = document.querySelector('#drop');
const undo = document.querySelector('#undo');
const status = document.querySelector('#status');
const phase = document.querySelector('#phase');
const outcome = document.querySelector('#outcome');
const count = document.querySelector('#count');
const hint = document.querySelector('#hint');
const hintText = document.querySelector('#hint-text');
const events = new AbortController();
const listen = { signal: events.signal };
const drafts = new Map();
const surprise = document.querySelector('#surprise');
const challengeSelect = document.querySelector('#challenge');
let challenge = FIXED_CHALLENGES.drawbridge;
let strokes = [];
let lost = false;

function start() {
    let scene;
    try {
        scene = new DrawingScene(document.querySelector('#scene'));
    }
    catch {
        status.textContent = 'This device could not start WebGL. Enable hardware acceleration or try another browser.';
        return;
    }

    let workshop;
    let onlineMode;
    let onlineEpoch;
    let inkSignature;
    let remoteMotion;
    let lastSent = 0;
    let waiting = false;
    let drawingProblem;
    const roomStatus = document.querySelector('#room-status');
    const startRoom = document.querySelector('#multiplayer');
    const leaveRoom = document.querySelector('#leave-room');
    const invite = document.querySelector('#invite');
    const invitation = new URLSearchParams(location.hash.slice(1));
    if (invitation.has('room')) {
        startRoom.textContent = 'Join shared workshop';
    }
    const localOnly = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (localOnly && import.meta.env.VITE_DROPWORKS_WIFI_ORIGIN) {
        const wifi = document.querySelector('#wifi-workshop');
        wifi.href = import.meta.env.VITE_DROPWORKS_WIFI_ORIGIN;
        wifi.hidden = false;
        if (!invitation.has('room')) {
            roomStatus.textContent = 'Playing with other devices? Start the room on Wi-Fi.';
        }
    }

    const viewport = new BoardViewport({
        elements: {
            playArea: document.querySelector('#play-area'),
            canvas,
            fullScreen: document.querySelector('#full-screen'),
            showTools: document.querySelector('#show-tools')
        },
        signal: events.signal
    });
    const input = new DrawingInput({
        elements: { canvas, palette: document.querySelector('.brushes') },
        viewport,
        signal: events.signal,
        callbacks: {
            canDraw,
            begin() {
                if (!canDraw() || lost) {
                    return undefined;
                }
                const undoing = workshop?.input.pending?.kind === 'undo';
                if (strokes.length + input.pending.size - (undoing ? 1 : 0) >= MAX_SHAPES) {
                    status.textContent = 'Board full. Drop the shapes or undo one.';
                    return undefined;
                }
                drawingProblem = undefined;
                return workshop ? workshop.input.beginStroke() : { strokeId: undefined };
            },
            changed: () => refresh(false),
            preview(points, style) {
                workshop?.send({ type: 'preview', epoch: onlineEpoch, stroke: toDrawingInk({ points, style }) });
            },
            finish(stroke, reservation) {
                if (workshop) {
                    if (stroke) {
                        status.textContent = drawingStatus();
                        void workshop.input.endStroke(toDrawingInk(stroke), reservation).finally(() => {
                            if (!input.pending.delete(reservation.strokeId)) {
                                return;
                            }
                            input.paint();
                            if (!waiting && workshop.state) {
                                applyRound(workshop.state, true);
                            }
                        });
                    }
                    else {
                        void workshop.input.endStroke(null, reservation);
                    }
                    workshop.send({ type: 'preview', epoch: onlineEpoch, stroke: null });
                }
                else if (stroke) {
                    strokes.push(stroke);
                    status.textContent = 'Add another stroke, or drop them all together.';
                }
                refresh(!workshop);
            }
        }
    });
    const player = new DropSimulation({
        frames: {
            request: (frame) => requestAnimationFrame(frame),
            cancel: (frameId) => cancelAnimationFrame(frameId)
        },
        nowMs: () => performance.now(),
        onFrame: (world, now) => {
            scene.draw(world);
            if (workshop && (now - lastSent >= 85 || world.result)) {
                lastSent = now;
                workshop.advance(toWorldMotion(world), world.result);
            }
        },
        onFinish: (result) => {
            if (workshop) {
                return;
            }
            phase.textContent = 'Drop finished';
            outcome.hidden = false;
            outcome.textContent = challenge.results[result];
            status.textContent = 'Edit to keep your drawings and try again.';
        }
    });

    function renderBoard() {
        if (remoteMotion) {
            scene.drawMotion(remoteMotion);
        }
        else {
            scene.draw(player.world);
        }
    }

    function canDraw() {
        if (!workshop) {
            return !player.world;
        }
        const state = workshop.state;
        const action = workshop.input.pending?.kind;
        return !waiting && (!action || action === 'stroke' || action === 'undo') && state?.mode === 'drawing' &&
            state.players.includes(workshop.own) && !state.ready.includes(workshop.own);
    }

    function refresh(updateInk = true) {
        if (updateInk) {
            scene.setStrokes(strokes);
        }
        renderBoard();
        drop.disabled = !player.world && (!strokes.length || input.isDrawing());
        undo.disabled = !!player.world || input.isDrawing() || !strokes.length;
        if (workshop) {
            const state = workshop.state;
            const editing = state?.mode === 'drawing';
            const ready = state?.ready.includes(workshop.own);
            drop.textContent = editing
                ? (ready ? 'Keep drawing' : 'Ready to drop')
                : (workshop.isHost ? 'Edit & retry' : 'Waiting for host');
            drop.disabled = waiting || !state?.players.includes(workshop.own) || !!workshop.input.pending ||
                input.isDrawing() || (editing ? !ready && !strokes.length : !workshop.isHost);
            undo.disabled = !canDraw() || !!workshop.input.pending || input.isDrawing() ||
                !state?.strokes.some((stroke) => stroke.owner === workshop.principalId);
        }
        canvas.setAttribute('aria-busy', String(!!workshop?.input.pending));
        canvas.setAttribute('aria-disabled', String(!canDraw()));
        count.textContent = strokes.length + (strokes.length === 1 ? ' shape' : ' shapes');
        for (const button of input.buttons) {
            button.disabled = !canDraw() || input.isDrawing();
        }
    }

    function resize() {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const ratio = Math.min(devicePixelRatio, 2);
        canvas.width = Math.max(1, Math.round(width * ratio));
        canvas.height = Math.max(1, Math.round(height * ratio));
        scene.resize(width, height);
        renderBoard();
        input.paint();
    }

    async function changeWorkshopAttempt(kind, fields) {
        if (workshop.input.pending || !workshop.connected) {
            return;
        }
        const running = player.world;
        if (running) {
            player.pause();
        }
        try {
            await workshop.act(kind, fields);
        }
        finally {
            if (running && player.world === running && !running.result) {
                player.resume();
            }
        }
    }

    function toggleDrop() {
        if (workshop) {
            if (workshop.state?.mode === 'drawing') {
                void workshop.act('ready');
            }
            else {
                void changeWorkshopAttempt('edit');
            }
            return;
        }
        player.pause();
        if (player.world) {
            player.clear();
            phase.textContent = 'Drawing';
            drop.textContent = 'Drop shapes ↓';
            outcome.hidden = true;
            status.textContent = 'Your drawings are back. Add a stroke, undo, or drop again.';
        }
        else {
            player.start(new challenge.World(strokes, challenge.layout));
            phase.textContent = 'Under way';
            drop.textContent = 'Edit & retry';
            status.textContent = 'You can return to drawing at any time.';
        }
        refresh();
    }

    undo.addEventListener('click', () => {
        if (workshop) {
            workshop.act('undo');
            return;
        }
        strokes.pop();
        refresh();
        status.textContent = strokes.length ? 'Last shape removed.' : 'Draw a new shape on the board.';
    }, listen);
    initDropButton({ button: drop, activate: toggleDrop, signal: events.signal });
    hint.addEventListener('click', () => {
        hintText.hidden = !hintText.hidden;
        hint.setAttribute('aria-expanded', String(!hintText.hidden));
    }, listen);
    const edition = document.querySelector('#edition');
    edition.addEventListener('change', () => {
        board.dataset.edition = edition.value;
        scene.setEdition(edition.value);
        renderBoard();
    }, listen);
    const element = scene.renderer.domElement;
    element.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        lost = true;
        player.pause();
        status.textContent = 'Graphics paused. Waiting for graphics to recover.';
    }, listen);
    element.addEventListener('webglcontextrestored', () => {
        lost = false;
        resize();
        status.textContent = 'Graphics restored.';
        if (player.world && !player.world.result) {
            player.resume();
        }
    }, listen);
    function selectChallenge(key = challengeSelect.value) {
        challenge = resolveChallenge(key);
        if (challenge.layout) {
            let option = challengeSelect.querySelector('[data-postcard]');
            if (!option) {
                option = document.createElement('option');
                option.dataset.postcard = '';
                challengeSelect.append(option);
            }
            if (option.value !== key) {
                drafts.delete(option.value);
            }
            option.value = key;
            option.textContent = challenge.title;
        }
        challengeSelect.value = key;
        player.pause();
        input.clearPointer();
        input.paint();
        player.clear();
        strokes = drafts.get(key) ?? [];
        drafts.set(key, strokes);
        document.querySelector('h1').textContent = challenge.title;
        document.title = 'Dropworks';
        document.querySelector('.heading p').textContent = challenge.objective;
        board.setAttribute('aria-label', challenge.title + ' puzzle');
        board.dataset.challenge = key;
        board.dataset.scene = challenge.layout?.scene ?? key;
        hintText.textContent = challenge.hint;
        hintText.hidden = true;
        hint.setAttribute('aria-expanded', 'false');
        outcome.hidden = true;
        phase.textContent = 'Drawing';
        drop.textContent = 'Drop shapes ↓';
        status.textContent = 'Draw anywhere on the board, then drop your shapes together.';
        scene.setChallenge(key, new challenge.World([], challenge.layout));
        scene.setEdition(edition.value);
        refresh();
    }

    surprise.addEventListener('click', () => {
        const entropy = crypto.getRandomValues(new Uint32Array(1))[0];
        const result = workshop ? workshop.state?.result : player.world?.result;
        const board = computeSurpriseBoard(challengeSelect.value, entropy, result);
        if (workshop) {
            void changeWorkshopAttempt('board', { board });
        }
        else {
            drafts.delete(board);
            selectChallenge(board);
        }
    }, listen);
    challengeSelect.addEventListener('change', () => {
        if (workshop) {
            void changeWorkshopAttempt('board', { board: challengeSelect.value });
        }
        else {
            selectChallenge();
        }
    }, listen);
    selectChallenge();
    function drawingStatus() {
        if (drawingProblem) {
            return drawingProblem;
        }
        if (input.pending.size > 1) {
            return 'Confirming ' + input.pending.size + ' shapes…';
        }
        if (input.pending.size) {
            return 'Confirming your shape…';
        }
        if (workshop.input.pending?.kind === 'undo') {
            return 'Confirming undo…';
        }
        return 'Draw anywhere. The shapes drop when everyone is ready.';
    }

    function applyRound(state, changed) {
        challengeSelect.disabled = !workshop.isHost;
        surprise.disabled = !workshop.isHost;
        surprise.title = workshop.isHost ? '' : 'The host chooses the next challenge.';
        const recovered = waiting;
        waiting = false;
        roomStatus.textContent = state.players.length + '/4 players · ' + state.ready.length + ' ready' +
            (workshop.isHost ? ' · You host' : '') + (localOnly ? ' · This computer only' : '');
        if (workshop.isHost && workshop.incompatiblePeers.size) {
            roomStatus.textContent += ' · Ask the player with an older version to reload.';
        }
        if (!changed && !recovered) {
            return;
        }
        if (onlineEpoch !== state.epoch || onlineMode !== state.mode) {
            input.reset();
            remoteMotion = null;
            if (state.mode === 'drawing' || onlineEpoch !== state.epoch) {
                player.clear();
                selectChallenge(state.board);
                inkSignature = undefined;
            }
        }
        if (input.pending.size) {
            for (const stroke of state.strokes) {
                input.pending.delete(stroke.strokeId);
            }
            input.paint();
        }
        const signature = JSON.stringify(state.strokes);
        const changedInk = signature !== inkSignature;
        if (changedInk) {
            strokes = state.strokes.map((stroke) => toBoardStroke(stroke));
        }
        inkSignature = signature;
        if (state.mode === 'running' && workshop.isHost && (!player.world || (recovered && player.world.result))) {
            lastSent = 0;
            player.start(new challenge.World(strokes, challenge.layout));
        }
        onlineMode = state.mode;
        onlineEpoch = state.epoch;
        phase.textContent = { running: 'Under way', finished: 'Drop finished', drawing: 'Drawing' }[state.mode];
        outcome.hidden = state.mode !== 'finished';
        if (state.mode === 'finished') {
            outcome.textContent = challenge.results[state.result];
            if (workshop.isHost) {
                remoteMotion = workshop.motion;
            }
        }
        status.textContent = state.mode === 'drawing'
            ? drawingStatus()
            : state.mode === 'running'
            ? 'The host is running the shared drop.'
            : 'The host can reopen the board to try again.';
        refresh(changedInk);
    }

    startRoom.addEventListener('click', async () => {
        startRoom.disabled = true;
        roomStatus.textContent = 'Connecting to Rallar…';
        try {
            if (!isSecureContext) {
                throw new Error('Open the workshop over HTTPS to play from another device.');
            }
            const [{ enterWorkshop, WORKSHOP_ADMISSION_MESSAGES }, { WorkshopConnection }] = await Promise.all([
                import('./multiplayer/enter-workshop.ts'),
                import('./multiplayer/workshop-connection.js')
            ]);
            const currentInvitation = new URLSearchParams(location.hash.slice(1));
            const entered = await enterWorkshop(
                currentInvitation.has('room') ? currentInvitation : undefined,
                events.signal
            );
            if (entered.left !== undefined) {
                throw new Error(WORKSHOP_ADMISSION_MESSAGES[entered.left]);
            }
            const admission = entered.right;
            player.pause();
            workshop = new WorkshopConnection(
                admission,
                challengeSelect.value,
                strokes.map((stroke) => toDrawingInk(stroke)),
                {
                    state: applyRound,
                    authority: () => {
                        player.clear();
                        input.reset();
                        remoteMotion = null;
                        onlineEpoch = undefined;
                        onlineMode = undefined;
                        roomStatus.textContent = workshop.isHost
                            ? 'Restoring the shared board as host…'
                            : 'Connecting to the workshop host…';
                        challengeSelect.disabled = true;
                        surprise.disabled = true;
                        refresh(false);
                    },
                    problem: (message, strokeId) => {
                        drawingProblem = strokeId ? 'Shape not confirmed. ' + message : message;
                        if (strokeId && input.getReservation()?.strokeId === strokeId) {
                            input.clearPointer();
                            input.paint();
                            workshop.send({ type: 'preview', epoch: onlineEpoch, stroke: null });
                        }
                        status.textContent = drawingProblem;
                        refresh(false);
                    },
                    incompatible: () => {
                        waiting = true;
                        roomStatus.textContent = 'Reload to join this workshop version.';
                        refresh(false);
                    },
                    preview: (sender, packed) => input.showPeer(sender, packed ? toBoardStroke(packed) : undefined),
                    motion: (motion) => {
                        remoteMotion = motion;
                        renderBoard();
                    },
                    waiting: () => {
                        waiting = true;
                        challengeSelect.disabled = true;
                        surprise.disabled = true;
                        if (input.pending.size) {
                            drawingProblem = 'Drawing interrupted. Checking the board for your shape.';
                            status.textContent = drawingProblem;
                            input.pending.clear();
                        }
                        input.reset();
                        roomStatus.textContent = 'Waiting for the host to reconnect…';
                        refresh(false);
                    }
                }
            );
            player.clear();
            waiting = true;
            roomStatus.textContent = 'Waiting for the shared board…';
            challengeSelect.disabled = !workshop.isHost;
            surprise.disabled = !workshop.isHost;
            if (surprise.disabled) {
                surprise.title = 'The host chooses the next challenge.';
            }
            startRoom.hidden = true;
            leaveRoom.hidden = false;
            const hash = new URLSearchParams({ room: admission.session.roomRef.groupId });
            history.replaceState(null, '', '#' + hash);
            refresh(false);
            await workshop.start(events.signal);
            if (admission.inviteUrl && workshop.connected) {
                invite.value = admission.inviteUrl;
                document.querySelector('#sharing').hidden = false;
            }
        }
        catch (error) {
            leaveRoom.hidden = !location.hash;
            startRoom.textContent = location.hash ? 'Join shared workshop' : 'Start shared workshop';
            roomStatus.textContent = location.hash && [403, 409].includes(error.status)
                ? 'This workshop is full or the invitation has ended.'
                : error.message || 'Could not join the workshop. Try again.';
            startRoom.disabled = false;
        }
    }, listen);
    leaveRoom.addEventListener('click', () => location.assign(location.pathname), listen);
    document.querySelector('#copy-invite').addEventListener('click', async (event) => {
        try {
            await navigator.clipboard.writeText(invite.value);
            event.target.textContent = 'Copied';
        }
        catch {
            invite.select();
        }
    }, listen);
    const observer = new ResizeObserver(resize);
    observer.observe(board);
    resize();

    function dispose() {
        viewport.close();
        input.reset();
        player.pause();
        events.abort();
        observer.disconnect();
        scene.dispose();
    }
    window.addEventListener('pagehide', (event) => {
        if (!event.persisted) {
            dispose();
        }
    }, listen);
    import.meta.hot?.dispose(dispose);
}

start();

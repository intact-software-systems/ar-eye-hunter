import * as THREE from 'three';

import { boardSize } from './drawing-world.js';
import { buildHarbor } from './harbor-pieces.js';
import { buildWorkshop } from './workshop-scene.js';

export const brushes = {
    paint: { color: '#f15d43', edge: '#8b352e', shine: '#ff9f6e' },
    pencil: { color: '#514b58', edge: '#24242f', shine: '#c2b6a9' },
    chalk: { color: '#bfeff0', edge: '#38737d', shine: '#fcf9dc' }
};

export function paintStroke(ctx, points, style, radius) {
    const brush = brushes[style];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) {
        ctx.lineTo(point.x, point.y);
    }
    if (points.length === 1) {
        ctx.lineTo(points[0].x + 0.001, points[0].y);
    }
    ctx.lineWidth = radius * 2;
    ctx.strokeStyle = brush.edge;
    ctx.stroke();
    ctx.lineWidth = radius * 1.62;
    ctx.strokeStyle = brush.color;
    ctx.stroke();
    ctx.save();
    ctx.translate(0, radius * 0.28);
    ctx.lineWidth = radius * (style === 'pencil' ? 0.32 : 0.22);
    ctx.strokeStyle = brush.shine;
    if (style === 'chalk') {
        ctx.setLineDash([radius * 0.25, radius * 1.15]);
    } else if (style === 'pencil') {
        ctx.setLineDash([radius * 3.2, radius * 0.65]);
    }
    ctx.stroke();
    ctx.restore();
}

function makeStroke(stroke) {
    const xs = stroke.points.map(point => point.x);
    const ys = stroke.points.map(point => point.y);
    const margin = boardSize.strokeRadius * 1.3;
    const left = Math.min(...xs) - margin;
    const top = Math.max(...ys) + margin;
    const width = Math.max(...xs) + margin - left;
    const height = top - Math.min(...ys) + margin;
    const canvas = document.createElement('canvas');
    const scale = Math.min(130, 1400 / Math.max(width, height));
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(canvas.width / width, 0, 0, -canvas.height / height, -left * canvas.width / width, top * canvas.height / height);
    paintStroke(ctx, stroke.points, stroke.style, boardSize.strokeRadius);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
    const origin = stroke.points[0];
    mesh.position.set(left + width / 2 - origin.x, top - height / 2 - origin.y, 0);
    const group = new THREE.Group();
    group.position.set(origin.x, origin.y, 0.65);
    group.add(mesh);
    return group;
}

function disposeObjects(group) {
    group.traverse(object => {
        object.geometry?.dispose();
        object.material?.map?.dispose();
        object.material?.dispose();
    });
}

export class DrawingScene {
    constructor(canvas) {
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.camera = new THREE.OrthographicCamera(0, boardSize.width, boardSize.height, 0, 0.1, 30);
        this.camera.position.z = 12;
        this.scene = new THREE.Scene();
        this.scene.add(new THREE.HemisphereLight(0xfff6de, 0xb8936b, 2.15));
        const light = new THREE.DirectionalLight(0xfff1c9, 2.35);
        light.position.set(-3, 6, 9);
        this.scene.add(light);

        this.strokes = [];
        this.pieces = new THREE.Group();
        this.scene.add(this.pieces);
    }

    setChallenge(key, preview) {
        disposeObjects(this.pieces);
        this.pieces.clear();
        this.preview = preview;
        this.moving = key === 'harbor' ? buildHarbor(this.pieces) : buildWorkshop(this.pieces, key, preview);
        this.props = [];
        this.pieces.traverse(object => {
            if (object.isMesh) {
                this.props.push({ mesh: object, painted: object.material.color.clone() });
            }
        });
        for (const { mesh } of this.props) {
            const lines = new THREE.LineSegments(
                new THREE.EdgesGeometry(mesh.geometry, 32),
                new THREE.LineBasicMaterial({ color: '#c5ece8' })
            );
            lines.visible = false;
            mesh.add(lines);
        }
    }

    setEdition(edition) {
        for (const { mesh, painted } of this.props) {
            const outline = mesh.children[0];
            outline.visible = edition !== 'painted';
            mesh.material.color.copy(painted);
            if (edition === 'blueprint') {
                mesh.material.color.set('#295776');
                outline.material.color.set('#c5ece8');
            } else if (edition === 'print') {
                const light = painted.r * 0.3 + painted.g * 0.59 + painted.b * 0.11;
                mesh.material.color.setRGB(light, light * 0.92, light * 0.78);
                outline.material.color.set('#392f2c');
            }
        }
    }

    setStrokes(strokes) {
        for (const group of this.strokes) {
            this.scene.remove(group);
            disposeObjects(group);
        }
        this.strokes = strokes.map(makeStroke);
        for (const group of this.strokes) {
            this.scene.add(group);
        }
    }

    draw(simulation) {
        const active = simulation ?? this.preview;
        for (const [name, group] of this.moving) {
            const body = active.props.get(name);
            group.visible = body.isActive();
            const at = body.getPosition();
            group.position.x = at.x;
            group.position.y = at.y;
            group.rotation.z = body.getAngle();
        }
        if (simulation) {
            for (const [i, body] of simulation.ink.entries()) {
                const position = body.getPosition();
                this.strokes[i].position.set(position.x, position.y, 0.65);
                this.strokes[i].rotation.z = body.getAngle();
            }
        }
        this.renderer.render(this.scene, this.camera);
    }

    drawMotion(motion) {
        const apply = (group, [x, y, angle, visible]) => {
            group.position.x = x;
            group.position.y = y;
            group.rotation.z = angle;
            group.visible = visible;
        };
        for (const [name, group] of this.moving) apply(group, motion.props[name]);
        this.strokes.forEach((group, index) => apply(group, motion.ink[index]));
        this.renderer.render(this.scene, this.camera);
    }

    resize(width, height) {
        this.renderer.setSize(width, height, false);
    }

    dispose() {
        disposeObjects(this.scene);
        this.renderer.dispose();
    }
}

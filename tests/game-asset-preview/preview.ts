import {
    Box3,
    DirectionalLight,
    HemisphereLight,
    PerspectiveCamera,
    WebGLRenderer
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const { scene } = await new GLTFLoader().loadAsync('/preview.glb');
const bounds = new Box3().setFromObject(scene, true);
const camera = new PerspectiveCamera(33, 400 / 680, 0.1, 50);
camera.position.set(3, 4, 9);
camera.lookAt(0, 2.4, 0);
const light = new DirectionalLight(0xfffaff, 3);
light.position.set(5, 7, 3);
scene.add(light, new HemisphereLight(0xeeeeff, 0x91bbcc, 2.4));

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(400, 680);
renderer.setClearColor(0x10151f);
renderer.render(scene, camera);
const canvas = renderer.domElement;
canvas.setAttribute('aria-label', 'Three.js signal pillar');
canvas.dataset.bounds = [...bounds.min.toArray(), ...bounds.max.toArray()].map((value) =>
    Math.round(value * 1000) / 1000
).join(',');
document.body.append(canvas);

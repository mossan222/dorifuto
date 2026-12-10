// WebGL renderer, scene, base lighting and resize handling.
import * as THREE from 'three';
import { CAMERA } from '../config/camera';

export class Renderer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly gl: THREE.WebGLRenderer;

  constructor(container: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ antialias: true });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.setSize(container.clientWidth, container.clientHeight);
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.gl.domElement);

    this.camera = new THREE.PerspectiveCamera(
      CAMERA.chase.fov,
      container.clientWidth / container.clientHeight,
      CAMERA.near,
      CAMERA.far,
    );

    this.scene.background = new THREE.Color('#bfe3fa');
    this.scene.fog = new THREE.Fog('#bfe3fa', 80, 220);

    const hemi = new THREE.HemisphereLight('#ffffff', '#b0a48c', 1.6);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(-30, 60, 20);
    this.scene.add(sun);

    window.addEventListener('resize', () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      this.gl.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    });
  }

  render(): void {
    this.gl.render(this.scene, this.camera);
  }
}

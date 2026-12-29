import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  BuildState,
  CameraPreset,
  HoverTargetInfo,
  MonitorApp,
  TelemetryState,
  WorkMode,
} from './types';
import { getPartById } from './catalog';
import {
  createContactShadowTexture,
  createCpuIhsTexture,
  createFluxSignTexture,
  createMotherboardTexture,
  createPsuLabelTexture,
  createSocketPinsTexture,
  createThermalPasteCanvas,
  createWallHexTexture,
  createWorkbenchTexture,
  drawMonitorScreen,
  redrawThermalPasteCanvas,
} from './textures';

export interface SceneCallbacks {
  onInteract: (targetId: string, hitLocal?: { x: number; y: number }) => void;
  onHoverChange: (info: HoverTargetInfo | null, screenX: number, screenY: number) => void;
  onOpenMonitor: () => void;
}

interface Particle {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  size: number;
  kind: 'smoke_white' | 'smoke_black' | 'spark' | 'air';
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
  overview: { pos: new THREE.Vector3(0.55, 1.48, 3.85), target: new THREE.Vector3(0.15, 0.88, -0.05) },
  mobo: { pos: new THREE.Vector3(-0.78, 1.32, 1.55), target: new THREE.Vector3(-0.88, 1.18, -0.22) },
  cables: { pos: new THREE.Vector3(-0.18, 1.12, 1.92), target: new THREE.Vector3(-0.62, 1.0, -0.18) },
  gpu: { pos: new THREE.Vector3(-0.55, 0.68, 1.65), target: new THREE.Vector3(-0.78, 0.65, 0.0) },
  monitor: { pos: new THREE.Vector3(1.12, 1.18, 1.72), target: new THREE.Vector3(1.48, 1.02, -0.22) },
};

// Reusable scratch math objects (zero GC in loop)
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _tmpVec = new THREE.Vector3();
const _dummyColor = new THREE.Color();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class PcLabSceneEngine {
  private container: HTMLElement;
  private callbacks: SceneCallbacks;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private maxAniso = 4;

  // Dynamic state mirrored from React
  private buildState: BuildState;
  private telemetryState: TelemetryState;
  private workMode: WorkMode = 'build';
  private monitorApp: MonitorApp = 'desktop';

  // Camera transition
  private camTargetPos: THREE.Vector3 | null = null;
  private camTargetLook: THREE.Vector3 | null = null;

  // Animation loop
  private frameId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private monitorRefreshAccum = 0;
  private lastHoverRaycast = 0;
  private disposed = false;

  // Scene refs
  private caseGroup = new THREE.Group();
  private sidePanelGroup = new THREE.Group();
  private moboGroup = new THREE.Group();
  private moboSurfaceMat!: THREE.MeshStandardMaterial;
  private socketPinsMat!: THREE.MeshStandardMaterial;
  private socketLeverPivot = new THREE.Group();
  private cpuGroup = new THREE.Group();
  private cpuIhsMat!: THREE.MeshStandardMaterial;
  private pastePlane!: THREE.Mesh;
  private pasteCanvas: HTMLCanvasElement;
  private pasteTexture: THREE.CanvasTexture;
  private screwMeshes: THREE.Mesh[] = [];
  private screwAngles: number[] = [0, 0, 0, 0];

  private coolerGroup = new THREE.Group();
  private coolerFanBlades: THREE.Object3D[] = [];
  private caseFanBlades: THREE.Object3D[] = [];
  private gpuFanBlades: THREE.Object3D[] = [];
  private aioPumpRingMat: THREE.MeshStandardMaterial | null = null;

  private ramGroup = new THREE.Group();
  private ramLatches: THREE.Object3D[] = [];
  private ramSticks: THREE.Group[] = [];

  private gpuGroup = new THREE.Group();
  private gpuBracketMesh!: THREE.Mesh;
  private ssdMesh!: THREE.Mesh;
  private psuGroup = new THREE.Group();
  private psuLabelMat!: THREE.MeshStandardMaterial;
  private caseRgbMats: THREE.MeshStandardMaterial[] = [];
  private caseFrameMat!: THREE.MeshStandardMaterial;
  private caseLight!: THREE.PointLight;
  private sparkLight!: THREE.PointLight;

  private cableMeshes: Record<string, THREE.Object3D> = {};
  private cableBeacons: Record<string, THREE.Mesh> = {};
  private dustGroup = new THREE.Group();
  private dustMeshes: THREE.Mesh[] = [];

  private monitorCanvas: HTMLCanvasElement;
  private monitorTexture: THREE.CanvasTexture;

  // Raycast proxy targets
  private interactables: THREE.Object3D[] = [];
  private hoveredTargetId: string | null = null;
  private hoverRing!: THREE.Mesh;
  private isPaintingPaste = false;
  private isSprayingAir = false;
  private lastPaintEmit = 0;
  private pointerDownPos = { x: 0, y: 0 };

  // Pre-allocated particle pools
  private particles: Particle[] = [];
  private smokeInstanced!: THREE.InstancedMesh;
  private sparkInstanced!: THREE.InstancedMesh;
  private airInstanced!: THREE.InstancedMesh;
  private smokeEmitAccum = 0;
  private sparkEmitAccum = 0;
  private airEmitAccum = 0;

  // Cached signature keys to rebuild sub-meshes only when part IDs actually change
  private lastMoboId: string | null | undefined = undefined;
  private lastCpuId: string | null | undefined = undefined;
  private lastCoolerId: string | null | undefined = undefined;
  private lastRamId: string | null | undefined = undefined;
  private lastGpuId: string | null | undefined = undefined;
  private lastPsuId: string | null | undefined = undefined;
  private lastCaseId: string | null | undefined = undefined;
  private lastPinsBent: boolean | undefined = undefined;

  // Track screen shake during PSU explosion
  private shakeIntensity = 0;

  constructor(
    container: HTMLElement,
    initialBuild: BuildState,
    initialTelemetry: TelemetryState,
    callbacks: SceneCallbacks
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.buildState = initialBuild;
    this.telemetryState = initialTelemetry;
    this.isSoftwareGl = detectSoftwareGl();

    // Renderer setup per Three.js studio PBR directives
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.renderer.setSize(width, height);
    container.appendChild(this.renderer.domElement);

    // Scene & fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#090e17');
    this.scene.fog = new THREE.FogExp2('#090e17', 0.085);

    // Procedural studio reflection map (always on every device)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Camera
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 45);
    this.camera.position.copy(CAMERA_PRESETS.overview.pos);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(CAMERA_PRESETS.overview.target);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 0.95;
    this.controls.maxDistance = 6.2;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minPolarAngle = 0.12;
    this.controls.addEventListener('start', () => {
      // User manual orbit immediately cancels scripted camera flight
      this.camTargetPos = null;
      this.camTargetLook = null;
    });
    this.controls.update();

    // Post-processing UnrealBloomPass on real GPUs
    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.34, 0.45, 0.86);
      this.composer.addPass(this.bloomPass);
    }

    // Dynamic canvases
    const paste = createThermalPasteCanvas();
    this.pasteCanvas = paste.canvas;
    this.pasteTexture = paste.texture;

    this.monitorCanvas = document.createElement('canvas');
    this.monitorCanvas.width = 768;
    this.monitorCanvas.height = 432;
    this.monitorTexture = new THREE.CanvasTexture(this.monitorCanvas);
    this.monitorTexture.colorSpace = THREE.SRGBColorSpace;
    this.monitorTexture.anisotropy = this.maxAniso;

    // Build workshop, lights, PC, monitor, props, VFX
    this.setupLighting();
    this.buildWorkshop();
    this.buildPcCase();
    this.buildMotherboard();
    this.buildCables();
    this.buildDust();
    this.buildMonitorAndPeripherals();
    this.buildHoverIndicator();
    this.buildParticlePools();

    // Sync initial visual state
    this.syncState(initialBuild, initialTelemetry, 'build', 'desktop');
    this.refreshMonitorTexture();

    // Pre-warm shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    this.bindEvents();

    // Start loop
    this.lastTime = performance.now();
    this.tick();
  }

  private setupLighting() {
    // Cool hemisphere studio fill + dark ground bounce
    const hemi = new THREE.HemisphereLight(0x88b4ff, 0x161b26, 0.72);
    this.scene.add(hemi);

    // Warm key directional light (single shadow caster)
    const key = new THREE.DirectionalLight(0xfff1dc, 2.0);
    key.position.set(2.8, 4.4, 3.5);
    if (!this.isSoftwareGl) {
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.camera.left = -3.2;
      key.shadow.camera.right = 3.2;
      key.shadow.camera.top = 3.2;
      key.shadow.camera.bottom = -2.2;
      key.shadow.camera.near = 0.5;
      key.shadow.camera.far = 14;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    this.scene.add(key);

    // Cool cyan rim light from left-back
    const rimCyan = new THREE.DirectionalLight(0x06d6f0, 0.95);
    rimCyan.position.set(-3.4, 2.6, -2.0);
    this.scene.add(rimCyan);

    // Subtle violet accent rim from right-back
    const rimViolet = new THREE.DirectionalLight(0x8b5cf6, 0.7);
    rimViolet.position.set(3.2, 1.8, -2.5);
    this.scene.add(rimViolet);

    // Internal case RGB bounce light
    this.caseLight = new THREE.PointLight(0x06d6f0, 0.0, 2.4, 2);
    this.caseLight.position.set(-0.75, 1.1, 0.15);
    this.scene.add(this.caseLight);

    // Dynamic spark flash light
    this.sparkLight = new THREE.PointLight(0xffaa33, 0.0, 3.5, 2);
    this.sparkLight.position.set(-0.85, 0.45, 0.15);
    this.scene.add(this.sparkLight);
  }

  private buildWorkshop() {
    const deskGroup = new THREE.Group();

    // Heavy ESD workbench top (surface at y = 0)
    const deskTex = createWorkbenchTexture(this.maxAniso);
    const deskMat = new THREE.MeshStandardMaterial({
      map: deskTex,
      roughness: 0.58,
      metalness: 0.25,
    });
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.12, 2.65), deskMat);
    deskTop.position.set(0.3, -0.06, -0.15);
    deskTop.receiveShadow = true;
    deskGroup.add(deskTop);

    // Neon chamfer trim along front edge of desk
    const deskTrimMat = new THREE.MeshStandardMaterial({
      color: 0x06d6f0,
      emissive: 0x06d6f0,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    const deskTrim = new THREE.Mesh(new THREE.BoxGeometry(6.76, 0.018, 0.025), deskTrimMat);
    deskTrim.position.set(0.3, -0.012, 1.178);
    deskGroup.add(deskTrim);

    // Steel desk legs
    const legMat = new THREE.MeshStandardMaterial({ color: 0x161c26, roughness: 0.45, metalness: 0.72 });
    for (const lx of [-2.85, 3.45]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.6, 2.1), legMat);
      leg.position.set(lx, -0.92, -0.2);
      deskGroup.add(leg);
    }

    // Back acoustic hex studio wall
    const wallTex = createWallHexTexture(this.maxAniso);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.85,
      metalness: 0.15,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(14, 6.2), wallMat);
    backWall.position.set(0.2, 2.2, -1.65);
    deskGroup.add(backWall);

    // Subtle studio floor below desk
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x070a10, roughness: 0.75, metalness: 0.2 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.72;
    deskGroup.add(floor);

    // Neon light bars on back wall
    const cyanBarMat = new THREE.MeshStandardMaterial({
      color: 0x06d6f0,
      emissive: 0x06d6f0,
      emissiveIntensity: 1.9,
      roughness: 0.1,
    });
    const violetBarMat = new THREE.MeshStandardMaterial({
      color: 0x7c3aed,
      emissive: 0x7c3aed,
      emissiveIntensity: 1.8,
      roughness: 0.1,
    });
    const barL = new THREE.Mesh(new THREE.BoxGeometry(0.045, 2.4, 0.045), cyanBarMat);
    barL.position.set(-2.3, 1.45, -1.58);
    deskGroup.add(barL);

    const barR = new THREE.Mesh(new THREE.BoxGeometry(0.045, 2.4, 0.045), violetBarMat);
    barR.position.set(2.85, 1.45, -1.58);
    deskGroup.add(barR);

    const topBar = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.04, 0.04), cyanBarMat);
    topBar.position.set(0.28, 2.66, -1.58);
    deskGroup.add(topBar);

    // Glowing FLUX LAB sign mounted on wall
    const signTex = createFluxSignTexture(this.maxAniso);
    const signMat = new THREE.MeshBasicMaterial({
      map: signTex,
      transparent: true,
      depthWrite: false,
    });
    const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 0.625), signMat);
    signMesh.position.set(0.28, 2.15, -1.59);
    deskGroup.add(signMesh);

    // Contact shadow planes directly on workbench surface (y = 0.002 to avoid Z-fighting)
    const shadowTex = createContactShadowTexture();
    const pcShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.25, 1.45),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.6, depthWrite: false })
    );
    pcShadow.rotation.x = -Math.PI / 2;
    pcShadow.position.set(-0.75, 0.002, 0.0);
    deskGroup.add(pcShadow);

    const monShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.9),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.55, depthWrite: false })
    );
    monShadow.rotation.x = -Math.PI / 2;
    monShadow.position.set(1.52, 0.002, -0.22);
    deskGroup.add(monShadow);

    // Decorative workshop props on far left (thermal paste syringe, screwdriver, compressed air can)
    const toolGroup = new THREE.Group();
    toolGroup.position.set(-2.05, 0, 0.35);

    // Compressed air can
    const canBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.068, 0.34, 18),
      new THREE.MeshStandardMaterial({ color: 0x0e7490, roughness: 0.3, metalness: 0.55 })
    );
    canBody.position.set(0, 0.17, -0.18);
    canBody.castShadow = true;
    toolGroup.add(canBody);
    const canNozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.032, 0.06, 12),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4 })
    );
    canNozzle.position.set(0, 0.37, -0.18);
    toolGroup.add(canNozzle);
    const canStraw = new THREE.Mesh(
      new THREE.CylinderGeometry(0.005, 0.005, 0.22, 8),
      new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.35 })
    );
    canStraw.rotation.z = -Math.PI / 2;
    canStraw.position.set(0.11, 0.38, -0.18);
    toolGroup.add(canStraw);

    // Electric screwdriver resting on mat
    const driver = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.03, 0.28, 12),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.3 })
    );
    driver.rotation.z = Math.PI / 2;
    driver.rotation.y = 0.35;
    driver.position.set(0.05, 0.03, 0.22);
    toolGroup.add(driver);
    const bit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.006, 0.12, 8),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.2, metalness: 0.9 })
    );
    bit.rotation.z = Math.PI / 2;
    bit.rotation.y = 0.35;
    bit.position.set(0.22, 0.03, 0.16);
    toolGroup.add(bit);

    // Thermal paste syringe prop
    const syringe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.016, 0.2, 10),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.35 })
    );
    syringe.rotation.z = Math.PI / 2;
    syringe.rotation.y = -0.2;
    syringe.position.set(0.02, 0.018, 0.38);
    toolGroup.add(syringe);

    deskGroup.add(toolGroup);
    this.scene.add(deskGroup);
  }

  private addInteractable(
    obj: THREE.Object3D,
    id: string,
    parent: THREE.Object3D = this.caseGroup
  ) {
    obj.userData.interactId = id;
    parent.add(obj);
    this.interactables.push(obj);
  }

  private buildCaseFan(radius: number, accentHex: string): { group: THREE.Group; rotor: THREE.Group } {
    const group = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x151b24, roughness: 0.55, metalness: 0.3 });
    const ringMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.0,
      roughness: 0.25,
    });
    this.caseRgbMats.push(ringMat);

    const outer = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.016, 10, 24), frameMat);
    group.add(outer);

    const rgbRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.9, 0.009, 8, 24), ringMat);
    group.add(rgbRing);

    const rotor = new THREE.Group();
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.24, radius * 0.24, 0.028, 12), frameMat);
    hub.rotation.x = Math.PI / 2;
    rotor.add(hub);

    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.35,
      metalness: 0.15,
      emissive: accentHex,
      emissiveIntensity: 0.0,
    });
    this.caseRgbMats.push(bladeMat);
    for (let i = 0; i < 7; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.62, radius * 0.18, 0.008), bladeMat);
      const a = (i / 7) * Math.PI * 2;
      blade.position.set(Math.cos(a) * radius * 0.52, Math.sin(a) * radius * 0.52, 0);
      blade.rotation.z = a;
      blade.rotation.x = 0.42;
      rotor.add(blade);
    }
    group.add(rotor);
    return { group, rotor };
  }

  private buildPcCase() {
    this.caseGroup.position.set(-0.75, 0, 0);
    this.scene.add(this.caseGroup);

    this.caseFrameMat = new THREE.MeshStandardMaterial({
      color: 0x1a202c,
      roughness: 0.48,
      metalness: 0.62,
    });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x11161f, roughness: 0.55, metalness: 0.55 });
    const brassFeet = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.7 });

    // Rubberized feet (y: 0 -> 0.06)
    for (const fx of [-0.66, 0.66]) {
      for (const fz of [-0.32, 0.32]) {
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.06, 14), brassFeet);
        foot.position.set(fx, 0.03, fz);
        this.caseGroup.add(foot);
      }
    }

    // Bottom deck
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.045, 0.86), this.caseFrameMat);
    bottom.position.set(0, 0.0825, 0);
    bottom.castShadow = true;
    bottom.receiveShadow = true;
    this.caseGroup.add(bottom);

    // Top deck
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.045, 0.86), this.caseFrameMat);
    top.position.set(0, 1.80, 0);
    top.castShadow = true;
    this.caseGroup.add(top);

    // Back steel panel (x = -0.81)
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.72, 0.86), this.caseFrameMat);
    back.position.set(-0.808, 0.94, 0);
    back.castShadow = true;
    this.caseGroup.add(back);

    // Motherboard backplate tray (z = -0.36)
    const tray = new THREE.Mesh(new THREE.BoxGeometry(1.62, 1.68, 0.06), darkMetal);
    tray.position.set(0, 0.94, -0.36);
    tray.receiveShadow = true;
    this.caseGroup.add(tray);

    // Front mesh frame pillars (x = +0.81)
    const pillarTop = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.72, 0.09), this.caseFrameMat);
    pillarTop.position.set(0.808, 0.94, -0.385);
    this.caseGroup.add(pillarTop);

    const pillarBot = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.72, 0.09), this.caseFrameMat);
    pillarBot.position.set(0.808, 0.94, 0.385);
    this.caseGroup.add(pillarBot);

    // Translucent front glass pane
    const frontGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 1.64),
      new THREE.MeshPhysicalMaterial({
        color: 0xcbeafe,
        transparent: true,
        opacity: 0.16,
        roughness: 0.08,
        metalness: 0.1,
        depthWrite: false,
      })
    );
    frontGlass.rotation.y = Math.PI / 2;
    frontGlass.position.set(0.828, 0.94, 0);
    this.caseGroup.add(frontGlass);

    // 3 Front Intake Case Fans
    for (let i = 0; i < 3; i++) {
      const fan = this.buildCaseFan(0.165, '#06d6f0');
      fan.group.rotation.y = Math.PI / 2;
      fan.group.position.set(0.76, 0.62 + i * 0.42, 0);
      this.caseGroup.add(fan.group);
      this.caseFanBlades.push(fan.rotor);
    }

    // 1 Rear Exhaust Fan
    const rearFan = this.buildCaseFan(0.145, '#06d6f0');
    rearFan.group.rotation.y = Math.PI / 2;
    rearFan.group.position.set(-0.76, 1.36, 0.02);
    this.caseGroup.add(rearFan.group);
    this.caseFanBlades.push(rearFan.rotor);

    // PSU Shroud bottom chamber with side viewing window so PSU label is clearly visible!
    const shroudTop = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.032, 0.78), darkMetal);
    shroudTop.position.set(0, 0.47, 0.01);
    shroudTop.receiveShadow = true;
    this.caseGroup.add(shroudTop);

    const shroudFrontRight = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.36, 0.03), this.caseFrameMat);
    shroudFrontRight.position.set(0.36, 0.285, 0.385);
    this.caseGroup.add(shroudFrontRight);

    // Addressable RGB chassis light strips along top & PSU shroud
    const rgbStripMat = new THREE.MeshStandardMaterial({
      color: 0x06d6f0,
      emissive: 0x06d6f0,
      emissiveIntensity: 0.25,
      roughness: 0.15,
    });
    this.caseRgbMats.push(rgbStripMat);

    const topStrip = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.022, 0.024), rgbStripMat);
    topStrip.position.set(0, 1.765, 0.39);
    this.caseGroup.add(topStrip);

    const botStrip = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.02, 0.022), rgbStripMat);
    botStrip.position.set(0, 0.488, 0.39);
    this.caseGroup.add(botStrip);

    // Front power button on top bevel (interactive click to toggle power!)
    const pwrBtn = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.022, 16),
      new THREE.MeshStandardMaterial({
        color: 0x06d6f0,
        emissive: 0x06d6f0,
        emissiveIntensity: 1.0,
        roughness: 0.2,
      })
    );
    pwrBtn.position.set(0.68, 1.832, 0.28);
    this.addInteractable(pwrBtn, 'power_button');

    // PSU Group inside left-bottom window
    this.psuGroup.position.set(-0.44, 0.28, 0.05);
    const psuBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.33, 0.56),
      new THREE.MeshStandardMaterial({ color: 0x151922, roughness: 0.45, metalness: 0.55 })
    );
    psuBody.castShadow = true;
    this.psuGroup.add(psuBody);

    this.psuLabelMat = new THREE.MeshStandardMaterial({
      map: createPsuLabelTexture(this.maxAniso, 750, 'FLUX 750W Gold', '#eab308'),
      roughness: 0.38,
      metalness: 0.2,
    });
    const psuLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.26), this.psuLabelMat);
    psuLabel.position.set(0, 0, 0.283);
    this.psuGroup.add(psuLabel);

    // Click proxy for PSU
    const psuHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.66, 0.36, 0.6),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.addInteractable(psuHit, 'psu_slot', this.psuGroup);
    this.caseGroup.add(this.psuGroup);

    // Removable rear PCIe slot bracket
    this.gpuBracketMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.12, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.8 })
    );
    this.gpuBracketMesh.position.set(-0.77, 0.78, -0.05);
    this.addInteractable(this.gpuBracketMesh, 'gpu_bracket');

    // Removable Tempered Glass Side Panel (with 4 chrome thumbscrews)
    this.sidePanelGroup.position.set(0, 0.94, 0.435);
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd0e7f8,
      transparent: true,
      opacity: this.isSoftwareGl ? 0.2 : 0.22,
      roughness: 0.06,
      metalness: 0.05,
      clearcoat: 1.0,
      depthWrite: false,
    });
    const glassPane = new THREE.Mesh(new THREE.BoxGeometry(1.62, 1.68, 0.018), glassMat);
    glassPane.renderOrder = 10;
    this.sidePanelGroup.add(glassPane);

    // Dark bezel border on glass
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0d1118, roughness: 0.4, metalness: 0.6 });
    const bezelTop = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.05, 0.022), bezelMat);
    bezelTop.position.y = 0.82;
    this.sidePanelGroup.add(bezelTop);
    const bezelBot = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.05, 0.022), bezelMat);
    bezelBot.position.y = -0.82;
    this.sidePanelGroup.add(bezelBot);

    const thumbMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.2, metalness: 0.95 });
    for (const sx of [-0.74, 0.74]) {
      for (const sy of [-0.76, 0.76]) {
        const ts = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.04, 14), thumbMat);
        ts.rotation.x = Math.PI / 2;
        ts.position.set(sx, sy, 0.015);
        this.sidePanelGroup.add(ts);
      }
    }

    const panelHit = new THREE.Mesh(
      new THREE.BoxGeometry(1.64, 1.7, 0.06),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.addInteractable(panelHit, 'side_panel', this.sidePanelGroup);
    this.caseGroup.add(this.sidePanelGroup);
  }

  private buildMotherboard() {
    this.moboGroup.position.set(-0.16, 1.1, -0.27);
    this.caseGroup.add(this.moboGroup);

    // PCB board
    this.moboSurfaceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.28,
    });
    const pcb = new THREE.Mesh(new THREE.BoxGeometry(1.04, 1.12, 0.032), this.moboSurfaceMat);
    pcb.castShadow = true;
    pcb.receiveShadow = true;
    this.moboGroup.add(pcb);

    // Click proxy when mobo isn't installed yet
    const moboSlotHit = new THREE.Mesh(
      new THREE.BoxGeometry(1.06, 1.14, 0.06),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    moboSlotHit.position.set(-0.16, 1.1, -0.29);
    this.addInteractable(moboSlotHit, 'mobo_slot');

    // Brushed VRM heatsinks (left & top)
    const hsMat = new THREE.MeshStandardMaterial({ color: 0x283241, roughness: 0.28, metalness: 0.85 });
    const vrmLeft = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.44, 0.09), hsMat);
    vrmLeft.position.set(-0.42, 0.24, 0.06);
    this.moboGroup.add(vrmLeft);

    const vrmTop = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.11, 0.08), hsMat);
    vrmTop.position.set(-0.12, 0.48, 0.055);
    this.moboGroup.add(vrmTop);

    // Chipset heatsink (bottom right)
    const chipset = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.05), hsMat);
    chipset.position.set(0.22, -0.32, 0.04);
    this.moboGroup.add(chipset);

    const chipsetLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.018, 0.012),
      new THREE.MeshStandardMaterial({ color: 0x06d6f0, emissive: 0x06d6f0, emissiveIntensity: 1.5 })
    );
    chipsetLed.position.set(0.22, -0.32, 0.068);
    this.moboGroup.add(chipsetLed);
    this.caseRgbMats.push(chipsetLed.material as THREE.MeshStandardMaterial);

    // CMOS Battery
    const cmos = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.015, 16),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.92 })
    );
    cmos.rotation.x = Math.PI / 2;
    cmos.position.set(0.02, -0.18, 0.025);
    this.moboGroup.add(cmos);

    // PCIe x16 metal reinforced slot
    const pcie = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.048, 0.045),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.28, metalness: 0.86 })
    );
    pcie.position.set(-0.22, -0.26, 0.038);
    this.moboGroup.add(pcie);

    // 4 Corner Mobo Mounting Screws (interactive!)
    const screwCoords = [
      [-0.45, 0.49],
      [0.45, 0.49],
      [-0.45, -0.49],
      [0.45, -0.49],
    ];
    const screwGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.03, 6);
    screwCoords.forEach(([sx, sy], i) => {
      const sMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.25, metalness: 0.9 });
      const screw = new THREE.Mesh(screwGeo, sMat);
      screw.rotation.x = Math.PI / 2;
      screw.position.set(sx, sy, 0.04);
      this.screwMeshes.push(screw);
      this.addInteractable(screw, `mobo_screw_${i}`, this.moboGroup);
    });

    // CPU Socket (gold pin grid, updates when bent!)
    this.socketPinsMat = new THREE.MeshStandardMaterial({
      map: createSocketPinsTexture(this.maxAniso, false),
      roughness: 0.35,
      metalness: 0.72,
    });
    const socketBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.28, 0.028),
      new THREE.MeshStandardMaterial({ color: 0x1e2530, roughness: 0.45, metalness: 0.5 })
    );
    socketBase.position.set(-0.08, 0.14, 0.028);
    this.moboGroup.add(socketBase);

    const pinsPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.21), this.socketPinsMat);
    pinsPlane.position.set(-0.08, 0.14, 0.044);
    this.moboGroup.add(pinsPlane);

    const socketHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.3, 0.09),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    socketHit.position.set(-0.08, 0.14, 0.055);
    this.addInteractable(socketHit, 'cpu_socket', this.moboGroup);

    // Retention latch lever on right side of socket
    this.socketLeverPivot.position.set(0.08, 0.02, 0.045);
    const leverRod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.01, 0.25, 8),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.22, metalness: 0.9 })
    );
    leverRod.position.set(0.02, 0.125, 0.01);
    this.socketLeverPivot.add(leverRod);
    const leverHook = new THREE.Mesh(
      new THREE.BoxGeometry(0.055, 0.018, 0.018),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.85 })
    );
    leverHook.position.set(0.04, 0.245, 0.01);
    this.socketLeverPivot.add(leverHook);
    const leverHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.29, 0.09),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    leverHit.position.set(0.02, 0.12, 0.02);
    this.addInteractable(leverHit, 'socket_lever', this.socketLeverPivot);
    this.moboGroup.add(this.socketLeverPivot);

    // CPU Chip & interactive thermal paste surface
    this.cpuGroup.position.set(-0.08, 0.14, 0.058);
    const cpuSub = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.22, 0.012),
      new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.5 })
    );
    this.cpuGroup.add(cpuSub);

    this.cpuIhsMat = new THREE.MeshStandardMaterial({
      map: createCpuIhsTexture(this.maxAniso, 'CPU', 'FLUX'),
      roughness: 0.26,
      metalness: 0.88,
    });
    const ihs = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.185, 0.018), this.cpuIhsMat);
    ihs.position.z = 0.012;
    this.cpuGroup.add(ihs);

    // Thermal paste canvas overlay plane (interactive painting!)
    const pasteMat = new THREE.MeshStandardMaterial({
      map: this.pasteTexture,
      transparent: true,
      roughness: 0.22,
      metalness: 0.15,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.pastePlane = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.18), pasteMat);
    this.pastePlane.position.z = 0.0225;
    this.addInteractable(this.pastePlane, 'cpu_paste_surface', this.cpuGroup);
    this.moboGroup.add(this.cpuGroup);

    // Cooler group mounted over CPU
    this.coolerGroup.position.set(-0.08, 0.14, 0.08);
    this.moboGroup.add(this.coolerGroup);

    // 4 DDR5 RAM Slots & Latches
    this.ramGroup.position.set(0.22, 0.14, 0.032);
    this.moboGroup.add(this.ramGroup);
    for (let i = 0; i < 4; i++) {
      const rx = -0.075 + i * 0.05;
      const slot = new THREE.Mesh(
        new THREE.BoxGeometry(0.024, 0.42, 0.035),
        new THREE.MeshStandardMaterial({ color: i % 2 === 1 ? 0x334155 : 0x111827, roughness: 0.6 })
      );
      slot.position.set(rx, 0, 0);
      this.ramGroup.add(slot);

      const latch = new THREE.Mesh(
        new THREE.BoxGeometry(0.028, 0.042, 0.048),
        new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.45 })
      );
      latch.position.set(rx, 0.225, 0.01);
      this.ramLatches.push(latch);
      this.ramGroup.add(latch);
    }
    const ramHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 0.48, 0.14),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    ramHit.position.set(0, 0, 0.05);
    this.addInteractable(ramHit, 'ram_slots', this.ramGroup);

    // M.2 SSD Stick
    this.ssdMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.075, 0.028),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.72 })
    );
    this.ssdMesh.position.set(-0.1, -0.11, 0.032);
    const ssdLabel = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.014, 0.008),
      new THREE.MeshStandardMaterial({ color: 0x06d6f0, emissive: 0x06d6f0, emissiveIntensity: 0.9 })
    );
    ssdLabel.position.set(0, 0, 0.016);
    this.ssdMesh.add(ssdLabel);
    this.moboGroup.add(this.ssdMesh);

    const ssdHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.35, 0.1, 0.06),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    ssdHit.position.set(-0.1, -0.11, 0.032);
    this.addInteractable(ssdHit, 'ssd_slot', this.moboGroup);

    // GPU Group mounted in PCIe slot
    this.gpuGroup.position.set(-0.14, -0.26, 0.26);
    this.moboGroup.add(this.gpuGroup);
    const gpuSlotHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.54, 0.12, 0.16),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    gpuSlotHit.position.set(-0.2, -0.26, 0.08);
    this.addInteractable(gpuSlotHit, 'gpu_slot', this.moboGroup);
  }

  private clearGroupResources(group: THREE.Group) {
    const toRemove = new Set<THREE.Object3D>();
    group.traverse((child) => {
      toRemove.add(child);
    });
    this.interactables = this.interactables.filter((obj) => !toRemove.has(obj));
    this.caseRgbMats = this.caseRgbMats.filter((mat) => {
      let used = false;
      this.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && !toRemove.has(obj) && (obj as THREE.Mesh).material === mat) {
          used = true;
        }
      });
      return used;
    });
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  private rebuildCooler(coolerId: string | null) {
    this.clearGroupResources(this.coolerGroup);
    this.coolerFanBlades = [];
    this.aioPumpRingMat = null;
    const spec = getPartById(coolerId);
    if (!spec) return;

    const accent = spec.accentColor;
    if (spec.coolerType === 'stock') {
      // Compact radial aluminum heatsink + top fan
      const sink = new THREE.Mesh(
        new THREE.CylinderGeometry(0.115, 0.115, 0.085, 20),
        new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.32, metalness: 0.85 })
      );
      sink.rotation.x = Math.PI / 2;
      sink.position.z = 0.04;
      this.coolerGroup.add(sink);
      const fan = this.buildCaseFan(0.095, accent);
      fan.group.position.z = 0.09;
      this.coolerGroup.add(fan.group);
      this.coolerFanBlades.push(fan.rotor);
    } else if (spec.coolerType === 'tower') {
      // Dual fin stack + copper heatpipes + RGB fan
      const finMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.32, metalness: 0.82 });
      const pipeMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.22, metalness: 0.92 });
      for (let i = 0; i < 6; i++) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.012), finMat);
        fin.position.z = 0.08 + i * 0.032;
        this.coolerGroup.add(fin);
      }
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(0.25, 0.29, 0.025),
        new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.3, metalness: 0.6 })
      );
      cap.position.z = 0.27;
      this.coolerGroup.add(cap);
      // 4 heatpipe tips
      for (const hx of [-0.07, -0.024, 0.024, 0.07]) {
        const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.28, 8), pipeMat);
        tip.rotation.x = Math.PI / 2;
        tip.position.set(hx, 0.11, 0.145);
        this.coolerGroup.add(tip);
      }
      const fan = this.buildCaseFan(0.115, accent);
      fan.group.position.set(0, 0, 0.29);
      this.coolerGroup.add(fan.group);
      this.coolerFanBlades.push(fan.rotor);
    } else {
      // AIO 360mm OLED pump block + curved braided hoses up to radiator with 3 spinning fans
      const pump = new THREE.Mesh(
        new THREE.CylinderGeometry(0.115, 0.118, 0.1, 24),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.65 })
      );
      pump.rotation.x = Math.PI / 2;
      pump.position.z = 0.05;
      this.coolerGroup.add(pump);

      this.aioPumpRingMat = new THREE.MeshStandardMaterial({
        color: accent,
        emissive: accent,
        emissiveIntensity: 1.4,
        roughness: 0.15,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.011, 10, 28), this.aioPumpRingMat);
      ring.position.z = 0.105;
      this.coolerGroup.add(ring);
      this.caseRgbMats.push(this.aioPumpRingMat);

      const tubeMat = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.72, metalness: 0.15 });
      const curve1 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.08, 0.06, 0.06),
        new THREE.Vector3(0.24, 0.28, 0.18),
        new THREE.Vector3(0.32, 0.48, 0.14),
      ]);
      const curve2 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.09, 0.0, 0.06),
        new THREE.Vector3(0.28, 0.22, 0.22),
        new THREE.Vector3(0.39, 0.48, 0.18),
      ]);
      this.coolerGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve1, 16, 0.018, 8, false), tubeMat));
      this.coolerGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve2, 16, 0.018, 8, false), tubeMat));

      // Top-mounted 360mm radiator bar + 3 fans
      const rad = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.06, 0.28),
        new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.5, metalness: 0.6 })
      );
      rad.position.set(0.08, 0.52, 0.14);
      this.coolerGroup.add(rad);
      for (let i = 0; i < 3; i++) {
        const f = this.buildCaseFan(0.115, accent);
        f.group.rotation.x = Math.PI / 2;
        f.group.position.set(-0.22 + i * 0.29, 0.485, 0.14);
        this.coolerGroup.add(f.group);
        this.coolerFanBlades.push(f.rotor);
      }
    }

    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.28, 0.34),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.z = 0.15;
    this.addInteractable(hit, 'cooler_unit', this.coolerGroup);
  }

  private rebuildRam(ramId: string | null) {
    for (const s of this.ramSticks) this.ramGroup.remove(s);
    this.ramSticks = [];
    const spec = getPartById(ramId);
    if (!spec) return;

    const count = spec.ramCount ?? 2;
    const indices = count === 4 ? [0, 1, 2, 3] : [1, 3];
    for (const idx of indices) {
      const stick = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, 0.39, 0.12),
        new THREE.MeshStandardMaterial({ color: spec.bodyColor, roughness: 0.38, metalness: 0.65 })
      );
      stick.add(body);
      const rgb = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, 0.36, 0.022),
        new THREE.MeshStandardMaterial({
          color: spec.accentColor,
          emissive: spec.accentColor,
          emissiveIntensity: spec.tier >= 2 ? 0.5 : 0,
          roughness: 0.15,
        })
      );
      rgb.position.z = 0.064;
      stick.add(rgb);
      if (spec.tier >= 2) this.caseRgbMats.push(rgb.material as THREE.MeshStandardMaterial);
      stick.position.set(-0.075 + idx * 0.05, 0, 0.065);
      this.ramGroup.add(stick);
      this.ramSticks.push(stick);
    }
  }

  private rebuildGpu(gpuId: string | null) {
    this.clearGroupResources(this.gpuGroup);
    this.gpuFanBlades = [];
    const spec = getPartById(gpuId);
    if (!spec) return;

    const len = spec.tier === 1 ? 0.58 : spec.tier === 2 ? 0.78 : spec.tier === 3 ? 0.94 : 1.02;
    const thick = spec.tier === 1 ? 0.095 : spec.tier === 2 ? 0.125 : 0.16;

    const shroud = new THREE.Mesh(
      new THREE.BoxGeometry(len, thick, 0.34),
      new THREE.MeshStandardMaterial({ color: spec.bodyColor, roughness: 0.32, metalness: 0.75 })
    );
    shroud.position.set(len * 0.24 - 0.16, 0, 0);
    shroud.castShadow = true;
    this.gpuGroup.add(shroud);

    // Metallic backplate
    const backplate = new THREE.Mesh(
      new THREE.BoxGeometry(len + 0.004, 0.016, 0.344),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.26, metalness: 0.88 })
    );
    backplate.position.set(len * 0.24 - 0.16, thick * 0.5 + 0.006, 0);
    this.gpuGroup.add(backplate);

    // Side glowing FLUX / RTX bar facing camera
    const glowMat = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      emissive: spec.accentColor,
      emissiveIntensity: 0.3,
      roughness: 0.15,
    });
    const ledBar = new THREE.Mesh(new THREE.BoxGeometry(len * 0.65, 0.024, 0.015), glowMat);
    ledBar.position.set(len * 0.24 - 0.14, 0.015, 0.174);
    this.gpuGroup.add(ledBar);
    this.caseRgbMats.push(glowMat);

    // 12VHPWR power socket block
    const pwrBlock = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.04, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 })
    );
    pwrBlock.position.set(len * 0.42 - 0.16, 0.03, 0.17);
    this.gpuGroup.add(pwrBlock);

    // Cooling fans underneath
    const fanCount = spec.tier === 1 ? 2 : 3;
    for (let i = 0; i < fanCount; i++) {
      const f = this.buildCaseFan(0.095, spec.accentColor);
      f.group.rotation.x = Math.PI / 2;
      const offset = (i - (fanCount - 1) / 2) * (len / (fanCount + 0.3));
      f.group.position.set(len * 0.24 - 0.16 + offset, -thick * 0.5 - 0.008, 0);
      this.gpuGroup.add(f.group);
      this.gpuFanBlades.push(f.rotor);
    }

    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(len + 0.04, thick + 0.04, 0.38),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(len * 0.24 - 0.16, 0, 0);
    this.addInteractable(hit, 'gpu_unit', this.gpuGroup);
  }

  private buildCables() {
    const cableDefs: Array<{
      key: keyof BuildState['cables'];
      color: number;
      radius: number;
      points: THREE.Vector3[];
      beaconPos: THREE.Vector3;
    }> = [
      {
        key: 'atx24',
        color: 0x06d6f0,
        radius: 0.022,
        points: [
          new THREE.Vector3(0.3, 1.24, -0.22),
          new THREE.Vector3(0.46, 1.2, -0.14),
          new THREE.Vector3(0.56, 0.88, -0.22),
          new THREE.Vector3(0.44, 0.45, -0.25),
        ],
        beaconPos: new THREE.Vector3(0.3, 1.24, -0.19),
      },
      {
        key: 'cpu8',
        color: 0x64748b,
        radius: 0.014,
        points: [
          new THREE.Vector3(-0.52, 1.6, -0.22),
          new THREE.Vector3(-0.56, 1.71, -0.16),
          new THREE.Vector3(-0.66, 1.68, -0.3),
        ],
        beaconPos: new THREE.Vector3(-0.52, 1.6, -0.19),
      },
      {
        key: 'cpuFan',
        color: 0xa855f7,
        radius: 0.008,
        points: [
          new THREE.Vector3(-0.18, 1.46, -0.14),
          new THREE.Vector3(-0.12, 1.56, -0.16),
          new THREE.Vector3(-0.08, 1.59, -0.22),
        ],
        beaconPos: new THREE.Vector3(-0.08, 1.59, -0.18),
      },
      {
        key: 'gpuPower',
        color: 0xf59e0b,
        radius: 0.018,
        points: [
          new THREE.Vector3(0.18, 0.86, 0.16),
          new THREE.Vector3(0.28, 0.72, 0.24),
          new THREE.Vector3(0.36, 0.46, 0.14),
        ],
        beaconPos: new THREE.Vector3(0.18, 0.86, 0.2),
      },
      {
        key: 'frontPanel',
        color: 0x22c55e,
        radius: 0.008,
        points: [
          new THREE.Vector3(0.24, 0.62, -0.22),
          new THREE.Vector3(0.42, 0.56, -0.18),
          new THREE.Vector3(0.62, 0.48, -0.22),
        ],
        beaconPos: new THREE.Vector3(0.24, 0.62, -0.19),
      },
    ];

    for (const def of cableDefs) {
      const curve = new THREE.CatmullRomCurve3(def.points);
      const mesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 18, def.radius, 8, false),
        new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.6, metalness: 0.18 })
      );
      this.caseGroup.add(mesh);
      this.cableMeshes[def.key] = mesh;

      // Glowing interactive target socket beacon
      const beacon = new THREE.Mesh(
        new THREE.TorusGeometry(0.052, 0.011, 8, 20),
        new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: 0.9 })
      );
      beacon.position.copy(def.beaconPos);
      this.caseGroup.add(beacon);
      this.cableBeacons[def.key] = beacon;

      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(0.085, 10, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.copy(def.beaconPos);
      this.addInteractable(hit, `cable_${def.key}`);
    }
  }

  private buildDust() {
    this.caseGroup.add(this.dustGroup);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      roughness: 0.95,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    const positions = [
      [-0.4, 0.52, 0.12, 0.2],
      [-0.1, 0.54, 0.05, 0.18],
      [0.25, 0.53, 0.16, 0.22],
      [-0.28, 1.24, -0.05, 0.21],
      [0.05, 1.28, -0.1, 0.16],
      [-0.55, 0.9, 0.1, 0.2],
      [0.12, 0.92, 0.12, 0.19],
      [0.64, 0.72, 0.05, 0.22],
      [0.64, 1.15, 0.02, 0.22],
      [-0.3, 0.34, 0.22, 0.18],
    ];
    for (const [x, y, z, s] of positions) {
      const m = new THREE.Mesh(new THREE.DodecahedronGeometry(s * 0.55, 0), mat.clone());
      m.position.set(x, y, z);
      m.scale.set(1.2, 0.7, 0.9);
      this.dustGroup.add(m);
      this.dustMeshes.push(m);
    }
    const dustHit = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 1.3, 0.5),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    dustHit.position.set(-0.08, 1.0, 0.02);
    this.addInteractable(dustHit, 'dust_zone', this.dustGroup);
  }

  private buildMonitorAndPeripherals() {
    const monGroup = new THREE.Group();
    monGroup.position.set(1.52, 0, -0.22);
    monGroup.rotation.y = -0.32;

    const metalMat = new THREE.MeshStandardMaterial({ color: 0x151b26, roughness: 0.42, metalness: 0.65 });
    // Stand base
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.032, 0.42), metalMat);
    base.position.y = 0.016;
    base.castShadow = true;
    monGroup.add(base);

    // Stand neck
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.84, 0.08), metalMat);
    neck.position.set(0, 0.42, -0.1);
    neck.castShadow = true;
    monGroup.add(neck);

    // Display housing
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(1.94, 1.12, 0.065), metalMat);
    bezel.position.set(0, 0.98, 0.02);
    bezel.castShadow = true;
    monGroup.add(bezel);

    // Back neon ring glow
    const backGlow = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.015, 8, 28),
      new THREE.MeshStandardMaterial({ color: 0x7c3aed, emissive: 0x7c3aed, emissiveIntensity: 1.5 })
    );
    backGlow.position.set(0, 0.98, -0.018);
    monGroup.add(backGlow);

    // Live CanvasTexture screen
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(1.86, 1.045),
      new THREE.MeshBasicMaterial({ map: this.monitorTexture })
    );
    screen.position.set(0, 0.98, 0.055);
    this.addInteractable(screen, 'monitor_screen', monGroup);
    monGroup.add(screen);

    this.scene.add(monGroup);

    // Mechanical RGB Keyboard
    const kbGroup = new THREE.Group();
    kbGroup.position.set(1.22, 0.015, 0.56);
    kbGroup.rotation.y = -0.26;
    const kbBase = new THREE.Mesh(
      new THREE.BoxGeometry(1.08, 0.032, 0.36),
      new THREE.MeshStandardMaterial({ color: 0x161d29, roughness: 0.45, metalness: 0.5 })
    );
    kbGroup.add(kbBase);
    const keyGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.0, 0.28),
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: 0x06d6f0,
        emissiveIntensity: 0.35,
        roughness: 0.5,
      })
    );
    keyGlow.rotation.x = -Math.PI / 2;
    keyGlow.position.y = 0.0175;
    kbGroup.add(keyGlow);
    this.caseRgbMats.push(keyGlow.material as THREE.MeshStandardMaterial);
    this.scene.add(kbGroup);

    // Wireless Mouse
    const mouse = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.055, 0.09, 6, 12),
      new THREE.MeshStandardMaterial({ color: 0x161d29, roughness: 0.35, metalness: 0.45 })
    );
    mouse.rotation.x = Math.PI / 2;
    mouse.scale.set(1, 1, 0.55);
    mouse.position.set(1.98, 0.032, 0.62);
    mouse.rotation.z = 0.22;
    this.scene.add(mouse);
  }

  private buildHoverIndicator() {
    this.hoverRing = new THREE.Mesh(
      new THREE.RingGeometry(0.04, 0.06, 20),
      new THREE.MeshBasicMaterial({ color: 0x06d6f0, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    this.hoverRing.visible = false;
    this.scene.add(this.hoverRing);
  }

  private buildParticlePools() {
    const MAX_SMOKE = 90;
    const MAX_SPARK = 70;
    const MAX_AIR = 50;

    for (let i = 0; i < MAX_SMOKE + MAX_SPARK + MAX_AIR; i++) {
      this.particles.push({
        active: false,
        life: 0,
        maxLife: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        size: 1,
        kind: i < MAX_SMOKE ? 'smoke_white' : i < MAX_SMOKE + MAX_SPARK ? 'spark' : 'air',
      });
    }

    const smokeGeo = new THREE.DodecahedronGeometry(0.08, 0);
    const smokeMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.48, depthWrite: false });
    this.smokeInstanced = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
    this.smokeInstanced.frustumCulled = false;
    this.scene.add(this.smokeInstanced);

    const sparkGeo = new THREE.BoxGeometry(0.018, 0.018, 0.065);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc857 });
    this.sparkInstanced = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARK);
    this.sparkInstanced.frustumCulled = false;
    this.scene.add(this.sparkInstanced);

    const airGeo = new THREE.SphereGeometry(0.032, 6, 6);
    const airMat = new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.35, depthWrite: false });
    this.airInstanced = new THREE.InstancedMesh(airGeo, airMat, MAX_AIR);
    this.airInstanced.frustumCulled = false;
    this.scene.add(this.airInstanced);
  }

  private spawnParticle(
    kind: Particle['kind'],
    origin: THREE.Vector3,
    vel: THREE.Vector3,
    maxLife: number,
    size: number
  ) {
    const startIdx = kind === 'smoke_white' || kind === 'smoke_black' ? 0 : kind === 'spark' ? 90 : 160;
    const endIdx = kind === 'smoke_white' || kind === 'smoke_black' ? 90 : kind === 'spark' ? 160 : 210;
    for (let i = startIdx; i < endIdx; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.life = 0;
        p.maxLife = maxLife;
        p.pos.copy(origin);
        p.vel.copy(vel);
        p.size = size;
        p.kind = kind;
        return;
      }
    }
  }

  public triggerExplosionBurst() {
    this.shakeIntensity = 0.22;
    const psuOrigin = new THREE.Vector3(-1.12, 0.42, 0.14);
    for (let i = 0; i < 42; i++) {
      this.spawnParticle(
        'spark',
        psuOrigin,
        new THREE.Vector3((Math.random() - 0.35) * 2.8, Math.random() * 2.5 + 0.6, Math.random() * 2.0 + 0.2),
        0.5 + Math.random() * 0.55,
        0.7 + Math.random() * 0.9
      );
    }
    for (let i = 0; i < 28; i++) {
      this.spawnParticle(
        'smoke_black',
        psuOrigin,
        new THREE.Vector3((Math.random() - 0.5) * 0.7, 0.65 + Math.random() * 0.85, (Math.random() - 0.3) * 0.5),
        1.6 + Math.random() * 1.4,
        1.1 + Math.random() * 1.4
      );
    }
  }

  public triggerAirBurst() {
    const target = new THREE.Vector3(-0.85, 1.0, 0.38);
    for (let i = 0; i < 12; i++) {
      this.spawnParticle(
        'air',
        target,
        new THREE.Vector3((Math.random() - 0.5) * 1.1, (Math.random() - 0.3) * 0.9, -1.2 - Math.random() * 0.6),
        0.35 + Math.random() * 0.25,
        0.6 + Math.random() * 0.9
      );
    }
  }

  public setCameraPreset(preset: CameraPreset) {
    const p = CAMERA_PRESETS[preset];
    this.camTargetPos = p.pos.clone();
    this.camTargetLook = p.target.clone();
  }

  public syncState(
    build: BuildState,
    telemetry: TelemetryState,
    workMode: WorkMode,
    monitorApp: MonitorApp
  ) {
    this.buildState = build;
    this.telemetryState = telemetry;
    this.workMode = workMode;
    this.monitorApp = monitorApp;

    // Update case theme color
    if (this.lastCaseId !== build.caseId) {
      this.lastCaseId = build.caseId;
      const caseSpec = getPartById(build.caseId);
      if (caseSpec) {
        this.caseFrameMat.color.set(caseSpec.bodyColor);
      }
    }

    // Motherboard texture & visibility
    const hasMobo = Boolean(build.moboId);
    this.moboGroup.visible = hasMobo;
    if (this.lastMoboId !== build.moboId) {
      this.lastMoboId = build.moboId;
      const mobo = getPartById(build.moboId);
      if (mobo) {
        this.moboSurfaceMat.map?.dispose();
        this.moboSurfaceMat.map = createMotherboardTexture(this.maxAniso, mobo.bodyColor, mobo.accentColor, mobo.name);
        this.moboSurfaceMat.needsUpdate = true;
      }
    }

    // Socket pins bent visual
    if (this.lastPinsBent !== build.cpuPinsBent) {
      this.lastPinsBent = build.cpuPinsBent;
      this.socketPinsMat.map?.dispose();
      this.socketPinsMat.map = createSocketPinsTexture(this.maxAniso, build.cpuPinsBent);
      this.socketPinsMat.needsUpdate = true;
    }

    // Corner screws visual (sunk in vs raised)
    build.moboScrews.forEach((tight, i) => {
      const m = this.screwMeshes[i];
      if (!m) return;
      m.position.z = tight ? 0.021 : 0.068;
      (m.material as THREE.MeshStandardMaterial).color.set(tight ? 0xd4af37 : 0x38bdf8);
    });

    // CPU & IHS
    this.cpuGroup.visible = Boolean(build.cpuId);
    if (this.lastCpuId !== build.cpuId) {
      this.lastCpuId = build.cpuId;
      const cpu = getPartById(build.cpuId);
      if (cpu) {
        const parts = cpu.name.split(' ');
        this.cpuIhsMat.map?.dispose();
        this.cpuIhsMat.map = createCpuIhsTexture(this.maxAniso, parts.slice(0, 2).join(' '), parts.slice(2).join(' ') || cpu.brand);
        this.cpuIhsMat.needsUpdate = true;
      }
    }

    // Thermal paste texture
    redrawThermalPasteCanvas(this.pasteCanvas, this.pasteTexture, build.pastePoints);

    // Cooler
    if (this.lastCoolerId !== build.coolerId) {
      this.lastCoolerId = build.coolerId;
      this.rebuildCooler(build.coolerId);
    }
    this.coolerGroup.visible = Boolean(build.coolerId);

    // RAM
    if (this.lastRamId !== build.ramId) {
      this.lastRamId = build.ramId;
      this.rebuildRam(build.ramId);
    }
    this.ramSticks.forEach((stick, i) => {
      stick.visible = i < build.ramInstalledCount;
      // Visually pop unseated RAM out along +Z
      stick.position.z = build.ramUnseated ? 0.115 : 0.062;
    });

    // GPU & bracket
    this.gpuBracketMesh.visible = !build.gpuBracketRemoved;
    if (this.lastGpuId !== build.gpuId) {
      this.lastGpuId = build.gpuId;
      this.rebuildGpu(build.gpuId);
    }
    this.gpuGroup.visible = Boolean(build.gpuId);
    this.gpuGroup.position.z = build.gpuSeated ? 0.25 : 0.34;

    // SSD
    this.ssdMesh.visible = Boolean(build.ssdId);

    // PSU
    this.psuGroup.visible = Boolean(build.psuId);
    if (this.lastPsuId !== build.psuId) {
      this.lastPsuId = build.psuId;
      const psu = getPartById(build.psuId);
      if (psu) {
        this.psuLabelMat.map?.dispose();
        this.psuLabelMat.map = createPsuLabelTexture(
          this.maxAniso,
          psu.watts,
          psu.name,
          build.damaged.psu ? '#ef4444' : psu.accentColor
        );
        this.psuLabelMat.needsUpdate = true;
      }
    }

    // Cables & beacons
    for (const [key, mesh] of Object.entries(this.cableMeshes)) {
      const plugged = build.cables[key as keyof BuildState['cables']];
      mesh.visible = hasMobo && plugged;
      const beacon = this.cableBeacons[key];
      if (beacon) {
        const showBeacon = hasMobo && (workMode === 'cables' || (!plugged && workMode === 'repair'));
        beacon.visible = showBeacon && !plugged;
      }
    }

    // Dust cluster opacity
    this.dustGroup.visible = build.dustLevel > 4;
    const dustNorm = Math.min(1, build.dustLevel / 100);
    for (const dm of this.dustMeshes) {
      (dm.material as THREE.MeshStandardMaterial).opacity = dustNorm * 0.58;
    }

    this.refreshMonitorTexture();
  }

  private refreshMonitorTexture() {
    drawMonitorScreen(
      this.monitorCanvas,
      this.monitorTexture,
      this.buildState,
      this.telemetryState,
      this.monitorApp,
      this.elapsed
    );
  }

  private getHoverInfo(id: string): HoverTargetInfo {
    const b = this.buildState;
    switch (id) {
      case 'side_panel':
        return {
          id,
          label: 'Стеклянная панель',
          hint: b.sidePanelOpen ? 'Нажмите, чтобы закрыть корпус' : 'Нажмите, чтобы снять стекло',
          status: 'action',
        };
      case 'power_button':
        return { id, label: 'Кнопка питания (PWR)', hint: 'Запустить или выключить ПК', status: 'action' };
      case 'monitor_screen':
        return { id, label: 'Монитор FLUX OS', hint: 'Открыть рабочий стол / BIOS / Бенчмарк', status: 'action' };
      case 'mobo_slot':
        return { id, label: 'Место материнской платы', hint: b.moboId ? 'Плата установлена' : 'Выберите плату внизу для установки', status: b.moboId ? 'ok' : 'action' };
      case 'socket_lever':
        return {
          id,
          label: 'Рычаг сокета CPU',
          hint: b.socketLeverOpen ? 'Закрыть рамку сокета' : 'Открыть рамку сокета',
          status: 'action',
        };
      case 'cpu_socket':
        return {
          id,
          label: b.cpuPinsBent ? 'Сокет CPU (погнуты ножки!)' : 'Сокет CPU',
          hint: b.cpuPinsBent ? 'Нажмите в режиме «Ремонт», чтобы выпрямить ножки' : 'Откройте рычаг и установите процессор',
          status: b.cpuPinsBent ? 'error' : 'action',
        };
      case 'cpu_paste_surface':
        return {
          id,
          label: `Крышка CPU · Паста ${Math.round(b.pasteCoverage)}%`,
          hint: this.workMode === 'paste' ? 'Зажмите ЛКМ и нанесите термопасту!' : 'Переключитесь в «Термопаста»',
          status: b.pasteCoverage >= 55 ? 'ok' : 'warn',
        };
      case 'cooler_unit':
        return {
          id,
          label: 'Система охлаждения',
          hint: this.workMode === 'build' || this.workMode === 'repair' ? 'Нажмите, чтобы снять кулер (для доступа к CPU/пасте)' : 'Охлаждение установлено',
          status: b.cables.cpuFan ? 'ok' : 'warn',
        };
      case 'ram_slots':
        return {
          id,
          label: b.ramUnseated ? 'ОЗУ (не до конца вставлена!)' : 'Слоты памяти DDR5',
          hint: b.ramUnseated ? 'Нажмите, чтобы дощелкнуть планки' : b.ramLatchesOpen ? 'Защелки открыты — вставьте/защелкните ОЗУ' : 'Нажмите для управления защелками ОЗУ',
          status: b.ramUnseated ? 'error' : 'action',
        };
      case 'gpu_bracket':
        return { id, label: 'Заглушка PCIe корпуса', hint: 'Снимите заглушку перед установкой видеокарты', status: 'action' };
      case 'gpu_slot':
      case 'gpu_unit':
        return { id, label: 'Видеокарта / слот PCIe', hint: b.gpuId ? (b.gpuSeated ? 'Нажмите, чтобы снять GPU' : 'Нажмите, чтобы вставить до щелчка') : 'Снимите заглушку и выберите видеокарту', status: 'action' };
      case 'ssd_slot':
        return { id, label: 'Слот M.2 NVMe', hint: b.ssdId ? 'SSD установлен' : 'Выберите SSD внизу', status: b.ssdId ? 'ok' : 'action' };
      case 'psu_slot':
        return {
          id,
          label: b.damaged.psu ? 'Сгоревший БП!' : 'Блок питания (PSU)',
          hint: b.damaged.psu ? 'Замените в магазине или выберите исправный БП' : 'Нажмите для фокуса на БП',
          status: b.damaged.psu ? 'error' : 'ok',
        };
      case 'dust_zone':
        return {
          id,
          label: `Пыль в корпусе: ${Math.round(b.dustLevel)}%`,
          hint: 'Удерживайте ЛКМ в режиме «Ремонт», чтобы продуть воздухом',
          status: b.dustLevel > 20 ? 'warn' : 'ok',
        };
      default:
        if (id.startsWith('mobo_screw_')) {
          const i = Number(id.replace('mobo_screw_', ''));
          return {
            id,
            label: `Винт крепления #${i + 1}`,
            hint: b.moboScrews[i] ? 'Затянут' : 'Нажмите, чтобы закрутить отверткой',
            status: b.moboScrews[i] ? 'ok' : 'action',
          };
        }
        if (id.startsWith('cable_')) {
          const key = id.replace('cable_', '') as keyof BuildState['cables'];
          return {
            id,
            label: `Кабель ${key.toUpperCase()}`,
            hint: b.cables[key] ? 'Подключен' : 'Нажмите, чтобы подключить разъем',
            status: b.cables[key] ? 'ok' : 'warn',
          };
        }
        return { id, label: id, hint: '', status: 'action' };
    }
  }

  private updatePointer(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private findInteractiveHit(): THREE.Intersection | null {
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactables, false);
    for (const h of hits) {
      // Skip invisible ancestors
      let vis = true;
      let cur: THREE.Object3D | null = h.object;
      while (cur) {
        if (!cur.visible) {
          vis = false;
          break;
        }
        cur = cur.parent;
      }
      if (!vis) continue;
      const id = h.object.userData.interactId as string | undefined;
      if (!id) continue;
      // Ignore side panel hit when panel is open so player can click inside case
      if (id === 'side_panel' && this.buildState.sidePanelOpen) continue;
      // Only let dust zone catch rays when in repair mode & dusty
      if (id === 'dust_zone' && (this.workMode !== 'repair' || this.buildState.dustLevel <= 4)) continue;
      // Only let paste plane capture when in paste mode & no cooler on top
      if (id === 'cpu_paste_surface' && this.workMode !== 'paste') continue;
      if (id === 'cpu_paste_surface' && this.buildState.coolerId) continue;
      // Ignore cable beacons when not in cables/repair mode
      if (id.startsWith('cable_') && this.workMode !== 'cables' && this.workMode !== 'repair') continue;
      // Allow clicking cooler only in build/repair when installed
      if (id === 'cooler_unit' && this.workMode === 'paste') continue;
      return h;
    }
    return null;
  }

  private onPointerMove = (e: PointerEvent) => {
    this.updatePointer(e);

    // Drag painting thermal paste
    if (this.isPaintingPaste && this.workMode === 'paste' && this.buildState.cpuId && !this.buildState.coolerId) {
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObject(this.pastePlane, false);
      if (hits.length > 0 && hits[0].uv) {
        const now = performance.now();
        if (now - this.lastPaintEmit > 60) {
          this.lastPaintEmit = now;
          const x = (hits[0].uv.x - 0.5) * 2;
          const y = (0.5 - hits[0].uv.y) * 2;
          this.callbacks.onInteract('cpu_paste_surface', { x, y });
        }
      }
      return;
    }

    // Drag spraying compressed air
    if (this.isSprayingAir && this.workMode === 'repair' && this.buildState.dustLevel > 4) {
      const now = performance.now();
      if (now - this.lastPaintEmit > 110) {
        this.lastPaintEmit = now;
        this.triggerAirBurst();
        this.callbacks.onInteract('dust_zone');
      }
      return;
    }

    const now = performance.now();
    if (now - this.lastHoverRaycast < 45) return;
    this.lastHoverRaycast = now;

    const hit = this.findInteractiveHit();
    if (hit) {
      const id = hit.object.userData.interactId as string;
      this.hoveredTargetId = id;
      this.renderer.domElement.style.cursor = this.workMode === 'paste' && id === 'cpu_paste_surface' ? 'crosshair' : 'pointer';
      this.hoverRing.visible = true;
      this.hoverRing.position.copy(hit.point).addScaledVector(hit.face?.normal ?? new THREE.Vector3(0, 0, 1), 0.015);
      this.hoverRing.lookAt(this.camera.position);
      this.callbacks.onHoverChange(this.getHoverInfo(id), e.clientX, e.clientY);
    } else if (this.hoveredTargetId !== null) {
      this.hoveredTargetId = null;
      this.renderer.domElement.style.cursor = 'grab';
      this.hoverRing.visible = false;
      this.callbacks.onHoverChange(null, 0, 0);
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.updatePointer(e);
    const hit = this.findInteractiveHit();
    if (!hit) return;
    const id = hit.object.userData.interactId as string;

    if (id === 'cpu_paste_surface' && this.workMode === 'paste' && !this.buildState.coolerId) {
      this.isPaintingPaste = true;
      this.controls.enabled = false;
      if (hit.uv) {
        this.callbacks.onInteract(id, { x: (hit.uv.x - 0.5) * 2, y: (0.5 - hit.uv.y) * 2 });
      }
      return;
    }

    if (id === 'dust_zone' && this.workMode === 'repair' && this.buildState.dustLevel > 4) {
      this.isSprayingAir = true;
      this.controls.enabled = false;
      this.triggerAirBurst();
      this.callbacks.onInteract(id);
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.isPaintingPaste || this.isSprayingAir) {
      this.isPaintingPaste = false;
      this.isSprayingAir = false;
      this.controls.enabled = true;
      return;
    }
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (dist > 6) return; // was an orbit drag, not a click

    this.updatePointer(e);
    const hit = this.findInteractiveHit();
    if (!hit) return;
    const id = hit.object.userData.interactId as string;
    if (id === 'monitor_screen') {
      this.callbacks.onOpenMonitor();
      return;
    }
    this.callbacks.onInteract(id);
  };

  private onResize = () => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloomPass) this.bloomPass.resolution.set(w, h);
  };

  private bindEvents() {
    const el = this.renderer.domElement;
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('resize', this.onResize);
    el.addEventListener('webglcontextlost', (ev) => ev.preventDefault());
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsed += dt;

    // 1. Smooth damped camera preset transitions
    if (this.camTargetPos && this.camTargetLook) {
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.camTargetPos.x, 5.2, dt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.camTargetPos.y, 5.2, dt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.camTargetPos.z, 5.2, dt);
      this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.camTargetLook.x, 5.2, dt);
      this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.camTargetLook.y, 5.2, dt);
      this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.camTargetLook.z, 5.2, dt);
      if (this.camera.position.distanceTo(this.camTargetPos) < 0.015) {
        this.camTargetPos = null;
        this.camTargetLook = null;
      }
    }

    // Subtle explosion camera shake decay
    if (this.shakeIntensity > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = THREE.MathUtils.damp(this.shakeIntensity, 0, 7.5, dt);
    }

    this.controls.update();

    // 2. Side glass panel slide animation
    const panelTargetZ = this.buildState.sidePanelOpen ? 1.05 : 0.435;
    const panelTargetX = this.buildState.sidePanelOpen ? -0.45 : 0;
    this.sidePanelGroup.position.z = THREE.MathUtils.damp(this.sidePanelGroup.position.z, panelTargetZ, 6.5, dt);
    this.sidePanelGroup.position.x = THREE.MathUtils.damp(this.sidePanelGroup.position.x, panelTargetX, 6.5, dt);
    this.sidePanelGroup.visible = this.sidePanelGroup.position.z < 1.02;

    // 3. Socket lever & RAM latch animations
    const leverTargetAngle = this.buildState.socketLeverOpen ? -0.78 : 0;
    this.socketLeverPivot.rotation.x = THREE.MathUtils.damp(this.socketLeverPivot.rotation.x, leverTargetAngle, 9, dt);

    const latchTargetAngle = this.buildState.ramLatchesOpen ? -0.45 : 0;
    for (const l of this.ramLatches) {
      l.rotation.x = THREE.MathUtils.damp(l.rotation.x, latchTargetAngle, 9, dt);
    }

    // Spin tightened mobo screws smoothly
    this.screwMeshes.forEach((m, i) => {
      if (this.buildState.moboScrews[i] && this.screwAngles[i] < Math.PI * 2) {
        this.screwAngles[i] = Math.min(Math.PI * 2, this.screwAngles[i] + dt * 12);
        m.rotation.z = this.screwAngles[i];
      } else if (!this.buildState.moboScrews[i]) {
        this.screwAngles[i] = 0;
      }
    });

    // 4. Case / Cooler / GPU fan spinning & RGB lighting
    const isRunning =
      this.telemetryState.powerState === 'booting' ||
      this.telemetryState.powerState === 'os' ||
      this.telemetryState.powerState === 'bios' ||
      this.telemetryState.powerState === 'bsod';

    const fanSpeed = isRunning ? (this.telemetryState.fanRpm / 1200) * 14 : 0;
    const cpuFanSpeed = isRunning && this.buildState.cables.cpuFan ? fanSpeed * 1.15 : 0;

    for (const rotor of this.caseFanBlades) rotor.rotation.z -= fanSpeed * dt;
    for (const rotor of this.coolerFanBlades) rotor.rotation.z -= cpuFanSpeed * dt;
    for (const rotor of this.gpuFanBlades) {
      if (isRunning && this.buildState.cables.gpuPower) rotor.rotation.z -= fanSpeed * dt;
    }

    // Dynamic RGB illumination inside PC
    const rgbIntensity = isRunning
      ? this.telemetryState.powerState === 'bsod' || this.telemetryState.cpuTemp > 90
        ? 1.8
        : 1.15
      : 0.14;
    const caseSpec = getPartById(this.buildState.caseId);
    const targetRgbHex =
      this.telemetryState.cpuTemp > 92 || this.telemetryState.powerState === 'bsod'
        ? 0xef4444
        : new THREE.Color(caseSpec?.accentColor ?? '#06d6f0').getHex();
    _dummyColor.setHex(targetRgbHex);
    for (const mat of this.caseRgbMats) {
      mat.emissive.lerp(_dummyColor, dt * 4);
      mat.emissiveIntensity = THREE.MathUtils.damp(mat.emissiveIntensity, rgbIntensity, 5, dt);
    }
    this.caseLight.color.lerp(_dummyColor, dt * 4);
    this.caseLight.intensity = THREE.MathUtils.damp(
      this.caseLight.intensity,
      isRunning ? (this.telemetryState.powerState === 'bsod' ? 2.4 : 1.7) : 0.15,
      5,
      dt
    );

    // Beacon pulse for unplugged cables
    for (const beacon of Object.values(this.cableBeacons)) {
      if (beacon.visible) {
        const s = 0.9 + Math.sin(this.elapsed * 5.2) * 0.18;
        beacon.scale.set(s, s, s);
        beacon.lookAt(this.camera.position);
      }
    }

    // 5. Continuous fault VFX (smoke & sparks when overheating, burned CPU, or exploded PSU)
    const isOverheating = isRunning && this.telemetryState.cpuTemp > 92;
    const isCpuSmoke = isOverheating || this.buildState.damaged.cpu;
    const isPsuSmoke = this.telemetryState.powerState === 'exploded' || this.buildState.damaged.psu;
    const isPsuOverload =
      isRunning &&
      this.telemetryState.psuCapacityW > 0 &&
      this.telemetryState.powerDrawW > this.telemetryState.psuCapacityW * 0.96;

    if (isCpuSmoke) {
      this.smokeEmitAccum += dt;
      if (this.smokeEmitAccum > 0.08) {
        this.smokeEmitAccum = 0;
        _tmpVec.set(-0.98 + (Math.random() - 0.5) * 0.14, 1.28, -0.15);
        this.spawnParticle(
          this.buildState.damaged.cpu ? 'smoke_black' : 'smoke_white',
          _tmpVec,
          new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.55 + Math.random() * 0.35, (Math.random() - 0.5) * 0.2),
          1.4 + Math.random() * 0.7,
          0.9 + Math.random() * 0.6
        );
      }
    }
    if (isPsuSmoke) {
      this.smokeEmitAccum += dt;
      if (this.smokeEmitAccum > 0.09) {
        this.smokeEmitAccum = 0;
        _tmpVec.set(-1.14 + (Math.random() - 0.5) * 0.22, 0.45, 0.12);
        this.spawnParticle(
          'smoke_black',
          _tmpVec,
          new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.48 + Math.random() * 0.35, (Math.random() - 0.3) * 0.22),
          1.5 + Math.random() * 0.9,
          1.15 + Math.random() * 0.8
        );
      }
    }
    if (isPsuOverload || (isOverheating && Math.random() < 0.35)) {
      this.sparkEmitAccum += dt;
      if (this.sparkEmitAccum > 0.14) {
        this.sparkEmitAccum = 0;
        const origin = isPsuOverload ? _tmpVec.set(-1.12, 0.38, 0.18) : _tmpVec.set(-0.96, 1.25, -0.1);
        this.sparkLight.position.copy(origin);
        this.sparkLight.intensity = 3.2;
        for (let k = 0; k < 4; k++) {
          this.spawnParticle(
            'spark',
            origin,
            new THREE.Vector3((Math.random() - 0.5) * 1.8, Math.random() * 1.6 + 0.3, Math.random() * 1.2 + 0.2),
            0.35 + Math.random() * 0.25,
            0.6 + Math.random() * 0.6
          );
        }
      }
    }
    this.sparkLight.intensity = THREE.MathUtils.damp(this.sparkLight.intensity, 0, 14, dt);

    // Update particle instanced meshes
    this.updateParticles(dt);

    // 6. Refresh 3D monitor canvas periodically when running
    this.monitorRefreshAccum += dt;
    if (this.monitorRefreshAccum > 0.22) {
      this.monitorRefreshAccum = 0;
      if (isRunning) this.refreshMonitorTexture();
    }

    // Render
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) this.afterDraw(this.tick);
    else this.frameId = requestAnimationFrame(this.tick);
  };

  private updateParticles(dt: number) {
    let sIdx = 0;
    let spIdx = 0;
    let aIdx = 0;

    for (const p of this.particles) {
      if (!p.active) {
        if (p.kind === 'smoke_white' || p.kind === 'smoke_black') {
          _scale.set(0, 0, 0);
          _mat4.compose(_tmpVec.set(0, -10, 0), _quat, _scale);
          if (sIdx < 90) this.smokeInstanced.setMatrixAt(sIdx++, _mat4);
        } else if (p.kind === 'spark') {
          _scale.set(0, 0, 0);
          _mat4.compose(_tmpVec.set(0, -10, 0), _quat, _scale);
          if (spIdx < 70) this.sparkInstanced.setMatrixAt(spIdx++, _mat4);
        } else {
          _scale.set(0, 0, 0);
          _mat4.compose(_tmpVec.set(0, -10, 0), _quat, _scale);
          if (aIdx < 50) this.airInstanced.setMatrixAt(aIdx++, _mat4);
        }
        continue;
      }

      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      const norm = p.life / p.maxLife;
      p.pos.addScaledVector(p.vel, dt);

      if (p.kind === 'smoke_white' || p.kind === 'smoke_black') {
        p.vel.x += Math.sin(this.elapsed * 2 + sIdx) * dt * 0.2;
        const sc = p.size * (0.55 + norm * 1.6) * (1 - norm * 0.3);
        _scale.set(sc, sc, sc);
        _mat4.compose(p.pos, _quat, _scale);
        if (sIdx < 90) {
          this.smokeInstanced.setMatrixAt(sIdx, _mat4);
          _dummyColor.setHex(p.kind === 'smoke_black' ? 0x1e2128 : 0xd1d5db);
          this.smokeInstanced.setColorAt(sIdx, _dummyColor);
          sIdx++;
        }
      } else if (p.kind === 'spark') {
        p.vel.y -= 5.4 * dt; // gravity
        if (p.pos.y < 0.01) {
          p.pos.y = 0.01;
          p.vel.y *= -0.35;
        }
        const sc = p.size * (1 - norm);
        _scale.set(sc, sc, sc);
        _mat4.compose(p.pos, _quat, _scale);
        if (spIdx < 70) this.sparkInstanced.setMatrixAt(spIdx++, _mat4);
      } else {
        const sc = p.size * (0.4 + norm * 1.2);
        _scale.set(sc, sc, sc);
        _mat4.compose(p.pos, _quat, _scale);
        if (aIdx < 50) this.airInstanced.setMatrixAt(aIdx++, _mat4);
      }
    }

    this.smokeInstanced.instanceMatrix.needsUpdate = true;
    if (this.smokeInstanced.instanceColor) this.smokeInstanced.instanceColor.needsUpdate = true;
    this.sparkInstanced.instanceMatrix.needsUpdate = true;
    this.airInstanced.instanceMatrix.needsUpdate = true;
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    const el = this.renderer.domElement;
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('resize', this.onResize);
    this.controls.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (el.parentNode) el.parentNode.removeChild(el);
  }
}

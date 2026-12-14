import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Volume2, RotateCcw } from 'lucide-react';
import type { PersonaProfile } from '../types/persona';

interface ThreeStudioStageProps {
  activePersona: PersonaProfile | null;
  speechEnergy: number;
  isSpeaking: boolean;
  onTriggerGreetingVoice?: () => void;
}

type CameraPreset = 'portrait' | 'orbit' | 'rig';
type FinishPreset = 'brass' | 'slate' | 'cobalt';

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  portrait: { pos: [0, 2.05, 4.35], target: [0, 1.55, 0] },
  orbit: { pos: [3.6, 2.55, 3.8], target: [0, 1.35, 0] },
  rig: { pos: [-2.4, 1.4, 2.75], target: [0.3, 1.15, 0.25] },
};

const FINISH_PALETTES: Record<FinishPreset, { accentHex: number; bodyHex: number; label: string }> = {
  brass: { accentHex: 0xc89b4b, bodyHex: 0x263244, label: 'Brushed Brass' },
  slate: { accentHex: 0x94a3b8, bodyHex: 0x1e293b, label: 'Anodized Slate' },
  cobalt: { accentHex: 0x0284c7, bodyHex: 0x172554, label: 'Cobalt Alloy' },
};

// Reusable scratch vectors to eliminate GC in animation loop
const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3(1, 1, 1);

function createFloorCanvasTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#111827';
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    const step = 32;
    for (let i = 0; i <= 512; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(256, 256, 190, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 126);
    grad.addColorStop(0, 'rgba(2, 6, 23, 0.65)');
    grad.addColorStop(0.55, 'rgba(2, 6, 23, 0.28)');
    grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFallbackPortraitTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 512, 640);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 640);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 24, 464, 592);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PersonaLab 3D Stage', 256, 290);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '400 18px sans-serif';
    ctx.fillText('Load a persona to project portrait', 256, 330);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function ThreeStudioStage({
  activePersona,
  speechEnergy,
  isSpeaking,
  onTriggerGreetingVoice,
}: ThreeStudioStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockOpen, setDockOpen] = useState(true);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('portrait');
  const [finish, setFinish] = useState<FinishPreset>('brass');
  const [explodeFactor, setExplodeFactor] = useState<number>(0);
  const [contextLost, setContextLost] = useState(false);

  const energyRef = useRef(speechEnergy);
  energyRef.current = speechEnergy;
  const speakingRef = useRef(isSpeaking);
  speakingRef.current = isSpeaking;
  const explodeTargetRef = useRef(explodeFactor / 100);
  explodeTargetRef.current = explodeFactor / 100;
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const cameraTransitionRef = useRef<{
    active: boolean;
    pos: THREE.Vector3;
    target: THREE.Vector3;
  }>({
    active: false,
    pos: new THREE.Vector3(...CAMERA_PRESETS.portrait.pos),
    target: new THREE.Vector3(...CAMERA_PRESETS.portrait.target),
  });

  const screenMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const accentMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const bodyMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useEffect(() => {
    const pal = FINISH_PALETTES[finish];
    if (accentMatRef.current) accentMatRef.current.color.setHex(pal.accentHex);
    if (bodyMatRef.current) bodyMatRef.current.color.setHex(pal.bodyHex);
  }, [finish]);

  useEffect(() => {
    const mat = screenMatRef.current;
    if (!mat) return;
    if (!activePersona?.portraitSrc) {
      const fallback = createFallbackPortraitTexture();
      mat.map = fallback;
      mat.needsUpdate = true;
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      if (mat.map) mat.map.dispose();
      mat.map = tex;
      mat.needsUpdate = true;
    };
    img.src = activePersona.portraitSrc;
  }, [activePersona?.portraitSrc]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight - 64;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const bgHex = 0x0b1120;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.045);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 80);
    camera.position.set(...CAMERA_PRESETS.portrait.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.portrait.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 2.0;
    controls.maxDistance = 10.5;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.addEventListener('start', () => {
      cameraTransitionRef.current.active = false;
    });

    // 3-Point Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xcbd5e1, 0x1e293b, 0.7);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(4.5, 6.5, 4.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -4.5;
    keyLight.shadow.camera.right = 4.5;
    keyLight.shadow.camera.top = 4.5;
    keyLight.shadow.camera.bottom = -4.5;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rimLight.position.set(-4.2, 3.8, -3.5);
    scene.add(rimLight);

    // Ground Floor + Contact Shadow
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const floorTex = createFloorCanvasTexture(maxAniso);
    const floorGeo = new THREE.CircleGeometry(14, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.72,
      metalness: 0.18,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const contactTex = createContactShadowTexture();
    const contactGeo = new THREE.PlaneGeometry(4.2, 4.2);
    contactGeo.rotateX(-Math.PI / 2);
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const contactPlane = new THREE.Mesh(contactGeo, contactMat);
    contactPlane.position.y = 0.02;
    scene.add(contactPlane);

    // Materials with varied roughness/metalness
    const initialPal = FINISH_PALETTES[finishRef.current];
    const bodyMat = new THREE.MeshStandardMaterial({
      color: initialPal.bodyHex,
      roughness: 0.55,
      metalness: 0.28,
    });
    bodyMatRef.current = bodyMat;

    const accentMat = new THREE.MeshStandardMaterial({
      color: initialPal.accentHex,
      roughness: 0.2,
      metalness: 0.92,
    });
    accentMatRef.current = accentMat;

    const matteCharcoalMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.82,
      metalness: 0.12,
    });

    const lensMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.45,
      clearcoat: 1.0,
    });

    // Hero Group 1: Stepped Lathe Pedestal Assembly (bottom-center at y=0)
    const pedestalGroup = new THREE.Group();
    const lathePoints = [
      new THREE.Vector2(0, 0.02),
      new THREE.Vector2(1.42, 0.02),
      new THREE.Vector2(1.36, 0.14),
      new THREE.Vector2(1.18, 0.18),
      new THREE.Vector2(1.12, 0.28),
      new THREE.Vector2(0.0, 0.28),
    ];
    const baseGeo = new THREE.LatheGeometry(lathePoints, 48);
    const baseMesh = new THREE.Mesh(baseGeo, bodyMat);
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    pedestalGroup.add(baseMesh);

    const trimRingGeo = new THREE.TorusGeometry(1.16, 0.025, 16, 64);
    trimRingGeo.rotateX(Math.PI / 2);
    const trimRing = new THREE.Mesh(trimRingGeo, accentMat);
    trimRing.position.y = 0.28;
    trimRing.castShadow = true;
    pedestalGroup.add(trimRing);

    const stageDeckGeo = new THREE.CylinderGeometry(1.04, 1.06, 0.04, 48);
    const stageDeck = new THREE.Mesh(stageDeckGeo, matteCharcoalMat);
    stageDeck.position.y = 0.3;
    stageDeck.receiveShadow = true;
    pedestalGroup.add(stageDeck);
    scene.add(pedestalGroup);

    // Instanced acoustic resonator pins around pedestal perimeter (32 instances)
    const pinCount = 32;
    const pinGeo = new THREE.CylinderGeometry(0.022, 0.026, 0.07, 10);
    const pinInstanced = new THREE.InstancedMesh(pinGeo, accentMat, pinCount);
    for (let i = 0; i < pinCount; i++) {
      const angle = (i / pinCount) * Math.PI * 2;
      _tmpPos.set(Math.cos(angle) * 1.26, 0.175, Math.sin(angle) * 1.26);
      _tmpQuat.identity();
      _tmpScale.set(1, 1, 1);
      _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
      pinInstanced.setMatrixAt(i, _tmpMat4);
    }
    pinInstanced.instanceMatrix.needsUpdate = true;
    pinInstanced.computeBoundingSphere();
    scene.add(pinInstanced);

    // Hero Group 2: Composite Optical Portrait Easel & Beveled Frame
    const portraitRigGroup = new THREE.Group();
    portraitRigGroup.position.set(0, 0.32, -0.08);

    const columnGeo = new THREE.CylinderGeometry(0.045, 0.055, 2.05, 16);
    const leftCol = new THREE.Mesh(columnGeo, bodyMat);
    leftCol.position.set(-0.92, 1.025, 0);
    leftCol.castShadow = true;
    portraitRigGroup.add(leftCol);

    const rightCol = new THREE.Mesh(columnGeo, bodyMat);
    rightCol.position.set(0.92, 1.025, 0);
    rightCol.castShadow = true;
    portraitRigGroup.add(rightCol);

    const collarGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.09, 20);
    const leftCollar = new THREE.Mesh(collarGeo, accentMat);
    leftCollar.position.set(-0.92, 0.12, 0);
    portraitRigGroup.add(leftCollar);
    const rightCollar = new THREE.Mesh(collarGeo, accentMat);
    rightCollar.position.set(0.92, 0.12, 0);
    portraitRigGroup.add(rightCollar);

    // Beveled outer frame shape via ExtrudeGeometry
    const frameShape = new THREE.Shape();
    frameShape.moveTo(-0.82, -1.02);
    frameShape.lineTo(0.82, -1.02);
    frameShape.lineTo(0.82, 1.02);
    frameShape.lineTo(-0.82, 1.02);
    frameShape.closePath();

    const holePath = new THREE.Path();
    holePath.moveTo(-0.72, -0.92);
    holePath.lineTo(0.72, -0.92);
    holePath.lineTo(0.72, 0.92);
    holePath.lineTo(-0.72, 0.92);
    holePath.closePath();
    frameShape.holes.push(holePath);

    const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
    });
    frameGeo.center();
    const frameMesh = new THREE.Mesh(frameGeo, accentMat);
    frameMesh.position.set(0, 1.24, 0);
    frameMesh.castShadow = true;
    portraitRigGroup.add(frameMesh);

    const backplateGeo = new THREE.BoxGeometry(1.5, 1.9, 0.04);
    const backplateMesh = new THREE.Mesh(backplateGeo, matteCharcoalMat);
    backplateMesh.position.set(0, 1.24, -0.04);
    backplateMesh.castShadow = true;
    portraitRigGroup.add(backplateMesh);

    const initialScreenTex = createFallbackPortraitTexture();
    const screenMat = new THREE.MeshStandardMaterial({
      map: initialScreenTex,
      roughness: 0.35,
      metalness: 0.05,
    });
    screenMatRef.current = screenMat;
    if (activePersona?.portraitSrc) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        initialScreenTex.dispose();
        screenMat.map = tex;
        screenMat.needsUpdate = true;
      };
      img.src = activePersona.portraitSrc;
    }

    const screenGeo = new THREE.PlaneGeometry(1.42, 1.82);
    const screenMesh = new THREE.Mesh(screenGeo, screenMat);
    screenMesh.position.set(0, 1.24, 0.03);
    portraitRigGroup.add(screenMesh);

    // Optical glass diffuser bar on top rail
    const visorGeo = new THREE.BoxGeometry(1.36, 0.06, 0.14);
    const visorMesh = new THREE.Mesh(visorGeo, lensMat);
    visorMesh.position.set(0, 2.3, 0.04);
    portraitRigGroup.add(visorMesh);

    scene.add(portraitRigGroup);

    // Hero Group 3: Articulated Acoustic Boom & Studio Microphone (Composite 5-part group)
    const micAssemblyGroup = new THREE.Group();
    micAssemblyGroup.position.set(0.68, 0.32, 0.52);

    const micFootGeo = new THREE.CylinderGeometry(0.14, 0.17, 0.08, 24);
    const micFoot = new THREE.Mesh(micFootGeo, matteCharcoalMat);
    micFoot.position.y = 0.04;
    micFoot.castShadow = true;
    micAssemblyGroup.add(micFoot);

    const boomCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.08, 0),
      new THREE.Vector3(0.1, 0.45, 0.06),
      new THREE.Vector3(-0.04, 0.85, 0.16),
      new THREE.Vector3(-0.24, 1.05, 0.08),
    ]);
    const boomGeo = new THREE.TubeGeometry(boomCurve, 28, 0.022, 12, false);
    const boomMesh = new THREE.Mesh(boomGeo, accentMat);
    boomMesh.castShadow = true;
    micAssemblyGroup.add(boomMesh);

    const shockRingGeo = new THREE.TorusGeometry(0.085, 0.012, 12, 32);
    const shockRing = new THREE.Mesh(shockRingGeo, bodyMat);
    shockRing.position.set(-0.26, 1.08, 0.06);
    shockRing.rotation.set(0.3, -0.4, 0.2);
    micAssemblyGroup.add(shockRing);

    const micBodyGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.15, 20);
    const micBody = new THREE.Mesh(micBodyGeo, matteCharcoalMat);
    micBody.position.set(-0.26, 1.08, 0.06);
    micBody.rotation.set(0.3, 0, 0.25);
    micBody.castShadow = true;
    micAssemblyGroup.add(micBody);

    const micGrilleGeo = new THREE.SphereGeometry(0.044, 20, 16);
    const micGrille = new THREE.Mesh(micGrilleGeo, accentMat);
    micGrille.position.set(-0.29, 1.15, 0.09);
    micAssemblyGroup.add(micGrille);

    scene.add(micAssemblyGroup);

    // Hero Group 4: Dual Rotating Gimbal Acoustic Rings
    const outerGimbalGeo = new THREE.TorusGeometry(1.52, 0.016, 12, 72);
    const outerGimbal = new THREE.Mesh(outerGimbalGeo, accentMat);
    outerGimbal.position.set(0, 1.56, -0.08);
    scene.add(outerGimbal);

    const innerGimbalGeo = new THREE.TorusGeometry(1.36, 0.014, 12, 72);
    const innerGimbal = new THREE.Mesh(innerGimbalGeo, lensMat);
    innerGimbal.position.set(0, 1.56, -0.08);
    scene.add(innerGimbal);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let currentExplode = 0;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();
      const liveEnergy = energyRef.current;

      // Exponentially damped exploded view separation
      currentExplode = THREE.MathUtils.damp(currentExplode, explodeTargetRef.current, 6, dt);
      frameMesh.position.z = currentExplode * 0.45;
      screenMesh.position.z = 0.03 + currentExplode * 0.72;
      backplateMesh.position.z = -0.04 - currentExplode * 0.35;
      visorMesh.position.y = 2.3 + currentExplode * 0.28;
      micAssemblyGroup.position.z = 0.52 + currentExplode * 0.35;

      // Audio-reactive gimbal & portrait resonance
      const spinSpeed = speakingRef.current ? 0.65 + liveEnergy * 2.2 : 0.18;
      outerGimbal.rotation.y += dt * spinSpeed;
      outerGimbal.rotation.x = Math.sin(elapsed * 0.7) * 0.14;
      innerGimbal.rotation.x += dt * (spinSpeed * 0.85);
      innerGimbal.rotation.z = Math.cos(elapsed * 0.5) * 0.18;

      const gimbalScale = 1 + liveEnergy * 0.055;
      outerGimbal.scale.set(gimbalScale, gimbalScale, gimbalScale);

      // Smooth damped camera preset transitions
      if (cameraTransitionRef.current.active) {
        const alpha = 1 - Math.exp(-5.5 * dt);
        camera.position.lerp(cameraTransitionRef.current.pos, alpha);
        controls.target.lerp(cameraTransitionRef.current.target, alpha);
        if (camera.position.distanceTo(cameraTransitionRef.current.pos) < 0.02) {
          cameraTransitionRef.current.active = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight - 64;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      floorTex.dispose();
      contactTex.dispose();
      if (screenMat.map) screenMat.map.dispose();
      envRT.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
      renderer.dispose();
    };
  }, []);

  const applyCameraPreset = (preset: CameraPreset) => {
    setCameraPreset(preset);
    const cfg = CAMERA_PRESETS[preset];
    cameraTransitionRef.current.pos.set(...cfg.pos);
    cameraTransitionRef.current.target.set(...cfg.target);
    cameraTransitionRef.current.active = true;
  };

  return (
    <div className="relative w-full h-[calc(100vh-4rem)] min-h-[560px] bg-slate-950 overflow-hidden select-none">
      <div ref={mountRef} className="w-full h-full" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 text-white p-6">
          <div className="text-center space-y-2">
            <p className="font-display text-lg font-semibold">WebGL Context Restoring</p>
            <p className="text-sm text-slate-300">Waiting for GPU surface recovery.</p>
          </div>
        </div>
      )}

      {/* Minimal Top-Left Scene Title */}
      <div
        className="pointer-events-none absolute top-4 left-5 px-3.5 py-2 rounded-lg text-white"
        style={{ backgroundColor: 'rgba(15, 23, 42, 0.84)', border: '1px solid rgba(148, 163, 184, 0.22)' }}
      >
        <div className="text-xs text-sky-400 font-medium">
          3D Acoustic Stage · {activePersona ? activePersona.displayName : 'Studio Rig'}
        </div>
        <div className="text-xs text-slate-300 mt-0.5">
          Drag to orbit · Scroll to zoom · {isSpeaking ? 'Audio-reactive gimbal active' : 'Idle calibration'}
        </div>
      </div>

      {/* Collapsible Bottom Control Dock (solid/rgba surface, no backdrop-filter over WebGL) */}
      <div
        className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-20 transition-transform duration-200 w-[min(920px,94vw)] ${
          dockOpen ? 'translate-y-0' : 'translate-y-[calc(100%-34px)]'
        }`}
      >
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setDockOpen((v) => !v)}
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.94)', border: '1px solid rgba(148, 163, 184, 0.25)' }}
            className="px-3.5 py-1.5 rounded-t-lg text-xs font-medium text-slate-200 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            {dockOpen ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                Hide Controls
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                Show Controls
              </>
            )}
          </button>
        </div>

        <div
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.94)', border: '1px solid rgba(148, 163, 184, 0.25)' }}
          className="rounded-xl p-3.5 text-slate-100 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-center gap-1.5">
            {(['portrait', 'orbit', 'rig'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyCameraPreset(preset)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer ${
                  cameraPreset === preset
                    ? 'bg-sky-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {preset === 'rig' ? 'Mic Rig' : preset}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">Finish:</span>
            {(['brass', 'slate', 'cobalt'] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFinish(key)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                  finish === key ? 'bg-white text-slate-900' : 'bg-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {FINISH_PALETTES[key].label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <label htmlFor="explode-slider" className="text-xs text-slate-300 whitespace-nowrap">
              Explode: <span className="font-mono tabular-nums">{explodeFactor}%</span>
            </label>
            <input
              id="explode-slider"
              type="range"
              min={0}
              max={100}
              step={5}
              value={explodeFactor}
              onChange={(e) => setExplodeFactor(Number(e.target.value))}
              className="w-24 accent-sky-500 cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-2">
            {onTriggerGreetingVoice && activePersona && (
              <button
                type="button"
                onClick={onTriggerGreetingVoice}
                className="px-3 py-1.5 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                Speak Intro
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setExplodeFactor(0);
                applyCameraPreset('portrait');
              }}
              aria-label="Reset 3D camera"
              className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

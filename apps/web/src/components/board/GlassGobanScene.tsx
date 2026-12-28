import { Component, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, Stars } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { BoardSize } from '@dao-of-go/shared';
import type { BoardCellValue as CellValue, BoardCoord as Coord, BoardStoneSign as StoneColor, VisualMoodId as MoodId } from '../../go/boardState';
import { coordKey } from '../../go/boardState';
import type { BackdropId } from '../entryTypes';
import type { QualityTier } from '../matchTypes';
import {
  MIN_ZOOM,
  MAX_ZOOM,
  ZOOM_PRESETS,
  clampZoom,
  panLimit,
  isBoardCoord,
  isBoardSize,
  getMaxTapDisplacementPx,
  resolveTapCoordinate,
  TAP_POLICY,
  RECOMMENDATION_TIER_COLORS,
  type CameraPreset,
  type BoardOverlays,
  type GestureDiagnosticReason,
} from './boardTypes';

import { crystalFrame, fieldTexture, tableGrain, plinthMask, contactShadow, reflection, skyTexture, type Surroundings,
  FIELD as BOARD_INNER, SPAN as BOARD_SPAN, TOP } from './crystalSurfaces';

export interface CameraPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

interface GlassGobanSceneProps extends BoardOverlays {
  canvasRetryKey: number;
  boardRevision: number;
  tapResetKey?: string;
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  ghostCoord: Coord | null;
  playerTurnColor: StoneColor;
  cameraPreset: CameraPreset;
  cameraRevision: number;
  restore3DPose: boolean;
  saved3DPose: RefObject<CameraPose | null>;
  zoomRevision: number;
  onTopdownZoomChange: (zoom: number | null) => void;
  topdownZoom: number;
  backdrop: BackdropId;
  mood: MoodId;
  quality: QualityTier;
  xianxiaTheme: boolean;
  reducedMotion: boolean;
  paused?: boolean;
  onSelectCoord: (coord: Coord) => void;
  onHoverCoord: (coord: Coord | null) => void;
  onGestureEvent?: (reason: GestureDiagnosticReason) => void;
  onFps: (metrics: Metrics) => void;
  onWebglError: () => void;
}

const BOARD_TOP_Y = TOP - .035;

const BACKDROP_CONFIG: Record<BackdropId, Surroundings> = {
  'starry-void': {
    bg: '#020716', aura: '#203f67', accent: '#8adfff',
    tableTint: '#132132', starTint: '#c9eaff', starCount: 1200,
  },
  'dark-void': {
    bg: '#020306', aura: '#101721', accent: '#7e94ad',
    tableTint: '#0e1218', starTint: '#b8c9d5', starCount: 0,
  },
  'nine-serenities': {
    bg: '#100923', aura: '#382052', wisp: '#286253', accent: '#cf9aff',
    tableTint: '#261a2e', starTint: '#f3c9ff', starCount: 650,
  },
  'jade-pavilion': {
    bg: '#03201c', aura: '#20524e', lantern: '#b88352', accent: '#ffd09a',
    tableTint: '#132e25', starTint: '#ffe1a5', starCount: 280,
  },
  'obsidian-zen': {
    bg: '#121519', aura: '#363e47', accent: '#c3cad2',
    tableTint: '#26282b', starTint: '#ecdbc5', starCount: 0,
  },
};

function Atmosphere({ theme, drift }: { theme: Surroundings; drift: boolean }) {
  const scene = useThree(state => state.scene);
  const sky = useMemo(() => skyTexture(theme), [theme]);
  useLayoutEffect(() => {
    const previousBackground = scene.background;
    const previousRotation = scene.backgroundRotation.clone();
    scene.background = sky;
    scene.backgroundRotation.set(0, 0, 0);
    return () => {
      if (scene.background === sky) {
        scene.background = previousBackground;
        scene.backgroundRotation.copy(previousRotation);
      }
      sky.dispose();
    };
  }, [scene, sky]);
  useFrame((_, delta) => {
    if (drift) scene.backgroundRotation.y += Math.min(delta, .1) * .008;
  });
  return null;
}

// Keep the cube capture stable while frame metrics and game state update.
const StudioEnvironment = memo(function StudioEnvironment({ accent }: { accent: string }) {
  return (
    <Environment resolution={256}>
      <color attach="background" args={['#536878']} />
      <Lightformer form="circle" position={[3, 8, -6]} rotation={[Math.PI / 2, 0, -.58]} scale={[6, 2, 1]}>
        <shaderMaterial
          side={THREE.DoubleSide}
          vertexShader={`varying vec2 panelUv;
            void main() {
              panelUv = uv;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`}
          fragmentShader={`varying vec2 panelUv;
            void main() {
              float glow = 1.0 - smoothstep(0.12, 0.46, distance(panelUv, vec2(0.5)));
              gl_FragColor = vec4(mix(vec3(.086,.138,.188), vec3(1.4,1.6,1.8), glow), 1.0);
            }`}
        />
      </Lightformer>
      <Lightformer position={[-7, 4, 2]} scale={[7, 2, 1]} intensity={3.5} color="#e4f8ff" />
      <Lightformer position={[8, 1, -2]} scale={[9, .75, 1]} intensity={5} color={accent} />
      <Lightformer position={[1, -2, 8]} scale={[10, .55, 1]} intensity={4} color="#b7f8ff" />
    </Environment>
  );
});

const MOOD_SPEED: Record<MoodId, number> = { calm: 1, amused: 2, startled: 3, deadpan: .65 };
const MOOD_COLORS: Record<MoodId, string> = {
  calm: '#2dd4bf',
  amused: '#f59e0b',
  startled: '#fb7185',
  deadpan: '#a78bfa',
};

function coordToWorld(coord: Coord, size: BoardSize): [number, number] {
  const step = BOARD_SPAN / (size - 1);
  const half = BOARD_SPAN / 2;
  return [-half + coord.col * step, -half + coord.row * step];
}

function createGoishiGeometry(radialSegments = 36, profileSteps = 16): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const r = 0.43;
  const h = 0.30;
  for (let i = 0; i <= profileSteps; i++) {
    const t = i / profileSteps;
    const angle = t * Math.PI;
    const x = i === profileSteps ? 0 : Math.sin(angle) * r;
    const y = Math.max(0, ((1 - Math.cos(angle)) / 2 - .04) * h / .96);
    pts.push(new THREE.Vector2(x, y));
  }
  return new THREE.LatheGeometry(pts, radialSegments);
}

export type Metrics = { fps: number; p95: number };

function FpsMonitor({ onFps, onPerfWindow, resetKey }: {
  onFps: (metrics: Metrics) => void;
  onPerfWindow?: (p95: number) => void;
  resetKey: string;
}) {
  const samples = useRef<number[]>([]);
  const elapsed = useRef(0);
  const warmupUntil = useRef(performance.now() + 2500);
  useEffect(() => {
    samples.current = [];
    elapsed.current = 0;
    warmupUntil.current = performance.now() + 2500;
  }, [resetKey]);
  useEffect(() => {
    const onVisibility = () => {
      samples.current = [];
      elapsed.current = 0;
      if (!document.hidden) {
        warmupUntil.current = performance.now() + 2500;
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  useFrame((_, delta) => {
    if (document.hidden) {
      samples.current = [];
      elapsed.current = 0;
      return;
    }
    const ms = delta * 1000;
    if (!Number.isFinite(ms) || ms <= 0 || ms > 2000) {
      samples.current = [];
      elapsed.current = 0;
      return;
    }
    if (performance.now() < warmupUntil.current) {
      samples.current = [];
      elapsed.current = 0;
      return;
    }
    samples.current.push(ms);
    if (samples.current.length > 144) samples.current.shift();
    elapsed.current += ms;
    if (elapsed.current < 1000 || samples.current.length < 8) return;
    const windowSamples = samples.current.splice(0);
    elapsed.current = 0;
    const sorted = windowSamples.sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * .95) - 1]!;
    onFps({ fps: Math.round(1000 * sorted.length / sorted.reduce((a, b) => a + b)), p95 });
    onPerfWindow?.(p95);
  });
  return null;
}

function ContextLossListener({ onError }: { onError: () => void }) {
  const renderer = useThree(state => state.gl);
  useLayoutEffect(() => {
    const canvas = renderer.domElement;
    let contextLost = renderer.getContext().isContextLost();
    function lost(event: Event) {
      event.preventDefault();
      if (contextLost) return;
      contextLost = true;
      onError();
    }
    function restored() {
      // Recovery in the UI requires an explicit retry with a fresh canvas.
      contextLost = false;
    }
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    if (contextLost) onError();
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
    };
  }, [renderer, onError]);
  return null;
}

class CanvasErrorBoundary extends Component<{ children: ReactNode; onError: () => void }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const BOARD_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BOARD_TOP_Y);

function BoardPointerInput({
  size, boardRevision, tapResetKey, cameraPreset, cameraRevision, zoomRevision, onSelectCoord, onHoverCoord, onGestureEvent,
}: Pick<GlassGobanSceneProps, 'size' | 'boardRevision' | 'tapResetKey' | 'cameraPreset' | 'cameraRevision' | 'zoomRevision'
  | 'onSelectCoord' | 'onHoverCoord' | 'onGestureEvent'>) {
  const canvas = useThree(state => state.gl.domElement);
  const get = useThree(state => state.get);
  const activePointerId = useRef<number | null>(null);
  const handlers = useRef({ size, onSelectCoord, onHoverCoord, onGestureEvent });

  useLayoutEffect(() => {
    handlers.current = { size, onSelectCoord, onHoverCoord, onGestureEvent };
  }, [size, onSelectCoord, onHoverCoord, onGestureEvent]);

  const effectiveResetKey = tapResetKey ?? `${boardRevision}`;
  useLayoutEffect(() => {
    if (activePointerId.current !== null) {
      handlers.current.onGestureEvent?.('reset');
    }
    activePointerId.current = null;
    onHoverCoord(null);
  }, [effectiveResetKey, cameraPreset, cameraRevision, zoomRevision, onHoverCoord]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const capture = { capture: true, passive: true, signal: controller.signal };
    const local = { signal: controller.signal };
    const pointer = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointers = new Set<number>();
    const startCameraPos = new THREE.Vector3();
    const startCameraQuat = new THREE.Quaternion();
    let startX = 0;
    let startY = 0;
    let downCoord: Coord | null = null;
    let downPointerType = 'touch';

    function pick(event: PointerEvent): Coord | null {
      const { size } = handlers.current;
      if (!isBoardSize(size)) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointer.set(
        (event.clientX - rect.left) / rect.width * 2 - 1,
        1 - (event.clientY - rect.top) / rect.height * 2,
      );
      if (Math.abs(pointer.x) > 1 || Math.abs(pointer.y) > 1) return null;
      const { camera } = get();
      camera.updateMatrixWorld();
      raycaster.setFromCamera(pointer, camera);
      if (!raycaster.ray.intersectPlane(BOARD_PLANE, hit)) return null;
      const half = BOARD_SPAN / 2;
      const step = BOARD_SPAN / (size - 1);
      const limit = Math.min(BOARD_INNER / 2, half + step * .425);
      if (Math.abs(hit.x) > limit || Math.abs(hit.z) > limit) return null;
      const coord = { col: Math.round((hit.x + half) / step), row: Math.round((hit.z + half) / step) };
      return isBoardCoord(coord, size) ? coord : null;
    }

    function abortTap(reason?: GestureDiagnosticReason) {
      if (reason && activePointerId.current !== null) {
        handlers.current.onGestureEvent?.(reason);
      }
      activePointerId.current = null;
      downCoord = null;
      handlers.current.onHoverCoord(null);
    }

    // Observe the gesture without changing capture or intercepting OrbitControls events.
    function handlePointerDown(event: PointerEvent) {
      if (event.target !== canvas && activePointerId.current === null) return;
      pointers.add(event.pointerId);
      if (pointers.size > 1) {
        abortTap('cancelled');
        return;
      }
      const initialCoord = pick(event);
      if (event.target !== canvas || !event.isPrimary || event.button !== 0 || !initialCoord) return;
      activePointerId.current = event.pointerId;
      downCoord = initialCoord;
      downPointerType = event.pointerType || 'touch';
      startX = event.clientX;
      startY = event.clientY;
      startCameraPos.copy(get().camera.position);
      startCameraQuat.copy(get().camera.quaternion);
    }

    function displacementPx(event: PointerEvent) {
      return Math.hypot(event.clientX - startX, event.clientY - startY);
    }

    function movedPastThreshold(event: PointerEvent) {
      return displacementPx(event) > getMaxTapDisplacementPx(downPointerType);
    }

    function handlePointerMove(event: PointerEvent) {
      if (pointers.size) {
        if (activePointerId.current !== event.pointerId) return;
        if (movedPastThreshold(event) || event.getCoalescedEvents?.().some(movedPastThreshold)) {
          abortTap('moved');
          return;
        }
      } else if (event.target !== canvas || event.pointerType === 'touch') {
        return;
      }
      handlers.current.onHoverCoord(pick(event));
    }

    function handlePointerUp(event: PointerEvent) {
      const wasActive = activePointerId.current === event.pointerId;
      pointers.delete(event.pointerId);
      if (!wasActive) return;

      const dist = displacementPx(event);
      if (dist > getMaxTapDisplacementPx(downPointerType)) {
        abortTap('moved');
        return;
      }
      if (canvas.ownerDocument.elementFromPoint(event.clientX, event.clientY) !== canvas) {
        abortTap('obscured');
        return;
      }
      const upCoord = pick(event);
      const activeCam = get().camera;
      const cameraDrifted =
        activeCam.position.distanceTo(startCameraPos) > TAP_POLICY.maxCameraDrift ||
        activeCam.quaternion.angleTo(startCameraQuat) > 0.005;
      const resolved = resolveTapCoordinate({
        downCoord,
        upCoord,
        displacementPx: dist,
        pointerType: downPointerType,
        cameraDrifted,
      });
      abortTap();
      if (!resolved.ok) {
        handlers.current.onGestureEvent?.(resolved.reason);
        return;
      }
      handlers.current.onGestureEvent?.('accepted');
      handlers.current.onSelectCoord(resolved.coord);
    }

    function handlePointerCancel(event: PointerEvent) {
      pointers.delete(event.pointerId);
      if (activePointerId.current === event.pointerId) abortTap('cancelled');
    }

    function handleLostPointerCapture(event: PointerEvent) {
      pointers.delete(event.pointerId);
      if (activePointerId.current === event.pointerId) abortTap('cancelled');
    }

    function handleBlur() {
      abortTap();
      pointers.clear();
    }

    function handleVisibilityChange() {
      if (document.hidden) handleBlur();
    }

    window.addEventListener('pointerdown', handlePointerDown, capture);
    window.addEventListener('pointermove', handlePointerMove, capture);
    window.addEventListener('pointerup', handlePointerUp, capture);
    window.addEventListener('pointercancel', handlePointerCancel, capture);
    window.addEventListener('blur', handleBlur, local);
    window.addEventListener('pagehide', handleBlur, local);
    document.addEventListener('visibilitychange', handleVisibilityChange, local);
    window.addEventListener('lostpointercapture', handleLostPointerCapture, capture);
    canvas.addEventListener('pointerleave', () => handlers.current.onHoverCoord(null), local);
    canvas.addEventListener('wheel', () => abortTap('cancelled'), { ...capture, passive: true });
    return () => {
      controller.abort();
      handleBlur();
    };
  }, [canvas, get]);
  return null;
}

const mobileCrystal: THREE.MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    float NoV = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
    float fresnel = pow(1.0 - NoV, 3.0);
    vec3 worldN = inverseTransformDirection(normal, viewMatrix);
    float bevel = 1.0 - smoothstep(0.04, 0.22, abs(abs(worldN.y) - 0.7071));
    outgoingLight += vec3(0.035, 0.16, 0.21) * fresnel + vec3(0.018, 0.075, 0.10) * bevel;
    diffuseColor.a = clamp(opacity + 0.38 * fresnel + 0.12 * bevel, 0.0, 0.72);
    #include <opaque_fragment>
  `);
};

const blackCrystalStone: THREE.MeshPhysicalMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    float viewDot = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
    float edgeFresnel = pow(1.0 - viewDot, 3.0);
    outgoingLight += edgeFresnel * vec3(0.18, 0.48, 0.58);
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 refr = refract(-normalize(vViewPosition), normal, 1.0 / 1.52);
      vec3 refrWorld = inverseTransformDirection(refr, viewMatrix);
      outgoingLight += 0.16 * textureCubeUV(envMap, envMapRotation * refrWorld, 0.08).rgb * vec3(0.38, 0.74, 0.84);
    #endif
    #include <opaque_fragment>
  `);
};

const whiteCrystalStone: THREE.MeshPhysicalMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    float viewDot = clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);
    float edgeFresnel = pow(1.0 - viewDot, 3.2);
    outgoingLight += edgeFresnel * vec3(0.38, 0.44, 0.52);
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 refr = refract(-normalize(vViewPosition), normal, 1.0 / 1.53);
      vec3 refrWorld = inverseTransformDirection(refr, viewMatrix);
      outgoingLight += 0.20 * textureCubeUV(envMap, envMapRotation * refrWorld, 0.04).rgb * vec3(0.88, 0.94, 1.0);
    #endif
    #include <opaque_fragment>
  `);
};

const TOPDOWN_MOUSE = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
const ORBIT_MOUSE = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
const TOPDOWN_TOUCH = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
const ORBIT_TOUCH = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

const BEZEL_HALF = 5.125;
const BEZEL_CORNERS = [
  [-BEZEL_HALF, -TOP, -BEZEL_HALF], [BEZEL_HALF, -TOP, -BEZEL_HALF],
  [BEZEL_HALF, -TOP, BEZEL_HALF], [-BEZEL_HALF, -TOP, BEZEL_HALF],
  [-BEZEL_HALF, TOP, -BEZEL_HALF], [BEZEL_HALF, TOP, -BEZEL_HALF],
  [BEZEL_HALF, TOP, BEZEL_HALF], [-BEZEL_HALF, TOP, BEZEL_HALF],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));

const CAMERA_FOV_DEG = 44;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

function computeFitted3DPose(
  preset: Exclude<CameraPreset, 'topdown'>,
  aspect: number,
): { position: THREE.Vector3; target: THREE.Vector3; distance: number } {
  const target = new THREE.Vector3();
  const dir = new THREE.Vector3();
  if (preset === 'side34') {
    dir.set(-6.8, 4.9, 7.2);
    target.set(0, -0.1, -0.25);
  } else if (preset === 'horizon') {
    dir.set(-6, 3.25, 9.1);
    target.set(0, 0.05, -0.25);
  } else if (preset === 'compare65') {
    const elevation = THREE.MathUtils.degToRad(65);
    dir.set(
      Math.sin(-0.085) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(-0.085) * Math.cos(elevation),
    );
    target.set(0, TOP, 0.25);
  } else if (preset === 'front') {
    const elevation = THREE.MathUtils.degToRad(60);
    dir.set(0, Math.sin(elevation), Math.cos(elevation));
    target.set(0, 0, -0.55);
  } else {
    dir.set(-4.8, 5.4, 8.9);
    target.set(0, -0.1, -0.25);
  }
  dir.normalize();
  const forward = dir.clone().negate();
  const right = new THREE.Vector3().crossVectors(forward, WORLD_UP).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV_DEG) / 2);
  const tanH = tanV * Math.max(0.35, aspect);
  const padV = preset === 'horizon' ? 0.90 : preset === 'front' ? 0.82 : 0.88;
  const padH = preset === 'front' ? 0.94 : 0.90;
  const rel = new THREE.Vector3();
  let distance = 10.5;
  for (const corner of BEZEL_CORNERS) {
    rel.copy(corner).sub(target);
    const px = Math.abs(rel.dot(right));
    const py = Math.abs(rel.dot(up));
    const pz = rel.dot(forward);
    distance = Math.max(
      distance,
      px / (tanH * padH) - pz,
      py / (tanV * padV) - pz,
    );
  }
  if (preset === 'front') {
    // Keep the top of OpponentPresence cleanly inside frame on landscape desktop too.
    rel.set(0, 2.35, -7.2).sub(target);
    distance = Math.max(distance, Math.abs(rel.dot(up)) / (tanV * 0.90) - rel.dot(forward));
  }
  return {
    position: dir.multiplyScalar(distance).add(target),
    target,
    distance,
  };
}

function CameraRig({
  cameraPreset, cameraRevision, restore3DPose, saved3DPose, zoomRevision, topdownZoom,
  onTopdownZoomChange, ghostCoord, size, reducedMotion,
}: Pick<GlassGobanSceneProps, 'cameraPreset' | 'cameraRevision' | 'restore3DPose' | 'saved3DPose'
  | 'zoomRevision' | 'topdownZoom' | 'onTopdownZoomChange'
  | 'ghostCoord' | 'size' | 'reducedMotion'>) {
  const { camera, gl, size: viewport } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const pose = useMemo(() => ({ position: new THREE.Vector3(), target: new THREE.Vector3() }), []);
  const previous = useRef<{ preset: CameraPreset; revision: number; zoomRevision: number; fitDistance: number; height: number } | null>(null);
  const gliding = useRef(false);
  const reportedZoom = useRef<number | null>(topdownZoom);
  const overhead = useRef({ zoom: clampZoom(topdownZoom), x: 0, z: 0 });
  const focus = useRef<[number, number] | null>(null);
  const aspect = Math.max(1, viewport.width) / Math.max(1, viewport.height);
  const tanV = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV_DEG) / 2);
  const tanH = tanV * Math.max(0.35, aspect);
  const fullHeight = (BEZEL_HALF + 0.1) / Math.min(tanV * 0.92, tanH * 0.94);
  const topdown = cameraPreset === 'topdown';
  const fitted3D = useMemo(
    () => (topdown ? null : computeFitted3DPose(cameraPreset, aspect)),
    [cameraPreset, aspect, topdown],
  );
  const fitDistance = fitted3D?.distance ?? fullHeight;

  // Sample the selected intersection only when a zoom command starts.
  useLayoutEffect(() => {
    focus.current = ghostCoord && isBoardCoord(ghostCoord, size) ? coordToWorld(ghostCoord, size) : null;
  }, [ghostCoord, size]);

  useLayoutEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const prev = previous.current;
    previous.current = { preset: cameraPreset, revision: cameraRevision, zoomRevision, fitDistance, height: fullHeight };
    const resizing = prev?.preset === cameraPreset && prev.revision === cameraRevision
      && (!topdown || prev.zoomRevision === zoomRevision);
    if (resizing && prev.height === fullHeight && prev.fitDistance === fitDistance) return;
    const { position, target } = pose;
    // Relax the constraints during travel so clipping the old pose cannot interrupt the glide.
    controls.minDistance = 0;
    controls.maxDistance = Infinity;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = Math.PI;
    if (resizing) {
      const ratio = topdown ? fullHeight / prev.height : fitDistance / prev.fitDistance;
      if (!gliding.current) {
        target.copy(controls.target);
        position.copy(camera.position);
      }
      position.sub(target).multiplyScalar(ratio).add(target);
    } else if (topdown) {
      if (prev && prev.preset !== 'topdown') {
        saved3DPose.current = { position: camera.position.clone(), target: controls.target.clone() };
      }
      const saved = overhead.current;
      const command = !prev || prev.zoomRevision !== zoomRevision;
      const zoom = command ? clampZoom(topdownZoom) : saved.zoom;
      const limit = panLimit(BOARD_INNER, zoom);
      const [x, z] = (command && focus.current) || [saved.x, saved.z];
      target.set(THREE.MathUtils.clamp(x, -limit, limit), 0, THREE.MathUtils.clamp(z, -limit, limit));
      saved.zoom = zoom;
      saved.x = target.x;
      saved.z = target.z;
      position.set(0, fullHeight / zoom, 0.00001).add(target);
    } else if (prev?.preset === 'topdown' && restore3DPose && saved3DPose.current) {
      position.copy(saved3DPose.current.position);
      target.copy(saved3DPose.current.target);
    } else if (fitted3D) {
      position.copy(fitted3D.position);
      target.copy(fitted3D.target);
    }
    const immediate = !prev || (resizing && !gliding.current);
    if (immediate) {
      controls.target.copy(target);
      camera.position.copy(position);
    }
    camera.up.set(0, 1, 0);
    if (topdown && !resizing) reportedZoom.current = topdownZoom;
    gliding.current = true;
    if (immediate) releaseCamera();
  }, [camera, cameraPreset, cameraRevision, restore3DPose, saved3DPose, zoomRevision, pose, fitted3D, fitDistance, fullHeight, topdown, topdownZoom]);

  function clampTopdown(controls: OrbitControlsImpl) {
    const { target } = controls;
    const distance = THREE.MathUtils.clamp(camera.position.distanceTo(target), fullHeight / MAX_ZOOM, fullHeight / MIN_ZOOM);
    const limit = panLimit(BOARD_INNER, fullHeight / distance);
    target.set(
      THREE.MathUtils.clamp(target.x, -limit, limit),
      0,
      THREE.MathUtils.clamp(target.z, -limit, limit),
    );
    // The tiny positive Z component keeps the overhead orientation upright.
    camera.position.set(0, distance, .00001).setLength(distance).add(target);
    camera.lookAt(target);
    return distance;
  }

  function releaseCamera() {
    const controls = controlsRef.current;
    if (!controls || !gliding.current) return;
    gliding.current = false;
    controls.minDistance = topdown ? fullHeight / MAX_ZOOM : 5;
    controls.maxDistance = topdown ? fullHeight : Math.max(24, fitDistance * 2);
    controls.minPolarAngle = topdown ? 0 : 0.000001;
    controls.maxPolarAngle = topdown ? 0 : Math.PI / 2.08;
    if (topdown) clampTopdown(controls);
    controls.update();
  }

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    if (gliding.current) {
      const alpha = reducedMotion ? 1 : 1 - Math.exp(-11 * Math.min(delta, .25));
      camera.position.lerp(pose.position, alpha);
      controls.target.lerp(pose.target, alpha);
      if (camera.position.distanceToSquared(pose.position) + controls.target.distanceToSquared(pose.target) < 1e-6) {
        camera.position.copy(pose.position);
        controls.target.copy(pose.target);
        releaseCamera();
      }
      controls.update();
    } else if (topdown) {
      const zoom = fullHeight / clampTopdown(controls);
      overhead.current.zoom = zoom;
      overhead.current.x = controls.target.x;
      overhead.current.z = controls.target.z;
      const selection = ZOOM_PRESETS.find(preset => Math.abs(zoom - preset) <= .001) ?? null;
      if (reportedZoom.current !== selection) {
        reportedZoom.current = selection;
        onTopdownZoomChange(selection);
      }
    }
  });

  return (
    <OrbitControls ref={controlsRef} domElement={gl.domElement} makeDefault
      enableDamping={false} enableRotate={!topdown} enablePan enableZoom screenSpacePanning
      mouseButtons={topdown ? TOPDOWN_MOUSE : ORBIT_MOUSE}
      touches={topdown ? TOPDOWN_TOUCH : ORBIT_TOUCH}
      onStart={releaseCamera}
    />
  );
}

function OpponentPresence({
  mood,
  xianxiaTheme,
  visible, reducedMotion,
}: {
  mood: MoodId;
  xianxiaTheme: boolean;
  visible: boolean; reducedMotion: boolean;
}) {
  const ringRef = useRef<THREE.Mesh>(null);
  const coreRef = useRef<THREE.Mesh>(null);
  const coreMaterial = useRef<THREE.MeshPhysicalMaterial>(null);
  const ringMaterial = useRef<THREE.MeshStandardMaterial>(null);
  const color = useMemo(() => new THREE.Color(MOOD_COLORS[mood]), [mood]);
  const phase = useRef(0);

  useFrame((_, delta) => {
    if (!visible) return;
    if (!reducedMotion) phase.current += delta;
    const t = phase.current;
    const alpha = reducedMotion ? 1 : -Math.expm1(-6 * delta);
    const pulse = reducedMotion ? 0 : .07 * Math.sin(t * MOOD_SPEED[mood]);
    if (coreMaterial.current) {
      coreMaterial.current.emissive.lerp(color, alpha);
      coreMaterial.current.emissiveIntensity = THREE.MathUtils.lerp(coreMaterial.current.emissiveIntensity, (xianxiaTheme ? .95 : .45) + pulse, alpha);
    }
    if (ringMaterial.current) {
      ringMaterial.current.color.lerp(color, alpha);
      ringMaterial.current.emissive.lerp(color, alpha);
      ringMaterial.current.emissiveIntensity = THREE.MathUtils.lerp(ringMaterial.current.emissiveIntensity, 1.35 + pulse, alpha);
    }
    if (reducedMotion) return;
    if (ringRef.current) {
      ringRef.current.rotation.z = t * 0.4;
      ringRef.current.position.y = 1.65 + Math.sin(t * 1.4) * 0.08;
    }
    if (coreRef.current) {
      coreRef.current.rotation.y = t * 0.6;
      coreRef.current.position.y = 1.65 + Math.sin(t * 1.4) * 0.08;
    }
  });

  if (!visible) return null;

  return (
    <group position={[0, -0.05, -7.2]}>
      <mesh position={[0, 0.14, 0]}>
        <cylinderGeometry args={[1.2, 1.48, 0.28, 32]} />
        <meshPhysicalMaterial
          color="#06111a"
          roughness={0.1}
          metalness={0.35}
          clearcoat={1}
          clearcoatRoughness={0.08}
        />
      </mesh>
      <mesh ref={coreRef} position={[0, 1.65, 0]}>
        <octahedronGeometry args={[0.58, 0]} />
        <meshPhysicalMaterial
          color="#091522"
          ref={coreMaterial}
          emissiveIntensity={xianxiaTheme ? 0.95 : 0.45}
          roughness={0.06}
          metalness={0.22}
          clearcoat={1}
        />
      </mesh>
      {xianxiaTheme && (
        <mesh ref={ringRef} position={[0, 1.65, 0]} rotation={[Math.PI / 2.4, 0, 0]}>
          <torusGeometry args={[1.02, 0.03, 12, 48]} />
          <meshStandardMaterial ref={ringMaterial} emissiveIntensity={1.35} />
        </mesh>
      )}
    </group>
  );
}

function GobanBoardAndStones({
  deadStoneKeys, highlightCoords, libertyCoords, atariCoords,
  size,
  board,
  lastMove,
  ghostCoord,
  playerTurnColor,
  backdrop,
  useTransmissionBezel,
  xianxiaTheme,
  quality,
}: {
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  ghostCoord: Coord | null;
  playerTurnColor: StoneColor;
  backdrop: BackdropId;
  useTransmissionBezel: boolean;
  xianxiaTheme: boolean;
  quality: QualityTier;
} & BoardOverlays) {
  const cellStep = BOARD_SPAN / (size - 1);
  const stoneScale = cellStep;
  const theme = BACKDROP_CONFIG[backdrop];

  const isLightGeo = size > 13 || quality === 'mobile';
  const ringSegs = isLightGeo ? 36 : 48;
  const dotSegs = isLightGeo ? 24 : 32;
  const reticleSegs = isLightGeo ? 48 : 64;
  const goishiGeo = useMemo(
    () => createGoishiGeometry(isLightGeo ? 36 : 48, isLightGeo ? 16 : 20),
    [isLightGeo],
  );
  useEffect(() => () => goishiGeo.dispose(), [goishiGeo]);

  const renderer = useThree(state => state.gl);
  const rim = useMemo(crystalFrame, []);
  const grain = useMemo(tableGrain, []);
  const mask = useMemo(plinthMask, []);
  const shadow = useMemo(contactShadow, []);
  const field = useMemo(() => {
    const anisotropy = renderer.getContext().isContextLost() ? 1 : renderer.capabilities.getMaxAnisotropy();
    return fieldTexture(size, xianxiaTheme, Number.isFinite(anisotropy) ? Math.max(1, anisotropy) : 1);
  }, [size, xianxiaTheme, renderer]);
  const whiteReflTex = useMemo(() => reflection(true), []);
  const blackReflTex = useMemo(() => reflection(false), []);
  useEffect(() => () => field.dispose(), [field]);
  useEffect(() => () => {
    rim.dispose(); grain.dispose(); mask.dispose(); shadow.dispose(); whiteReflTex.dispose(); blackReflTex.dispose();
  }, [rim, grain, mask, shadow, whiteReflTex, blackReflTex]);

  const { blackCoords, whiteCoords } = useMemo(() => {
    const black: Coord[] = [];
    const white: Coord[] = [];
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const val = board[row * size + col];
        if (val === 1) black.push({ col, row });
        else if (val === -1) white.push({ col, row });
      }
    }
    return { blackCoords: black, whiteCoords: white };
  }, [board, size]);

  const blackMeshRef = useRef<THREE.InstancedMesh>(null);
  const whiteMeshRef = useRef<THREE.InstancedMesh>(null);
  const blackReflRef = useRef<THREE.InstancedMesh>(null);
  const whiteReflRef = useRef<THREE.InstancedMesh>(null);
  const libertyBgRef = useRef<THREE.InstancedMesh>(null);
  const libertyDotRef = useRef<THREE.InstancedMesh>(null);
  const atariBgRef = useRef<THREE.InstancedMesh>(null);
  const atariRingRef = useRef<THREE.InstancedMesh>(null);
  const deadBarRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    if (blackMeshRef.current && blackReflRef.current) {
      blackMeshRef.current.count = blackCoords.length;
      blackReflRef.current.count = blackCoords.length;
      blackCoords.forEach((c, idx) => {
        const [wx, wz] = coordToWorld(c, size);
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(wx, BOARD_TOP_Y, wz);
        dummy.scale.set(stoneScale, stoneScale, stoneScale);
        dummy.updateMatrix();
        blackMeshRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(wx, BOARD_TOP_Y + 0.002, wz);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(stoneScale, stoneScale, 1);
        dummy.updateMatrix();
        blackReflRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      blackMeshRef.current.instanceMatrix.needsUpdate = true;
      blackReflRef.current.instanceMatrix.needsUpdate = true;
    }
    if (whiteMeshRef.current && whiteReflRef.current) {
      whiteMeshRef.current.count = whiteCoords.length;
      whiteReflRef.current.count = whiteCoords.length;
      whiteCoords.forEach((c, idx) => {
        const [wx, wz] = coordToWorld(c, size);
        dummy.rotation.set(0, 0, 0);
        dummy.position.set(wx, BOARD_TOP_Y, wz);
        dummy.scale.set(stoneScale, stoneScale, stoneScale);
        dummy.updateMatrix();
        whiteMeshRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(wx, BOARD_TOP_Y + 0.002, wz);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(stoneScale, stoneScale, 1);
        dummy.updateMatrix();
        whiteReflRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      whiteMeshRef.current.instanceMatrix.needsUpdate = true;
      whiteReflRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [blackCoords, whiteCoords, size, stoneScale, goishiGeo]);

  const validLiberties = useMemo(
    () => (libertyCoords ?? []).filter(pt => isBoardCoord(pt, size) && board[pt.row * size + pt.col] === 0),
    [libertyCoords, board, size],
  );
  const validAtaris = useMemo(
    () => (atariCoords ?? []).filter(pt => isBoardCoord(pt, size) && Math.abs(board[pt.row * size + pt.col] ?? 0) === 1),
    [atariCoords, board, size],
  );
  const validDeadCoords = useMemo(() => {
    if (!deadStoneKeys || deadStoneKeys.size === 0) return [];
    const list: Coord[] = [];
    for (let i = 0; i < board.length; i++) {
      if (!board[i]) continue;
      const point = { col: i % size, row: Math.floor(i / size) };
      if (deadStoneKeys.has(coordKey(point))) list.push(point);
    }
    return list;
  }, [deadStoneKeys, board, size]);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    if (libertyBgRef.current && libertyDotRef.current) {
      libertyBgRef.current.count = validLiberties.length;
      libertyDotRef.current.count = validLiberties.length;
      validLiberties.forEach((pt, idx) => {
        const [x, z] = coordToWorld(pt, size);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.position.set(x, BOARD_TOP_Y + 0.008, z);
        dummy.scale.set(cellStep * 0.165, cellStep * 0.165, 1);
        dummy.updateMatrix();
        libertyBgRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(x, BOARD_TOP_Y + 0.0095, z);
        dummy.scale.set(cellStep * 0.12, cellStep * 0.12, 1);
        dummy.updateMatrix();
        libertyDotRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      libertyBgRef.current.instanceMatrix.needsUpdate = true;
      libertyDotRef.current.instanceMatrix.needsUpdate = true;
    }
    if (atariBgRef.current && atariRingRef.current) {
      atariBgRef.current.count = validAtaris.length;
      atariRingRef.current.count = validAtaris.length;
      validAtaris.forEach((pt, idx) => {
        const [x, z] = coordToWorld(pt, size);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.position.set(x, BOARD_TOP_Y + cellStep * 0.258, z);
        dummy.scale.set(cellStep * 0.465, cellStep * 0.465, 1);
        dummy.updateMatrix();
        atariBgRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(x, BOARD_TOP_Y + cellStep * 0.262, z);
        dummy.scale.set(cellStep * 0.44, cellStep * 0.44, 1);
        dummy.updateMatrix();
        atariRingRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      atariBgRef.current.instanceMatrix.needsUpdate = true;
      atariRingRef.current.instanceMatrix.needsUpdate = true;
    }
    if (deadBarRef.current) {
      deadBarRef.current.count = validDeadCoords.length * 2;
      validDeadCoords.forEach((pt, idx) => {
        const [x, z] = coordToWorld(pt, size);
        for (const [offset, sign] of [[0, -1], [1, 1]] as const) {
          dummy.position.set(x, BOARD_TOP_Y + cellStep * 0.32, z);
          dummy.rotation.set(0, sign * Math.PI / 4, 0);
          dummy.scale.set(cellStep, cellStep, cellStep);
          dummy.updateMatrix();
          deadBarRef.current!.setMatrixAt(idx * 2 + offset, dummy.matrix);
        }
      });
      deadBarRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [validLiberties, validAtaris, validDeadCoords, size, cellStep]);

  const lastMovePos = lastMove && isBoardCoord(lastMove, size) ? coordToWorld(lastMove, size) : null;
  const lastMoveStone = lastMove && isBoardCoord(lastMove, size) ? board[lastMove.row * size + lastMove.col] : 0;
  const lastMoveColor = lastMoveStone === 1 ? '#f8fafc' : lastMoveStone === -1 ? '#0f172a' : theme.accent;
  const ghostValid = ghostCoord !== null && isBoardCoord(ghostCoord, size);
  const ghostPos = ghostValid ? coordToWorld(ghostCoord, size) : null;
  const ghostOccupied = ghostValid && board[ghostCoord.row * size + ghostCoord.col] !== 0;

  useFrame(({ camera }) => {
    // Project the virtual image below the lacquer toward the viewer with clamped slip at grazing angles.
    const hLen = Math.hypot(camera.position.x, camera.position.z);
    const shiftMag = hLen > 1e-4
      ? Math.min(0.18, 0.14 / Math.max(0.45, camera.position.y - BOARD_TOP_Y)) * stoneScale / hLen
      : 0;
    for (const mesh of [blackReflRef.current, whiteReflRef.current]) {
      if (mesh) mesh.position.set(camera.position.x * shiftMag, 0, camera.position.z * shiftMag);
    }
  });

  return (
    <group>
      <mesh renderOrder={-2} position={[0, -TOP - .003, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[17,17]} />
        <meshStandardMaterial color={theme.tableTint} alphaMap={mask} transparent depthWrite={false} map={grain} bumpMap={grain} bumpScale={.012} roughness={.68} />
      </mesh>
      <mesh renderOrder={-1} position={[0,-TOP - .001,0]} rotation={[-Math.PI/2,0,0]}>
        <planeGeometry args={[11.9,11.9]} />
        <meshBasicMaterial map={shadow} transparent opacity={.72} depthWrite={false} />
      </mesh>
      <mesh geometry={rim} renderOrder={0}>
        {useTransmissionBezel ? (
          <meshPhysicalMaterial
            color="#e0faff"
            transmission={.96}
            opacity={1}
            transparent={false}
            ior={1.5}
            thickness={.50}
            attenuationColor="#6ad9e8"
            attenuationDistance={1.25}
            envMapIntensity={2.15}
            clearcoat={1}
            clearcoatRoughness={.045}
            roughness={.055}
            metalness={0}
            emissiveIntensity={0}
            side={THREE.FrontSide}
          />
        ) : (
          <meshStandardMaterial
            onBeforeCompile={mobileCrystal}
            customProgramCacheKey={() => 'mobile-crystal-bezel-v2'}
            color="#82c9df"
            metalness={0}
            roughness={.085}
            envMapIntensity={1.35}
            transparent
            opacity={.18}
            depthTest
            depthWrite={false}
            side={THREE.FrontSide}
            blending={THREE.NormalBlending}
          />
        )}
      </mesh>
      <mesh position={[0,(BOARD_TOP_Y - TOP)/2,0]}>
        <boxGeometry args={[BOARD_INNER,TOP + BOARD_TOP_Y,BOARD_INNER]} />
        {Array.from({length:6}, (_, face) => (
          <meshPhysicalMaterial key={face} attach={`material-${face}`}
            map={face === 2 ? field : null} color={face === 2 ? 'white' : '#080b10'}
            roughness={.26} clearcoat={1} clearcoatRoughness={.16} envMapIntensity={.36} />
        ))}
      </mesh>

      {/* Soft Under-Stone Mirror Reflections on Piano-Black Glass */}
      <instancedMesh ref={blackReflRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={blackReflTex} opacity={.20} transparent depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={whiteReflRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={whiteReflTex} opacity={.24} transparent depthWrite={false} />
      </instancedMesh>

      {/* Instanced Smoked Teal-Obsidian Black Crystal Glass Stones (single-pass Fresnel for 19x19 mobile safety) */}
      <instancedMesh ref={blackMeshRef} args={[undefined, undefined, 361]} geometry={goishiGeo} frustumCulled={false}>
        <meshPhysicalMaterial
          color="#051620" roughness={.035} metalness={.08} ior={1.52} clearcoat={1} clearcoatRoughness={.02}
          envMapIntensity={1.65} onBeforeCompile={blackCrystalStone} customProgramCacheKey={() => 'black-crystal-stone-v3'}
        />
      </instancedMesh>

      {/* Instanced Luminous Pearl-Crystal White Glass Stones (opaque single-pass crystal prevents depth-sorting artifacts) */}
      <instancedMesh ref={whiteMeshRef} args={[undefined, undefined, 361]} geometry={goishiGeo} frustumCulled={false}>
        <meshPhysicalMaterial
          color="#dce8f2" roughness={.035} metalness={.04} ior={1.53} clearcoat={1} clearcoatRoughness={.018}
          envMapIntensity={1.50}
          onBeforeCompile={whiteCrystalStone} customProgramCacheKey={() => 'white-crystal-stone-v3'}
        />
      </instancedMesh>

      {highlightCoords?.map((point) => {
        if (ghostValid && ghostCoord.col === point.col && ghostCoord.row === point.row) return null;
        const [x, z] = coordToWorld(point, size);
        const tier = point.tier ?? 'solid';
        const tierColor = RECOMMENDATION_TIER_COLORS[tier];
        const isTop = tier === 'optimal';
        const ringOpacity = isTop ? .96 : tier === 'blunder' ? .94 : .88;
        const dashCount = 8;
        const dashStep = (Math.PI * 2) / dashCount;
        const dashArc = dashStep * 0.62;
        return (
          <group key={coordKey(point)} position={[x, BOARD_TOP_Y + .012, z]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[cellStep * (isTop ? .345 : .36), cellStep * (isTop ? .485 : .47), ringSegs]} />
              <meshBasicMaterial color="#080b10" transparent opacity={.78} toneMapped={false} />
            </mesh>
            {isTop ? (
              <mesh position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[cellStep * .365, cellStep * .465, ringSegs]} />
                <meshBasicMaterial color={tierColor} transparent opacity={ringOpacity} toneMapped={false} />
              </mesh>
            ) : (
              <group position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                {Array.from({ length: dashCount }, (_, segIdx) => (
                  <mesh key={segIdx} rotation={[0, 0, segIdx * dashStep]}>
                    <ringGeometry args={[cellStep * .38, cellStep * .45, 6, 1, 0, dashArc]} />
                    <meshBasicMaterial color={tierColor} transparent opacity={ringOpacity} toneMapped={false} />
                  </mesh>
                ))}
              </group>
            )}
          </group>
        );
      })}
      <instancedMesh ref={deadBarRef} args={[undefined, undefined, 722]} frustumCulled={false}>
        <boxGeometry args={[0.56, 0.032, 0.11]} />
        <meshBasicMaterial color="#fb7185" toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={libertyBgRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <circleGeometry args={[1, dotSegs]} />
        <meshBasicMaterial color="#081820" toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={libertyDotRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <circleGeometry args={[1, dotSegs]} />
        <meshBasicMaterial color="#67ffda" toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={atariBgRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <ringGeometry args={[0.70, 1, ringSegs]} />
        <meshBasicMaterial color="#0f172a" toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={atariRingRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <ringGeometry args={[0.76, 1, ringSegs]} />
        <meshBasicMaterial color="#ff936d" toneMapped={false} />
      </instancedMesh>

      {/* Last Move Highlight Ring */}
      {lastMovePos && (
        <mesh position={[lastMovePos[0], BOARD_TOP_Y + stoneScale * .304, lastMovePos[1]]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[stoneScale * .145, stoneScale * .22, reticleSegs]} />
          <meshBasicMaterial color={lastMoveColor} toneMapped={false} />
        </mesh>
      )}

      {/* Ghost Preview Stone + Reticle */}
      {ghostPos && (
        <group position={[ghostPos[0], BOARD_TOP_Y + (ghostOccupied ? stoneScale * 0.312 : 0.001), ghostPos[1]]}>
          {!ghostOccupied && (
            <mesh geometry={goishiGeo} scale={[stoneScale, stoneScale, stoneScale]} renderOrder={2}>
              <meshPhysicalMaterial
                color={playerTurnColor === 1 ? '#0e2938' : '#e6eff7'}
                transparent
                depthWrite={false}
                opacity={0.66}
                roughness={0.05}
                clearcoat={1}
              />
            </mesh>
          )}
          <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
            <ringGeometry args={[stoneScale * (ghostOccupied ? .375 : .39), stoneScale * (ghostOccupied ? .48 : .49), reticleSegs]} />
            <meshBasicMaterial color="#080b10" transparent opacity={0.78} toneMapped={false} />
          </mesh>
          <mesh position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}>
            <ringGeometry args={[stoneScale * (ghostOccupied ? .39 : .405), stoneScale * (ghostOccupied ? .465 : .475), reticleSegs]} />
            <meshBasicMaterial color={ghostOccupied ? '#fb7185' : theme.accent} transparent opacity={0.95} toneMapped={false} />
          </mesh>
        </group>
      )}
    </group>
  );
}

export function GlassGobanScene(props: GlassGobanSceneProps) {
  if (!isBoardSize(props.size)) return null;
  return (
    <CanvasErrorBoundary key={props.canvasRetryKey} onError={props.onWebglError}>
      <GobanCanvas {...props} />
    </CanvasErrorBoundary>
  );
}

interface PerfStep {
  readonly dpr: [number, number];
  readonly transmissionScale: number;
}

const HIGH_PERF_STEPS: readonly PerfStep[] = [
  { dpr: [1, 2], transmissionScale: 0.50 },
  { dpr: [1, 2], transmissionScale: 0.35 },
  { dpr: [1, 1.75], transmissionScale: 0.35 },
  { dpr: [1, 1.5], transmissionScale: 0.25 },
  { dpr: [1, 1.25], transmissionScale: 0.25 },
  { dpr: [1, 1], transmissionScale: 0.25 },
];

const MOBILE_PERF_STEPS: readonly PerfStep[] = [
  { dpr: [1, 1.75], transmissionScale: 0 },
  { dpr: [1, 1.5], transmissionScale: 0 },
  { dpr: [1, 1.25], transmissionScale: 0 },
  { dpr: [1, 1], transmissionScale: 0 },
];

function TransmissionQuality({ scale }: { scale: number }) {
  const gl = useThree(state => state.gl);
  useLayoutEffect(() => {
    if (scale > 0) gl.transmissionResolutionScale = scale;
  }, [gl, scale]);
  return null;
}

function GobanCanvas(props: GlassGobanSceneProps) {
  const [perfStep, setPerfStep] = useState(0);
  const streakRef = useRef({ severe: 0, slow: 0, marginal: 0, fast: 0 });
  const cooldownUntilRef = useRef(0);
  const theme = BACKDROP_CONFIG[props.backdrop];
  const steps = props.quality === 'high' ? HIGH_PERF_STEPS : MOBILE_PERF_STEPS;
  const activeStep = steps[Math.min(perfStep, steps.length - 1)]!;

  useEffect(() => {
    setPerfStep(0);
    streakRef.current = { severe: 0, slow: 0, marginal: 0, fast: 0 };
    cooldownUntilRef.current = 0;
  }, [props.quality, props.size]);

  useEffect(() => {
    streakRef.current = { severe: 0, slow: 0, marginal: 0, fast: 0 };
  }, [props.paused]);

  useEffect(() => {
    const onVisibility = () => {
      streakRef.current = { severe: 0, slow: 0, marginal: 0, fast: 0 };
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  function handlePerfWindow(p95: number) {
    if (document.hidden || props.paused) return;
    const now = performance.now();
    if (now < cooldownUntilRef.current) return;
    const streak = streakRef.current;
    if (p95 > 33) {
      streak.fast = 0;
      streak.marginal += 1;
      streak.slow = p95 > 36 ? streak.slow + 1 : 0;
      streak.severe = p95 > 50 ? streak.severe + 1 : 0;
      if (streak.severe >= 2 || streak.slow >= 3 || streak.marginal >= 8) {
        streak.severe = 0;
        streak.slow = 0;
        streak.marginal = 0;
        setPerfStep((current) => {
          const next = Math.min(steps.length - 1, current + 1);
          if (next !== current) cooldownUntilRef.current = now + 8000;
          return next;
        });
      }
    } else {
      streak.severe = 0;
      streak.slow = 0;
      streak.marginal = 0;
      if (p95 < 23) {
        streak.fast += 1;
        if (streak.fast >= 10) {
          streak.fast = 0;
          setPerfStep((current) => {
            const next = Math.max(0, current - 1);
            if (next !== current) cooldownUntilRef.current = now + 8000;
            return next;
          });
        }
      } else {
        streak.fast = 0;
      }
    }
  }

  return (
    <Canvas
      key={props.canvasRetryKey}
      frameloop={props.paused ? 'never' : 'always'}
      dpr={activeStep.dpr}
      camera={{ position: [0, 14.5, 8.4], fov: 44, near: 0.1, far: 100 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      style={{ touchAction: 'none', width: '100%', height: '100%' }}
    >
      <TransmissionQuality scale={activeStep.transmissionScale} />
      <ContextLossListener onError={props.onWebglError} />
      {props.interactive !== false && !props.paused && <BoardPointerInput {...props} />}
      <fog attach="fog" args={[theme.bg, 30, 70]} />

      <ambientLight intensity={0.4} color={theme.starTint} />
      <directionalLight position={[6, 12, 6]} intensity={0.75} color="#cbd5e1" />
      <StudioEnvironment key={props.backdrop} accent={theme.accent} />
      <Atmosphere theme={theme} drift={(props.backdrop === 'starry-void' || props.backdrop === 'nine-serenities') && !props.reducedMotion} />

      {theme.starCount > 0 && (
        <Stars
          radius={34}
          depth={22}
          count={props.quality === 'high' ? theme.starCount : Math.round(theme.starCount * 0.4)}
          factor={2.2}
          saturation={0.25}
          fade
          speed={props.reducedMotion ? 0 : 0.25}
        />
      )}

      <GobanBoardAndStones
        deadStoneKeys={props.deadStoneKeys} highlightCoords={props.highlightCoords}
        libertyCoords={props.libertyCoords} atariCoords={props.atariCoords}
        size={props.size}
        board={props.board}
        lastMove={props.lastMove}
        ghostCoord={props.ghostCoord}
        playerTurnColor={props.playerTurnColor}
        backdrop={props.backdrop}
        useTransmissionBezel={props.quality === 'high'}
        xianxiaTheme={props.xianxiaTheme}
        quality={props.quality}
      />

      <OpponentPresence
        mood={props.mood}
        xianxiaTheme={props.xianxiaTheme}
        reducedMotion={props.reducedMotion}
        visible={props.cameraPreset !== 'topdown' && props.cameraPreset !== 'compare65'}
      />

      <CameraRig
        cameraPreset={props.cameraPreset}
        cameraRevision={props.cameraRevision}
        restore3DPose={props.restore3DPose}
        saved3DPose={props.saved3DPose}
        zoomRevision={props.zoomRevision}
        onTopdownZoomChange={props.onTopdownZoomChange}
        topdownZoom={props.topdownZoom}
        ghostCoord={props.ghostCoord}
        size={props.size}
        reducedMotion={props.reducedMotion}
      />

      <FpsMonitor
        key={`${props.quality}-${props.size}`}
        resetKey={`${props.quality}-${props.size}-${perfStep}-${Boolean(props.paused)}`}
        onFps={props.onFps}
        onPerfWindow={handlePerfWindow}
      />
    </Canvas>
  );
}

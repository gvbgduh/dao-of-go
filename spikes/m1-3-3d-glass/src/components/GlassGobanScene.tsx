import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, Stars } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  isBoardCoord,
  isBoardSize,
  type BackdropId,
  type BoardSize,
  type CameraPreset,
  type CellValue,
  type Coord,
  type MoodId,
  type QualityTier,
  type StoneColor,
} from '../goPreview.ts';

import { crystalFrame, fieldTexture, tableGrain, contactShadow, reflection,
  FIELD as BOARD_INNER, SPAN as BOARD_SPAN, TOP } from './crystalSurfaces.ts';

interface GlassGobanSceneProps {
  canvasRetryKey: number;
  boardRevision: number;
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  ghostCoord: Coord | null;
  playerTurnColor: StoneColor;
  cameraPreset: CameraPreset;
  topdownZoom: number;
  backdrop: BackdropId;
  mood: MoodId;
  quality: QualityTier;
  xianxiaTheme: boolean;
  reducedMotion: boolean;
  onSelectCoord: (coord: Coord) => void;
  onHoverCoord: (coord: Coord | null) => void;
  onFps: (metrics: Metrics) => void;
  onWebglError: () => void;
}

const BOARD_TOP_Y = TOP - .035;

const BACKDROP_CONFIG: Record<
  BackdropId,
  { bg: string; fog: string; starFactor: number; accent: string }
> = {
  'starry-void': {
    bg: '#02050d',
    fog: '#02050d',
    starFactor: 4.2,
    accent: '#22d3ee',
  },
  'dark-void': {
    bg: '#020307',
    fog: '#020307',
    starFactor: 0,
    accent: '#38bdf8',
  },
  'nine-serenities': {
    bg: '#021012',
    fog: '#021012',
    starFactor: 2.5,
    accent: '#10b981',
  },
  'jade-pavilion': {
    bg: '#060812',
    fog: '#060812',
    starFactor: 2.8,
    accent: '#f59e0b',
  },
  'obsidian-zen': {
    bg: '#0a0e16',
    fog: '#0a0e16',
    starFactor: 0,
    accent: '#94a3b8',
  },
};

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

function createGoishiGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const r = 0.43;
  const h = 0.30;
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * Math.PI;
    const x = i === steps ? 0 : Math.sin(angle) * r;
    const y = Math.max(0, ((1 - Math.cos(angle)) / 2 - .04) * h / .96);
    pts.push(new THREE.Vector2(x, y));
  }
  return new THREE.LatheGeometry(pts, 32);
}

type Metrics = { fps: number; p95: number };

function FpsMonitor({ onFps, onSlowFrameRate }: {
  onFps: (metrics: Metrics) => void;
  onSlowFrameRate?: () => void;
}) {
  const samples = useRef<number[]>([]);
  const elapsed = useRef(0);
  useFrame((_, delta) => {
    const ms = delta * 1000;
    if (!Number.isFinite(ms) || ms <= 0 || (ms > 2000 && document.hidden)) {
      samples.current = [];
      elapsed.current = 0;
      return;
    }
    samples.current.push(ms);
    if (samples.current.length > 90) samples.current.shift();
    elapsed.current += ms;
    if (elapsed.current < 750 || samples.current.length < 8) return;
    elapsed.current = 0;
    const sorted = [...samples.current].sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * .95) - 1]!;
    onFps({ fps: Math.round(1000 * sorted.length / sorted.reduce((a, b) => a + b)), p95 });
    if (p95 > 33) onSlowFrameRate?.();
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
  size, board, boardRevision, cameraPreset, topdownZoom, onSelectCoord, onHoverCoord,
}: Pick<GlassGobanSceneProps, 'size' | 'board' | 'boardRevision' | 'cameraPreset' | 'topdownZoom'
  | 'onSelectCoord' | 'onHoverCoord'>) {
  const canvas = useThree(state => state.gl.domElement);
  const get = useThree(state => state.get);
  const activePointerId = useRef<number | null>(null);
  const activePointers = useRef(new Set<number>());
  const handlers = useRef({ size, cameraPreset, onSelectCoord, onHoverCoord });

  useLayoutEffect(() => {
    handlers.current = { size, cameraPreset, onSelectCoord, onHoverCoord };
  }, [size, cameraPreset, onSelectCoord, onHoverCoord]);

  useLayoutEffect(() => {
    activePointerId.current = null;
    onHoverCoord(null);
  }, [board, boardRevision, cameraPreset, topdownZoom, onHoverCoord]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    const local = { signal: controller.signal };
    const pointer = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const raycaster = new THREE.Raycaster();
    const pointers = activePointers.current;
    let startX = 0;
    let startY = 0;
    let capturedId: number | null = null;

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

    function abortTap() {
      activePointerId.current = null;
      handlers.current.onHoverCoord(null);
    }

    function releaseCapture() {
      const id = capturedId;
      capturedId = null;
      if (id !== null && canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture?.(id);
    }

    function handlePointerDown(event: PointerEvent) {
      pointers.add(event.pointerId);
      if (pointers.size > 1) {
        abortTap();
        return;
      }
      if (event.target !== canvas || !event.isPrimary || event.button !== 0 || !pick(event)) return;
      activePointerId.current = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      try {
        if (canvas.setPointerCapture) {
          canvas.setPointerCapture(event.pointerId);
          capturedId = event.pointerId;
        }
      } catch {
        // Window listeners still see the end of a gesture if capture is unavailable.
      }
    }

    function movedPastThreshold(event: PointerEvent) {
      const distance = Math.hypot(event.clientX - startX, event.clientY - startY);
      // OrbitControls rotates on any movement, even before the normal tap threshold.
      return distance > (handlers.current.cameraPreset === 'orbit' ? 0 : 8);
    }

    function handlePointerMove(event: PointerEvent) {
      if (pointers.size) {
        if (activePointerId.current !== event.pointerId) return;
        if (movedPastThreshold(event) || event.getCoalescedEvents?.().some(movedPastThreshold)) {
          abortTap();
          return;
        }
      } else if (event.target !== canvas || event.pointerType === 'touch') {
        return;
      }
      handlers.current.onHoverCoord(pick(event));
    }

    function handlePointerUp(event: PointerEvent) {
      const coord = activePointerId.current === event.pointerId && !movedPastThreshold(event)
        && canvas.ownerDocument.elementFromPoint(event.clientX, event.clientY) === canvas
        ? pick(event) : null;
      if (activePointerId.current === event.pointerId) abortTap();
      pointers.delete(event.pointerId);
      if (capturedId === event.pointerId) releaseCapture();
      if (coord) handlers.current.onSelectCoord(coord);
    }

    function handlePointerCancel(event: PointerEvent) {
      if (activePointerId.current === event.pointerId) abortTap();
      pointers.delete(event.pointerId);
      if (capturedId === event.pointerId) releaseCapture();
    }

    function handleLostPointerCapture(event: PointerEvent) {
      if (capturedId === event.pointerId) capturedId = null;
      if (activePointerId.current === event.pointerId) abortTap();
    }

    function handleBlur() {
      abortTap();
      pointers.clear();
      releaseCapture();
    }

    window.addEventListener('pointerdown', handlePointerDown, capture);
    window.addEventListener('pointermove', handlePointerMove, capture);
    window.addEventListener('pointerup', handlePointerUp, capture);
    window.addEventListener('pointercancel', handlePointerCancel, capture);
    window.addEventListener('blur', handleBlur, local);
    canvas.addEventListener('lostpointercapture', handleLostPointerCapture, local);
    canvas.addEventListener('pointerleave', () => handlers.current.onHoverCoord(null), local);
    canvas.addEventListener('wheel', abortTap, { ...capture, passive: true });
    return () => {
      controller.abort();
      handleBlur();
    };
  }, [canvas, get]);
  return null;
}

const mobileCrystal: THREE.MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 through = refract(-normalize(vViewPosition), normal, 1.0 / 1.5);
      vec3 direction = inverseTransformDirection(through, viewMatrix);
      vec3 transmitted = textureCubeUV(envMap, envMapRotation * direction, .065).rgb;
      float incidence = clamp(dot(normalize(vViewPosition), normal), 0., 1.);
      float rim = pow(1.0 - incidence, 3.0);
      outgoingLight += rim * vec3(.20,.82,.96);
      outgoingLight += transmitted * mix(vec3(.36,.74,.78), vec3(.84,.93,.94), incidence);
    #endif
    #include <opaque_fragment>
  `);
};

function CameraRig({
  cameraPreset,
  topdownZoom,
  ghostCoord,
  size,
  reducedMotion,
}: {
  cameraPreset: CameraPreset;
  topdownZoom: number;
  ghostCoord: Coord | null;
  size: BoardSize;
  reducedMotion: boolean;
}) {
  const { camera, gl, size: viewport } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredTarget = useMemo(() => new THREE.Vector3(), []);
  const currentTarget = useMemo(() => new THREE.Vector3(0, -0.15, -0.35), []);
  const attachControls = useCallback((controls: OrbitControlsImpl | null) => {
    controlsRef.current = controls;
    controls?.target.copy(currentTarget);
  }, [currentTarget]);

  useFrame((_, delta) => {
    if (cameraPreset === 'orbit') {
      if (controlsRef.current) currentTarget.copy(controlsRef.current.target);
      return;
    }

    const aspect = Math.max(1, viewport.width) / Math.max(1, viewport.height);
    const portraitScale = aspect < 1 ? Math.min(2.4, 1.4 / aspect) : 1;

    let panX = 0;
    let panZ = 0;
    const zoom = Number.isFinite(topdownZoom) ? THREE.MathUtils.clamp(topdownZoom, 1, 2.6) : 1;
    if (cameraPreset === 'topdown' && zoom > 1.05 && ghostCoord && isBoardCoord(ghostCoord, size)) {
      const [wx, wz] = coordToWorld(ghostCoord, size);
      const maxPan = (BOARD_SPAN / 2) * (1 - 1 / zoom);
      panX = THREE.MathUtils.clamp(wx, -maxPan, maxPan);
      panZ = THREE.MathUtils.clamp(wz, -maxPan, maxPan);
    }

    if (cameraPreset === 'side34') {
      desiredPos.set(-4.8 * portraitScale, 5.4 * portraitScale, 8.9 * portraitScale);
      desiredTarget.set(0, -0.15, -0.35);
    } else if (cameraPreset === 'horizon') {
      desiredPos.set(-6.0 * portraitScale, 3.25 * portraitScale, 9.1 * portraitScale);
      desiredTarget.set(0, 0.05, -0.35);
    } else if (cameraPreset === 'compare65') {
      const elevation = THREE.MathUtils.degToRad(65);
      const distance = 15.9 * THREE.MathUtils.clamp(1 / aspect, 1, 2.5);
      desiredTarget.set(0, TOP, .36);
      desiredPos.set(Math.sin(-.085) * Math.cos(elevation), Math.sin(elevation),
        Math.cos(-.085) * Math.cos(elevation)).multiplyScalar(distance).add(desiredTarget);
    } else if (cameraPreset === 'front') {
      desiredPos.set(0, 7.2 * portraitScale, 9.6 * portraitScale);
      desiredTarget.set(0, -0.1, -0.5);
    } else {
      // Keep tiny +Z offset so camera.lookAt preserves world-up (+Y) -> board stays perfectly square upright!
      const height = (14.2 * (aspect < 1 ? Math.min(1.88, 1.05 / aspect) : 1)) / zoom;
      desiredPos.set(panX, height, panZ + 0.06);
      desiredTarget.set(panX, 0, panZ);
    }

    const dt = Number.isFinite(delta) ? THREE.MathUtils.clamp(delta, 0, .25) : 0;
    const alpha = reducedMotion ? 1 : 1 - Math.exp(-11 * dt);
    camera.position.lerp(desiredPos, alpha);
    currentTarget.lerp(desiredTarget, alpha);
    camera.up.set(0, 1, 0);
    camera.lookAt(currentTarget);
  });

  return cameraPreset === 'orbit' ? (
    <OrbitControls
      domElement={gl.domElement}
      ref={attachControls}
      makeDefault
      enableDamping={!reducedMotion}
      dampingFactor={0.08}
      minDistance={5}
      maxDistance={24}
      minPolarAngle={0.12}
      maxPolarAngle={Math.PI / 2.08}
    />
  ) : null;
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
  const color = MOOD_COLORS[mood];

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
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
          emissive={color}
          emissiveIntensity={xianxiaTheme ? 0.95 : 0.45}
          roughness={0.06}
          metalness={0.22}
          clearcoat={1}
        />
      </mesh>
      {xianxiaTheme && (
        <mesh ref={ringRef} position={[0, 1.65, 0]} rotation={[Math.PI / 2.4, 0, 0]}>
          <torusGeometry args={[1.02, 0.03, 12, 48]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.35} />
        </mesh>
      )}
    </group>
  );
}

function GobanBoardAndStones({
  size,
  board,
  lastMove,
  ghostCoord,
  playerTurnColor,
  backdrop,
  quality,
  xianxiaTheme,
}: {
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  ghostCoord: Coord | null;
  playerTurnColor: StoneColor;
  backdrop: BackdropId;
  quality: QualityTier;
  xianxiaTheme: boolean;
}) {
  const cellStep = BOARD_SPAN / (size - 1);
  const stoneScale = cellStep;
  const theme = BACKDROP_CONFIG[backdrop];

  const goishiGeo = useMemo(() => createGoishiGeometry(), []);
  useEffect(() => () => goishiGeo.dispose(), [goishiGeo]);

  const renderer = useThree(state => state.gl);
  const rim = useMemo(crystalFrame, []);
  const grain = useMemo(tableGrain, []);
  const shadow = useMemo(contactShadow, []);
  const field = useMemo(() => {
    const anisotropy = renderer.getContext().isContextLost() ? 1 : renderer.capabilities.getMaxAnisotropy();
    return fieldTexture(size, xianxiaTheme, Number.isFinite(anisotropy) ? Math.max(1, anisotropy) : 1);
  }, [size, xianxiaTheme, renderer]);
  const whiteReflTex = useMemo(() => reflection(true), []);
  const blackReflTex = useMemo(() => reflection(false), []);
  useEffect(() => () => field.dispose(), [field]);
  useEffect(() => () => {
    rim.dispose(); grain.dispose(); shadow.dispose(); whiteReflTex.dispose(); blackReflTex.dispose();
  }, [rim, grain, shadow, whiteReflTex, blackReflTex]);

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
  }, [blackCoords, whiteCoords, size, stoneScale]);

  const lastMovePos = lastMove && isBoardCoord(lastMove, size) ? coordToWorld(lastMove, size) : null;
  const ghostPos = ghostCoord && isBoardCoord(ghostCoord, size) ? coordToWorld(ghostCoord, size) : null;

  useFrame(({ camera }) => {
    // Project the virtual image below the lacquer toward the viewer.
    const shift = Math.min(.65, .15 / Math.max(.1, camera.position.y - BOARD_TOP_Y)) * stoneScale;
    for (const mesh of [blackReflRef.current, whiteReflRef.current]) {
      if (mesh) mesh.position.set(camera.position.x * shift, 0, camera.position.z * shift);
    }
  });

  return (
    <group>
      <mesh position={[0, -TOP - .003, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[80,80]} />
        <meshStandardMaterial color="#10141b" map={grain} bumpMap={grain} bumpScale={.012} roughness={.68} />
      </mesh>
      <mesh position={[0,-TOP - .001,0]} rotation={[-Math.PI/2,0,0]}>
        <planeGeometry args={[11.9,11.9]} />
        <meshBasicMaterial map={shadow} transparent opacity={.72} depthWrite={false} />
      </mesh>
      <mesh geometry={rim}>
        {quality === 'high' ? (
          <meshPhysicalMaterial color="#e0faff" transmission={.96} ior={1.5} thickness={.50}
            attenuationColor="#6ad9e8" attenuationDistance={1.25} envMapIntensity={2.15} clearcoat={1} clearcoatRoughness={.045} roughness={.055} emissiveIntensity={0} />
        ) : (
          <meshStandardMaterial onBeforeCompile={mobileCrystal} color="#9acbd4" metalness={.64} roughness={.065} envMapIntensity={1.65} />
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
        <meshBasicMaterial map={blackReflTex} opacity={.28} transparent depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={whiteReflRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={whiteReflTex} opacity={.34} transparent depthWrite={false} />
      </instancedMesh>

      {/* Instanced Smoked Teal-Obsidian Black Crystal Glass Stones */}
      <instancedMesh ref={blackMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color="#05151f" roughness={.045} ior={1.52} clearcoat={1} clearcoatRoughness={.035}
          transmission={quality === 'high' ? .62 : 0} thickness={stoneScale * .30}
          attenuationColor="#43888e" attenuationDistance={stoneScale * .23} envMapIntensity={1.45}
        />
      </instancedMesh>

      {/* Instanced Luminous Diamond-Crystal White Glass Stones */}
      <instancedMesh ref={whiteMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color={quality === 'high' ? '#f6faff' : '#eef5fc'} roughness={.05} ior={1.53} clearcoat={1} clearcoatRoughness={.035}
          transmission={quality === 'high' ? .58 : 0} thickness={stoneScale * .34}
          attenuationColor="#e6f1fa" attenuationDistance={stoneScale * .45}
          transparent={quality === 'mobile'} opacity={quality === 'mobile' ? .86 : 1}
          metalness={quality === 'mobile' ? .12 : 0} envMapIntensity={1.9}
        />
      </instancedMesh>

      {/* Last Move Highlight Ring */}
      {lastMovePos && (
        <mesh position={[lastMovePos[0], BOARD_TOP_Y + stoneScale * .301, lastMovePos[1]]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[stoneScale * .082, stoneScale * .098, 24]} />
          <meshBasicMaterial color={theme.accent} />
        </mesh>
      )}

      {/* Ghost Preview Stone + Reticle */}
      {ghostPos && (
        <group position={[ghostPos[0], BOARD_TOP_Y + .001, ghostPos[1]]}>
          <mesh geometry={goishiGeo} scale={[stoneScale, stoneScale, stoneScale]}>
            <meshPhysicalMaterial
              color={playerTurnColor === 1 ? '#0e2938' : '#f8fafc'}
              transparent
              opacity={0.66}
              roughness={0.06}
              clearcoat={1}
            />
          </mesh>
          <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[stoneScale * .425, stoneScale * .443, 24]} />
            <meshBasicMaterial color={theme.accent} transparent opacity={0.92} />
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

function GobanCanvas(props: GlassGobanSceneProps) {
  const [lowerMobileDpr, setLowerMobileDpr] = useState(false);
  const theme = BACKDROP_CONFIG[props.backdrop];

  return (
    <Canvas
      key={props.canvasRetryKey}
      dpr={props.quality === 'high' ? [1, 2] : lowerMobileDpr ? 1 : 1.25}
      camera={{ position: [-4.8, 5.4, 8.9], fov: 44, near: 0.1, far: 100 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      style={{ touchAction: 'none', width: '100%', height: '100%' }}
    >
      <ContextLossListener onError={props.onWebglError} />
      <BoardPointerInput {...props} />
      <color attach="background" args={[theme.bg]} />
      <fog attach="fog" args={[theme.fog, 17, 45]} />

      <ambientLight intensity={0.4} />
      <directionalLight position={[6, 12, 6]} intensity={0.75} color="#cbd5e1" />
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
                float glow = 1.0 - smoothstep(0.0, 0.5, distance(panelUv, vec2(0.5)));
                gl_FragColor = vec4(mix(vec3(.086,.138,.188), vec3(1.4,1.6,1.8), glow), 1.0);
              }`}
          />
        </Lightformer>
        <Lightformer position={[-7, 4, 2]} scale={[7, 2, 1]} intensity={3.5} color="#e4f8ff" />
        <Lightformer position={[8, 1, -2]} scale={[9, .75, 1]} intensity={5} color="#96e8ff" />
        <Lightformer position={[1, -2, 8]} scale={[10, .55, 1]} intensity={4} color="#b7f8ff" />
      </Environment>

      {theme.starFactor > 0 && (
        <Stars
          radius={26}
          depth={16}
          count={props.quality === 'high' ? 1400 : 650}
          factor={theme.starFactor}
          saturation={0.2}
          fade
          speed={props.reducedMotion ? 0 : 0.35}
        />
      )}

      <GobanBoardAndStones
        size={props.size}
        board={props.board}
        lastMove={props.lastMove}
        ghostCoord={props.ghostCoord}
        playerTurnColor={props.playerTurnColor}
        backdrop={props.backdrop}
        quality={props.quality}
        xianxiaTheme={props.xianxiaTheme}
      />

      <OpponentPresence
        mood={props.mood}
        xianxiaTheme={props.xianxiaTheme}
        reducedMotion={props.reducedMotion}
        visible={props.cameraPreset !== 'topdown' && props.cameraPreset !== 'compare65'}
      />

      <CameraRig
        cameraPreset={props.cameraPreset}
        topdownZoom={props.topdownZoom}
        ghostCoord={props.ghostCoord}
        size={props.size}
        reducedMotion={props.reducedMotion}
      />

      <FpsMonitor
        key={props.quality}
        onFps={props.onFps}
        onSlowFrameRate={props.quality === 'mobile' && !lowerMobileDpr ? () => setLowerMobileDpr(true) : undefined}
      />
    </Canvas>
  );
}

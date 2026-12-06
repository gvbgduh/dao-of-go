import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, Stars } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  getHoshiPoints,
  type BackdropId,
  type BoardSize,
  type CameraPreset,
  type CellValue,
  type Coord,
  type MoodId,
  type QualityTier,
  type StoneColor,
} from '../goPreview.ts';

interface GlassGobanSceneProps {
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
  onFps: (fps: number) => void;
  onWebglError: () => void;
}

const BOARD_SPAN = 8.9;
const BOARD_INNER = 9.55;
const BOARD_OUTER = 10.75;
const SLAB_HEIGHT = 0.56;
const BOARD_TOP_Y = SLAB_HEIGHT / 2;

const BACKDROP_CONFIG: Record<
  BackdropId,
  { bg: string; fog: string; lineColor: string; starFactor: number; accent: string; rimColor: string }
> = {
  'starry-void': {
    bg: '#02050d',
    fog: '#02050d',
    lineColor: '#e2e8f0',
    starFactor: 4.2,
    accent: '#22d3ee',
    rimColor: '#0e7490',
  },
  'dark-void': {
    bg: '#020307',
    fog: '#020307',
    lineColor: '#e2e8f0',
    starFactor: 0,
    accent: '#38bdf8',
    rimColor: '#164e63',
  },
  'nine-serenities': {
    bg: '#021012',
    fog: '#021012',
    lineColor: '#d1fae5',
    starFactor: 2.5,
    accent: '#10b981',
    rimColor: '#065f46',
  },
  'jade-pavilion': {
    bg: '#060812',
    fog: '#060812',
    lineColor: '#fef3c7',
    starFactor: 2.8,
    accent: '#f59e0b',
    rimColor: '#92400e',
  },
  'obsidian-zen': {
    bg: '#0a0e16',
    fog: '#0a0e16',
    lineColor: '#e2e8f0',
    starFactor: 0,
    accent: '#94a3b8',
    rimColor: '#334155',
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
  const r = 0.475;
  const h = 0.215;
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * Math.PI;
    const x = Math.sin(angle) * r;
    const y = h - Math.cos(angle) * h;
    pts.push(new THREE.Vector2(Math.max(0.0001, x), y));
  }
  const geo = new THREE.LatheGeometry(pts, 32);
  geo.computeVertexNormals();
  return geo;
}

/** Procedural luminous Daoist cloud-scroll filigree texture for a single corner */
function createCornerFiligreeTexture(color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);

  ctx.strokeStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer corner framing brackets
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(42, 370);
  ctx.lineTo(42, 42);
  ctx.lineTo(370, 42);
  ctx.stroke();

  // Inner corner cloud swirls (symmetrical along diagonal)
  ctx.lineWidth = 6;
  const drawScroll = (flip: boolean) => {
    ctx.save();
    if (flip) {
      ctx.translate(0, 0);
      ctx.scale(-1, 1);
      ctx.rotate(-Math.PI / 2);
    }
    ctx.beginPath();
    ctx.moveTo(64, 155);
    ctx.bezierCurveTo(64, 92, 128, 72, 165, 110);
    ctx.bezierCurveTo(190, 136, 160, 178, 126, 162);
    ctx.bezierCurveTo(104, 150, 114, 118, 138, 124);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(74, 240);
    ctx.bezierCurveTo(72, 195, 112, 184, 132, 210);
    ctx.bezierCurveTo(148, 232, 124, 258, 102, 244);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(62, 315);
    ctx.quadraticCurveTo(62, 278, 92, 286);
    ctx.stroke();
    ctx.restore();
  };

  drawScroll(false);
  drawScroll(true);

  // Diagonal lotus jewel accent
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(72, 72);
  ctx.quadraticCurveTo(108, 74, 118, 118);
  ctx.quadraticCurveTo(74, 108, 72, 72);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Soft radial glow texture for under-stone mirror reflection & table under-glow */
function createRadialGlowTexture(innerRgba: string, midRgba: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 8, 128, 128, 126);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.55, midRgba);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function FpsMonitor({ onFps }: { onFps: (fps: number) => void }) {
  const frames = useRef(0);
  const lastSample = useRef(performance.now());

  useFrame(() => {
    frames.current += 1;
    const now = performance.now();
    const dt = now - lastSample.current;
    if (dt >= 600) {
      onFps(Math.round((frames.current * 1000) / dt));
      frames.current = 0;
      lastSample.current = now;
    }
  });
  return null;
}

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
  const { camera, size: viewport } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const desiredPos = useMemo(() => new THREE.Vector3(), []);
  const desiredTarget = useMemo(() => new THREE.Vector3(), []);
  const currentTarget = useMemo(() => new THREE.Vector3(0, -0.15, -0.35), []);

  useFrame((_, delta) => {
    if (cameraPreset === 'orbit') {
      controlsRef.current?.update();
      return;
    }

    const aspect = viewport.width / Math.max(1, viewport.height);
    const portraitScale = aspect < 1 ? Math.min(1.88, 1.05 / aspect) : 1;

    let panX = 0;
    let panZ = 0;
    if (cameraPreset === 'topdown' && topdownZoom > 1.05 && ghostCoord) {
      const [wx, wz] = coordToWorld(ghostCoord, size);
      const maxPan = (BOARD_SPAN / 2) * (1 - 1 / topdownZoom);
      panX = THREE.MathUtils.clamp(wx, -maxPan, maxPan);
      panZ = THREE.MathUtils.clamp(wz, -maxPan, maxPan);
    }

    if (cameraPreset === 'side34') {
      desiredPos.set(-4.8 * portraitScale, 5.4 * portraitScale, 8.9 * portraitScale);
      desiredTarget.set(0, -0.15, -0.35);
    } else if (cameraPreset === 'horizon') {
      desiredPos.set(-6.0 * portraitScale, 3.25 * portraitScale, 9.1 * portraitScale);
      desiredTarget.set(0, 0.05, -0.35);
    } else if (cameraPreset === 'front') {
      desiredPos.set(0, 7.2 * portraitScale, 9.6 * portraitScale);
      desiredTarget.set(0, -0.1, -0.5);
    } else {
      // Keep tiny +Z offset so camera.lookAt preserves world-up (+Y) -> board stays perfectly square upright!
      const height = (14.2 * portraitScale) / topdownZoom;
      desiredPos.set(panX, height, panZ + 0.06);
      desiredTarget.set(panX, 0, panZ);
    }

    if (reducedMotion) {
      camera.position.copy(desiredPos);
      currentTarget.copy(desiredTarget);
      camera.up.set(0, 1, 0);
      camera.lookAt(currentTarget);
      controlsRef.current?.target.copy(currentTarget);
      return;
    }

    const dt = Math.min(delta, 0.25);
    const alpha = 1 - Math.exp(-11.0 * dt);
    camera.position.lerp(desiredPos, alpha);
    currentTarget.lerp(desiredTarget, alpha);
    if (cameraPreset === 'topdown' && Math.abs(camera.position.x - desiredPos.x) < 0.08) {
      camera.position.x = desiredPos.x;
    }
    camera.up.set(0, 1, 0);
    camera.lookAt(currentTarget);
    controlsRef.current?.target.copy(currentTarget);
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={cameraPreset === 'orbit'}
      enableDamping
      dampingFactor={0.08}
      minDistance={5}
      maxDistance={24}
      minPolarAngle={0.12}
      maxPolarAngle={Math.PI / 2.08}
    />
  );
}

function OpponentPresence({
  mood,
  xianxiaTheme,
  visible,
}: {
  mood: MoodId;
  xianxiaTheme: boolean;
  visible: boolean;
}) {
  const ringRef = useRef<THREE.Mesh>(null);
  const coreRef = useRef<THREE.Mesh>(null);
  const color = MOOD_COLORS[mood];

  useFrame((state) => {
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
  onSelectCoord,
  onHoverCoord,
}: {
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  ghostCoord: Coord | null;
  playerTurnColor: StoneColor;
  backdrop: BackdropId;
  quality: QualityTier;
  xianxiaTheme: boolean;
  onSelectCoord: (coord: Coord) => void;
  onHoverCoord: (coord: Coord | null) => void;
}) {
  const cellStep = BOARD_SPAN / (size - 1);
  const stoneScale = cellStep;
  const theme = BACKDROP_CONFIG[backdrop];

  const goishiGeo = useMemo(() => createGoishiGeometry(), []);
  useEffect(() => () => goishiGeo.dispose(), [goishiGeo]);

  const outerRimGeo = useMemo(() => {
    const box = new THREE.BoxGeometry(BOARD_OUTER, SLAB_HEIGHT, BOARD_OUTER);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, []);
  useEffect(() => () => outerRimGeo.dispose(), [outerRimGeo]);

  const innerRimGeo = useMemo(() => {
    const box = new THREE.BoxGeometry(BOARD_INNER, SLAB_HEIGHT + 0.004, BOARD_INNER);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, []);
  useEffect(() => () => innerRimGeo.dispose(), [innerRimGeo]);

  const filigreeTex = useMemo(() => createCornerFiligreeTexture(theme.accent), [theme.accent]);
  useEffect(() => () => filigreeTex.dispose(), [filigreeTex]);

  const tableGlowTex = useMemo(
    () => createRadialGlowTexture('rgba(34, 211, 238, 0.22)', 'rgba(8, 145, 178, 0.08)'),
    [],
  );
  useEffect(() => () => tableGlowTex.dispose(), [tableGlowTex]);

  const whiteReflTex = useMemo(
    () => createRadialGlowTexture('rgba(226, 232, 240, 0.34)', 'rgba(148, 163, 184, 0.12)'),
    [],
  );
  const blackReflTex = useMemo(
    () => createRadialGlowTexture('rgba(34, 211, 238, 0.28)', 'rgba(14, 116, 144, 0.09)'),
    [],
  );
  useEffect(
    () => () => {
      whiteReflTex.dispose();
      blackReflTex.dispose();
    },
    [whiteReflTex, blackReflTex],
  );

  // Silver-white etched grid lines
  const gridGeo = useMemo(() => {
    const half = BOARD_SPAN / 2;
    const positions: number[] = [];
    for (let i = 0; i < size; i++) {
      const offset = -half + i * cellStep;
      positions.push(-half, BOARD_TOP_Y + 0.003, offset, half, BOARD_TOP_Y + 0.003, offset);
      positions.push(offset, BOARD_TOP_Y + 0.003, -half, offset, BOARD_TOP_Y + 0.003, half);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return geo;
  }, [size, cellStep]);
  useEffect(() => () => gridGeo.dispose(), [gridGeo]);

  const hoshiPoints = useMemo(() => getHoshiPoints(size), [size]);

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
        dummy.position.set(wx, BOARD_TOP_Y + 0.003, wz);
        dummy.scale.set(stoneScale, stoneScale, stoneScale);
        dummy.updateMatrix();
        blackMeshRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(wx, BOARD_TOP_Y + 0.002, wz + stoneScale * 0.06);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(stoneScale * 1.15, stoneScale * 1.15, 1);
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
        dummy.position.set(wx, BOARD_TOP_Y + 0.003, wz);
        dummy.scale.set(stoneScale, stoneScale, stoneScale);
        dummy.updateMatrix();
        whiteMeshRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(wx, BOARD_TOP_Y + 0.002, wz + stoneScale * 0.06);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(stoneScale * 1.15, stoneScale * 1.15, 1);
        dummy.updateMatrix();
        whiteReflRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      whiteMeshRef.current.instanceMatrix.needsUpdate = true;
      whiteReflRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [blackCoords, whiteCoords, size, stoneScale]);

  const pointerDownScreen = useRef<{ x: number; y: number } | null>(null);

  const eventPointToCoord = (point: THREE.Vector3): Coord | null => {
    const half = BOARD_SPAN / 2;
    const col = Math.round((point.x + half) / cellStep);
    const row = Math.round((point.z + half) / cellStep);
    if (col < 0 || col >= size || row < 0 || row >= size) return null;
    return { col, row };
  };

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    pointerDownScreen.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
  };

  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (!pointerDownScreen.current) return;
    const dx = e.nativeEvent.clientX - pointerDownScreen.current.x;
    const dy = e.nativeEvent.clientY - pointerDownScreen.current.y;
    pointerDownScreen.current = null;
    if (Math.hypot(dx, dy) > 8) return;
    const coord = eventPointToCoord(e.point);
    if (coord) onSelectCoord(coord);
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    const coord = eventPointToCoord(e.point);
    onHoverCoord(coord);
  };

  const lastMovePos = lastMove ? coordToWorld(lastMove, size) : null;
  const ghostPos = ghostCoord ? coordToWorld(ghostCoord, size) : null;

  // Corner coordinates for Xianxia filigree overlays centered on the teal rim
  const cornerOffset = 4.82;
  const cornerConfigs: Array<{ pos: [number, number, number]; rotZ: number }> = [
    { pos: [-cornerOffset, BOARD_TOP_Y + 0.005, -cornerOffset], rotZ: 0 },
    { pos: [cornerOffset, BOARD_TOP_Y + 0.005, -cornerOffset], rotZ: -Math.PI / 2 },
    { pos: [cornerOffset, BOARD_TOP_Y + 0.005, cornerOffset], rotZ: Math.PI },
    { pos: [-cornerOffset, BOARD_TOP_Y + 0.005, cornerOffset], rotZ: Math.PI / 2 },
  ];

  return (
    <group>
      {/* Subtle dark midnight silk table plane & crystal-teal under-glow beneath the slab */}
      <mesh position={[0, -SLAB_HEIGHT / 2 - 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[18, 18]} />
        <meshBasicMaterial map={tableGlowTex} transparent opacity={0.85} depthWrite={false} />
      </mesh>

      {/* Thick Crystal-Teal Beveled Glass Outer Rim */}
      <mesh position={[0, 0, 0]} receiveShadow>
        <boxGeometry args={[BOARD_OUTER, SLAB_HEIGHT, BOARD_OUTER]} />
        {quality === 'high' ? (
          <meshPhysicalMaterial
            color={theme.rimColor}
            emissive={theme.rimColor}
            emissiveIntensity={0.28}
            roughness={0.05}
            metalness={0.18}
            clearcoat={1}
            clearcoatRoughness={0.03}
            transmission={0.34}
            thickness={0.65}
            ior={1.54}
            reflectivity={0.95}
            envMapIntensity={1.65}
          />
        ) : (
          <meshPhysicalMaterial
            color={theme.rimColor}
            emissive={theme.rimColor}
            emissiveIntensity={0.28}
            roughness={0.08}
            metalness={0.22}
            clearcoat={1}
            clearcoatRoughness={0.04}
            envMapIntensity={1.35}
          />
        )}
      </mesh>

      {/* Luminous Beveled Cyan Rim Edges */}
      <lineSegments geometry={outerRimGeo}>
        <lineBasicMaterial color={theme.accent} transparent opacity={0.75} />
      </lineSegments>
      <lineSegments geometry={innerRimGeo}>
        <lineBasicMaterial color="#cbd5e1" transparent opacity={0.32} />
      </lineSegments>

      {/* Deep Glossy Piano-Black Interior Playing Core */}
      <mesh position={[0, 0.002, 0]} receiveShadow>
        <boxGeometry args={[BOARD_INNER, SLAB_HEIGHT, BOARD_INNER]} />
        <meshPhysicalMaterial
          color="#020408"
          roughness={0.14}
          metalness={0.05}
          clearcoat={0.38}
          clearcoatRoughness={0.18}
          reflectivity={0.22}
          envMapIntensity={0.12}
        />
      </mesh>

      {/* Xianxia Luminous Cyan Cloud-Scroll Corner Filigree */}
      {xianxiaTheme &&
        cornerConfigs.map((cfg, idx) => (
          <mesh
            key={idx}
            position={cfg.pos}
            rotation={[-Math.PI / 2, 0, cfg.rotZ]}
          >
            <planeGeometry args={[1.08, 1.08]} />
            <meshBasicMaterial
              map={filigreeTex}
              transparent
              opacity={0.78}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
            />
          </mesh>
        ))}

      {/* Crisp Silver-White Etched Grid Lines */}
      <lineSegments geometry={gridGeo}>
        <lineBasicMaterial color={theme.lineColor} transparent opacity={0.65} />
      </lineSegments>

      {/* Hoshi Star Points */}
      {hoshiPoints.map((pt, i) => {
        const [wx, wz] = coordToWorld(pt, size);
        return (
          <mesh key={i} position={[wx, BOARD_TOP_Y + 0.004, wz]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[Math.max(0.05, cellStep * 0.13), 16]} />
            <meshBasicMaterial color={theme.accent} transparent opacity={0.9} />
          </mesh>
        );
      })}

      {/* Analytic Board-Plane Raycast Catcher */}
      <mesh
        position={[0, BOARD_TOP_Y + 0.007, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerMove={handlePointerMove}
        onPointerOut={() => onHoverCoord(null)}
      >
        <planeGeometry args={[BOARD_SPAN + cellStep * 0.85, BOARD_SPAN + cellStep * 0.85]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Soft Under-Stone Mirror Reflections on Piano-Black Glass */}
      <instancedMesh ref={blackReflRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={blackReflTex} transparent depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={whiteReflRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={whiteReflTex} transparent depthWrite={false} />
      </instancedMesh>

      {/* Instanced Smoked Teal-Obsidian Black Crystal Glass Stones */}
      <instancedMesh ref={blackMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color="#03121c"
          emissive="#042636"
          emissiveIntensity={0.42}
          roughness={0.03}
          metalness={0.25}
          clearcoat={1}
          clearcoatRoughness={0.02}
          envMapIntensity={2.6}
        />
      </instancedMesh>

      {/* Instanced Luminous Diamond-Crystal White Glass Stones */}
      <instancedMesh ref={whiteMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color="#edf5ff"
          emissive="#1e293b"
          emissiveIntensity={0.08}
          roughness={0.03}
          metalness={0.18}
          clearcoat={1}
          clearcoatRoughness={0.02}
          envMapIntensity={2.25}
        />
      </instancedMesh>

      {/* Last Move Highlight Ring */}
      {lastMovePos && (
        <mesh position={[lastMovePos[0], BOARD_TOP_Y + stoneScale * 0.44, lastMovePos[1]]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[stoneScale * 0.21, stoneScale * 0.3, 24]} />
          <meshBasicMaterial color={theme.accent} />
        </mesh>
      )}

      {/* Ghost Preview Stone + Reticle */}
      {ghostPos && (
        <group position={[ghostPos[0], BOARD_TOP_Y + 0.015, ghostPos[1]]}>
          <mesh geometry={goishiGeo} scale={[stoneScale, stoneScale, stoneScale]}>
            <meshPhysicalMaterial
              color={playerTurnColor === 1 ? '#0e2938' : '#f8fafc'}
              emissive={theme.accent}
              emissiveIntensity={0.5}
              transparent
              opacity={0.66}
              roughness={0.06}
              clearcoat={1}
            />
          </mesh>
          <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[stoneScale * 0.52, stoneScale * 0.62, 24]} />
            <meshBasicMaterial color={theme.accent} transparent opacity={0.92} />
          </mesh>
        </group>
      )}
    </group>
  );
}

export function GlassGobanScene(props: GlassGobanSceneProps) {
  const theme = BACKDROP_CONFIG[props.backdrop];

  return (
    <Canvas
      dpr={props.quality === 'high' ? [1, 2] : [1, 1.5]}
      camera={{ position: [-4.8, 5.4, 8.9], fov: 44, near: 0.1, far: 100 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      style={{ touchAction: 'none', width: '100%', height: '100%' }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          props.onWebglError();
        });
      }}
    >
      <color attach="background" args={[theme.bg]} />
      <fog attach="fog" args={[theme.fog, 17, 45]} />

      <ambientLight intensity={0.4} />
      <directionalLight position={[6, 12, 6]} intensity={0.75} color="#cbd5e1" />
      <pointLight position={[-7, 5, 6]} intensity={0.95} color={theme.accent} />
      <pointLight position={[7, 4, -6]} intensity={0.85} color="#38bdf8" />

      {/* Slim perimeter Lightformers: crisp stone crescents & crystal rim sheen without grazing board washout */}
      <Environment resolution={128}>
        <Lightformer form="rect" intensity={1.7} position={[0, 6.5, -13]} rotation={[0.45, 0, 0]} scale={[14, 2.2, 1]} color="#e2e8f0" />
        <Lightformer form="rect" intensity={1.6} position={[12, 5.5, -2]} rotation={[0, -Math.PI / 2, 0]} scale={[12, 2.2, 1]} color="#bae6fd" />
        <Lightformer form="ring" intensity={1.9} position={[-11, 5.5, 2]} rotation={[0, Math.PI / 2, 0]} scale={5} color={theme.accent} />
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
        onSelectCoord={props.onSelectCoord}
        onHoverCoord={props.onHoverCoord}
      />

      <OpponentPresence
        mood={props.mood}
        xianxiaTheme={props.xianxiaTheme}
        visible={props.cameraPreset !== 'topdown'}
      />

      <CameraRig
        cameraPreset={props.cameraPreset}
        topdownZoom={props.topdownZoom}
        ghostCoord={props.ghostCoord}
        size={props.size}
        reducedMotion={props.reducedMotion}
      />

      <FpsMonitor onFps={props.onFps} />
    </Canvas>
  );
}

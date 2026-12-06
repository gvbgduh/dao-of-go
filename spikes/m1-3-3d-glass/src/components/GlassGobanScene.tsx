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

const BOARD_SPAN = 9.0;
const BOARD_OUTER = 9.85;
const SLAB_HEIGHT = 0.44;
const BOARD_TOP_Y = SLAB_HEIGHT / 2;

const BACKDROP_CONFIG: Record<
  BackdropId,
  { bg: string; fog: string; lineColor: string; starFactor: number; accent: string }
> = {
  'starry-void': {
    bg: '#030510',
    fog: '#030510',
    lineColor: '#67e8f9',
    starFactor: 4.5,
    accent: '#22d3ee',
  },
  'dark-void': {
    bg: '#020307',
    fog: '#020307',
    lineColor: '#94a3b8',
    starFactor: 0,
    accent: '#cbd5e1',
  },
  'nine-serenities': {
    bg: '#031214',
    fog: '#031214',
    lineColor: '#34d399',
    starFactor: 2.5,
    accent: '#10b981',
  },
  'jade-pavilion': {
    bg: '#070a15',
    fog: '#070a15',
    lineColor: '#fcd34d',
    starFactor: 3.0,
    accent: '#f59e0b',
  },
  'obsidian-zen': {
    bg: '#0c1018',
    fog: '#0c1018',
    lineColor: '#cbd5e1',
    starFactor: 0,
    accent: '#e2e8f0',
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
  const h = 0.21;
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = t * Math.PI;
    const x = Math.sin(angle) * r;
    const y = h - Math.cos(angle) * h;
    pts.push(new THREE.Vector2(Math.max(0.0001, x), y));
  }
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.computeVertexNormals();
  return geo;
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

  useFrame((_, delta) => {
    if (cameraPreset === 'orbit') {
      controlsRef.current?.update();
      return;
    }

    const aspect = viewport.width / Math.max(1, viewport.height);
    const portraitScale = aspect < 1 ? Math.min(1.85, 1.04 / aspect) : 1;

    let panX = 0;
    let panZ = 0;
    if (cameraPreset === 'topdown' && topdownZoom > 1.05 && ghostCoord) {
      const [wx, wz] = coordToWorld(ghostCoord, size);
      const maxPan = (BOARD_SPAN / 2) * (1 - 1 / topdownZoom);
      panX = THREE.MathUtils.clamp(wx, -maxPan, maxPan);
      panZ = THREE.MathUtils.clamp(wz, -maxPan, maxPan);
    }

    if (cameraPreset === 'duel') {
      desiredPos.set(0, 7.3 * portraitScale, 9.6 * portraitScale);
      desiredTarget.set(0, -0.1, -0.5);
    } else if (cameraPreset === 'tactical') {
      desiredPos.set(0, 10.8 * portraitScale, 5.1 * portraitScale);
      desiredTarget.set(0, 0, 0);
    } else {
      const height = (13.6 * portraitScale) / topdownZoom;
      desiredPos.set(panX, height, panZ + 0.01);
      desiredTarget.set(panX, 0, panZ);
    }

    if (reducedMotion) {
      camera.position.copy(desiredPos);
      if (controlsRef.current) {
        controlsRef.current.target.copy(desiredTarget);
        controlsRef.current.update();
      } else {
        camera.lookAt(desiredTarget);
      }
      return;
    }

    const alpha = 1 - Math.exp(-8.5 * Math.min(delta, 0.05));
    camera.position.lerp(desiredPos, alpha);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(desiredTarget, alpha);
      controlsRef.current.update();
    } else {
      camera.lookAt(desiredTarget);
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={cameraPreset === 'orbit'}
      enableDamping
      dampingFactor={0.08}
      minDistance={5}
      maxDistance={22}
      minPolarAngle={0.12}
      maxPolarAngle={Math.PI / 2.15}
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
    <group position={[0, 0, -6.5]}>
      {/* Seated glass dais */}
      <mesh position={[0, 0.15, 0]}>
        <cylinderGeometry args={[1.3, 1.55, 0.3, 32]} />
        <meshPhysicalMaterial
          color="#090d16"
          roughness={0.12}
          metalness={0.3}
          clearcoat={1}
          clearcoatRoughness={0.08}
        />
      </mesh>
      {/* Spirit monolith / opponent core */}
      <mesh ref={coreRef} position={[0, 1.65, 0]}>
        <octahedronGeometry args={[0.62, 0]} />
        <meshPhysicalMaterial
          color="#0f172a"
          emissive={color}
          emissiveIntensity={xianxiaTheme ? 0.95 : 0.45}
          roughness={0.08}
          metalness={0.2}
          clearcoat={1}
        />
      </mesh>
      {xianxiaTheme && (
        <mesh ref={ringRef} position={[0, 1.65, 0]} rotation={[Math.PI / 2.4, 0, 0]}>
          <torusGeometry args={[1.05, 0.03, 12, 48]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.3} />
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
  onSelectCoord: (coord: Coord) => void;
  onHoverCoord: (coord: Coord | null) => void;
}) {
  const cellStep = BOARD_SPAN / (size - 1);
  const stoneScale = cellStep;
  const theme = BACKDROP_CONFIG[backdrop];

  const goishiGeo = useMemo(() => createGoishiGeometry(), []);
  useEffect(() => () => goishiGeo.dispose(), [goishiGeo]);

  const rimGeo = useMemo(() => {
    const box = new THREE.BoxGeometry(BOARD_OUTER + 0.01, SLAB_HEIGHT + 0.002, BOARD_OUTER + 0.01);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, []);
  useEffect(() => () => rimGeo.dispose(), [rimGeo]);

  // Recessed grid line geometry
  const gridGeo = useMemo(() => {
    const half = BOARD_SPAN / 2;
    const positions: number[] = [];
    for (let i = 0; i < size; i++) {
      const offset = -half + i * cellStep;
      // Horizontal along X
      positions.push(-half, BOARD_TOP_Y + 0.002, offset, half, BOARD_TOP_Y + 0.002, offset);
      // Vertical along Z
      positions.push(offset, BOARD_TOP_Y + 0.002, -half, offset, BOARD_TOP_Y + 0.002, half);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    return geo;
  }, [size, cellStep]);
  useEffect(() => () => gridGeo.dispose(), [gridGeo]);

  const hoshiPoints = useMemo(() => getHoshiPoints(size), [size]);

  // Separate stone coordinates for InstancedMesh rendering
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
  const blackRimRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    if (blackMeshRef.current && blackRimRef.current) {
      blackMeshRef.current.count = blackCoords.length;
      blackRimRef.current.count = blackCoords.length;
      blackCoords.forEach((c, idx) => {
        const [wx, wz] = coordToWorld(c, size);
        dummy.position.set(wx, BOARD_TOP_Y + 0.002, wz);
        dummy.scale.set(stoneScale, stoneScale, stoneScale);
        dummy.updateMatrix();
        blackMeshRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(wx, BOARD_TOP_Y + 0.004, wz);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(stoneScale * 0.48, stoneScale * 0.48, 1);
        dummy.updateMatrix();
        blackRimRef.current!.setMatrixAt(idx, dummy.matrix);
        dummy.rotation.set(0, 0, 0);
      });
      blackMeshRef.current.instanceMatrix.needsUpdate = true;
      blackRimRef.current.instanceMatrix.needsUpdate = true;
    }
    if (whiteMeshRef.current) {
      whiteMeshRef.current.count = whiteCoords.length;
      whiteCoords.forEach((c, idx) => {
        const [wx, wz] = coordToWorld(c, size);
        dummy.position.set(wx, BOARD_TOP_Y + 0.002, wz);
        dummy.scale.set(stoneScale, stoneScale, stoneScale);
        dummy.updateMatrix();
        whiteMeshRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      whiteMeshRef.current.instanceMatrix.needsUpdate = true;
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
    if (Math.hypot(dx, dy) > 8) return; // Ignore orbit drags
    const coord = eventPointToCoord(e.point);
    if (coord) onSelectCoord(coord);
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    const coord = eventPointToCoord(e.point);
    onHoverCoord(coord);
  };

  const lastMovePos = lastMove ? coordToWorld(lastMove, size) : null;
  const ghostPos = ghostCoord ? coordToWorld(ghostCoord, size) : null;

  return (
    <group>
      {/* Smoked glossy obsidian frame */}
      <mesh position={[0, -0.04, 0]} receiveShadow>
        <boxGeometry args={[BOARD_OUTER + 0.28, SLAB_HEIGHT - 0.04, BOARD_OUTER + 0.28]} />
        <meshPhysicalMaterial
          color="#080c16"
          roughness={0.22}
          metalness={0.35}
          clearcoat={0.85}
          clearcoatRoughness={0.12}
        />
      </mesh>

      {/* Top glossy glass board slab (transmission only on high tier; toned env reflection to prevent overhead glare strip) */}
      <mesh position={[0, 0, 0]} receiveShadow>
        <boxGeometry args={[BOARD_OUTER, SLAB_HEIGHT, BOARD_OUTER]} />
        {quality === 'high' ? (
          <meshPhysicalMaterial
            color="#0b1120"
            roughness={0.14}
            metalness={0.08}
            clearcoat={0.75}
            clearcoatRoughness={0.12}
            transmission={0.28}
            thickness={0.45}
            ior={1.48}
            reflectivity={0.6}
            envMapIntensity={0.4}
          />
        ) : (
          <meshPhysicalMaterial
            color="#0b1120"
            roughness={0.16}
            metalness={0.12}
            clearcoat={0.7}
            clearcoatRoughness={0.14}
            reflectivity={0.55}
            envMapIntensity={0.35}
          />
        )}
      </mesh>

      {/* Subtle luminous outer glass rim */}
      <lineSegments position={[0, 0.001, 0]} geometry={rimGeo}>
        <lineBasicMaterial color={theme.accent} transparent opacity={0.35} />
      </lineSegments>

      {/* Etched glowing grid lines */}
      <lineSegments geometry={gridGeo}>
        <lineBasicMaterial color={theme.lineColor} transparent opacity={0.52} />
      </lineSegments>

      {/* Glowing Hoshi star points */}
      {hoshiPoints.map((pt, i) => {
        const [wx, wz] = coordToWorld(pt, size);
        return (
          <mesh key={i} position={[wx, BOARD_TOP_Y + 0.003, wz]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[Math.max(0.05, cellStep * 0.13), 16]} />
            <meshBasicMaterial color={theme.lineColor} transparent opacity={0.85} />
          </mesh>
        );
      })}

      {/* Analytic board-plane raycast catcher */}
      <mesh
        position={[0, BOARD_TOP_Y + 0.006, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerMove={handlePointerMove}
        onPointerOut={() => onHoverCoord(null)}
      >
        <planeGeometry args={[BOARD_SPAN + cellStep * 0.85, BOARD_SPAN + cellStep * 0.85]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Instanced Black Glass Stones */}
      <instancedMesh ref={blackMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color="#0a0e18"
          roughness={0.05}
          metalness={0.18}
          clearcoat={1}
          clearcoatRoughness={0.04}
          envMapIntensity={1.85}
        />
      </instancedMesh>

      {/* Subtle rim contrast halos under black glass stones for dark-void clarity */}
      <instancedMesh ref={blackRimRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <ringGeometry args={[0.92, 1.0, 24]} />
        <meshBasicMaterial color={theme.lineColor} transparent opacity={0.35} />
      </instancedMesh>

      {/* Instanced White Frosted/Alabaster Glass Stones */}
      <instancedMesh ref={whiteMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color="#f3f6fc"
          roughness={0.07}
          metalness={0.04}
          clearcoat={1}
          clearcoatRoughness={0.04}
          envMapIntensity={1.4}
        />
      </instancedMesh>

      {/* Last Move Highlight Ring */}
      {lastMovePos && (
        <mesh position={[lastMovePos[0], BOARD_TOP_Y + stoneScale * 0.43, lastMovePos[1]]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[stoneScale * 0.22, stoneScale * 0.31, 24]} />
          <meshBasicMaterial color={theme.accent} />
        </mesh>
      )}

      {/* Ghost Preview Stone + Reticle */}
      {ghostPos && (
        <group position={[ghostPos[0], BOARD_TOP_Y + 0.015, ghostPos[1]]}>
          <mesh geometry={goishiGeo} scale={[stoneScale, stoneScale, stoneScale]}>
            <meshPhysicalMaterial
              color={playerTurnColor === 1 ? '#1e293b' : '#f8fafc'}
              emissive={theme.accent}
              emissiveIntensity={0.45}
              transparent
              opacity={0.62}
              roughness={0.08}
              clearcoat={1}
            />
          </mesh>
          <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[stoneScale * 0.52, stoneScale * 0.62, 24]} />
            <meshBasicMaterial color={theme.accent} transparent opacity={0.9} />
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
      camera={{ position: [0, 7.3, 9.6], fov: 44, near: 0.1, far: 100 }}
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
      <fog attach="fog" args={[theme.fog, 16, 42]} />

      <ambientLight intensity={0.45} />
      <directionalLight position={[6, 12, 8]} intensity={1.1} color="#e2e8f0" />
      <pointLight position={[-6, 7, -6]} intensity={0.85} color={theme.accent} />

      {/* Procedural studio reflections angled along rims so curved stones gleam without blinding overhead board glare */}
      <Environment resolution={128}>
        <Lightformer form="rect" intensity={2.2} position={[0, 6, -12]} rotation={[0.45, 0, 0]} scale={[14, 4, 1]} color="#f8fafc" />
        <Lightformer form="ring" intensity={1.8} position={[-10, 6, -4]} scale={5} color={theme.accent} />
        <Lightformer
          form="rect"
          intensity={1.6}
          position={[10, 5, 0]}
          rotation={[0, -Math.PI / 2, 0]}
          scale={[10, 4, 1]}
          color={props.backdrop === 'jade-pavilion' ? '#fbbf24' : '#38bdf8'}
        />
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

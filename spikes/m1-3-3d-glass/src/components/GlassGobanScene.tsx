import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, Stars } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {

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
    const x = Math.sin(angle) * r;
    const y = Math.max(0, ((1 - Math.cos(angle)) / 2 - .04) * h / .96);
    pts.push(new THREE.Vector2(x, y));
  }
  const geo = new THREE.LatheGeometry(pts, 32);
  geo.computeVertexNormals();
  return geo;
}

type Metrics = { fps: number; p95: number };

function FpsMonitor({ onFps, quality }: { onFps: (metrics: Metrics) => void; quality: QualityTier }) {
  const samples = useRef<number[]>([]);
  const elapsed = useRef(0);
  const { setDpr, viewport } = useThree();
  useFrame((_, delta) => {
    const ms = delta * 1000;
    if (ms <= 0) return;
    samples.current.push(ms);
    if (samples.current.length > 90) samples.current.shift();
    elapsed.current += ms;
    if (elapsed.current < 750 || samples.current.length < 8) return;
    elapsed.current = 0;
    const window = [...samples.current].sort((a,b) => a-b);
    const p95 = window[Math.ceil(window.length * .95) - 1]!;
    onFps({ fps: Math.round(1000 * window.length / window.reduce((a,b) => a+b)), p95 });
    if (quality === 'mobile' && p95 > 33 && viewport.dpr > 1) setDpr(1);
  });
  return null;
}

function ContextLossListener({ onError }: { onError: () => void }) {
  const canvas = useThree(state => state.gl.domElement);
  useEffect(() => {
    function lost(event: Event) {
      event.preventDefault();
      onError();
    }
    canvas.addEventListener('webglcontextlost', lost);
    return () => canvas.removeEventListener('webglcontextlost', lost);
  }, [canvas, onError]);
  return null;
}

const mobileCrystal: THREE.MeshStandardMaterial['onBeforeCompile'] = shader => {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 through = refract(-normalize(vViewPosition), normal, 1.0 / 1.5);
      vec3 direction = inverseTransformDirection(through, viewMatrix);
      vec3 transmitted = textureCubeUV(envMap, envMapRotation * direction, .065).rgb;
      float incidence = clamp(dot(normalize(vViewPosition), normal), 0., 1.);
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
    } else if (cameraPreset === 'compare65') {
      const elevation = THREE.MathUtils.degToRad(65);
      const distance = 15.9 * Math.max(1, 1 / aspect);
      desiredTarget.set(0, TOP, .36);
      desiredPos.set(Math.sin(-.085) * Math.cos(elevation), Math.sin(elevation),
        Math.cos(-.085) * Math.cos(elevation)).multiplyScalar(distance).add(desiredTarget);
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

  const renderer = useThree(state => state.gl);
  const rim = useMemo(crystalFrame, []);
  const grain = useMemo(tableGrain, []);
  const shadow = useMemo(contactShadow, []);
  const field = useMemo(() => fieldTexture(size, xianxiaTheme, renderer.capabilities.getMaxAnisotropy()), [size, xianxiaTheme, renderer]);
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
          <meshPhysicalMaterial color="#d8f0ef" transmission={.96} ior={1.5} thickness={.50}
            attenuationColor="#88cfce" attenuationDistance={1.8} roughness={.055} emissiveIntensity={0} />
        ) : (
          <meshStandardMaterial onBeforeCompile={mobileCrystal} color="#bddddd" metalness={.91} roughness={.065} envMapIntensity={1.2} />
        )}
      </mesh>
      <mesh position={[0,(BOARD_TOP_Y - TOP)/2,0]}>
        <boxGeometry args={[BOARD_INNER,TOP + BOARD_TOP_Y,BOARD_INNER]} />
        {Array.from({length:6}, (_, face) => (
          <meshPhysicalMaterial key={face} attach={`material-${face}`}
            map={face === 2 ? field : null} color={face === 2 ? 'white' : '#080b10'}
            roughness={.23} clearcoat={1} clearcoatRoughness={.055} envMapIntensity={.62} />
        ))}
      </mesh>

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
        <meshBasicMaterial map={blackReflTex} opacity={.28} transparent depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={whiteReflRef} args={[undefined, undefined, 361]} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={whiteReflTex} opacity={.22} transparent depthWrite={false} />
      </instancedMesh>

      {/* Instanced Smoked Teal-Obsidian Black Crystal Glass Stones */}
      <instancedMesh ref={blackMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color="#06131c" roughness={.045} ior={1.52} clearcoat={1} clearcoatRoughness={.035}
          transmission={quality === 'high' ? .62 : 0} thickness={stoneScale * .30}
          attenuationColor="#43888e" attenuationDistance={stoneScale * .23} envMapIntensity={1.45}
        />
      </instancedMesh>

      {/* Instanced Luminous Diamond-Crystal White Glass Stones */}
      <instancedMesh ref={whiteMeshRef} args={[goishiGeo, undefined, 361]} frustumCulled={false} castShadow>
        <meshPhysicalMaterial
          color="#eef4fa" roughness={.045} ior={1.53} clearcoat={1} clearcoatRoughness={.035}
          transmission={quality === 'high' ? .92 : 0} thickness={stoneScale * .30}
          transparent={quality === 'mobile'} opacity={quality === 'mobile' ? .47 : 1}
          metalness={quality === 'mobile' ? .75 : 0} envMapIntensity={1.4}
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
  const theme = BACKDROP_CONFIG[props.backdrop];

  return (
    <Canvas
      dpr={props.quality === 'high' ? [1, 2] : 1.25}
      camera={{ position: [-4.8, 5.4, 8.9], fov: 44, near: 0.1, far: 100 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      style={{ touchAction: 'none', width: '100%', height: '100%' }}
    >
      <ContextLossListener onError={props.onWebglError} />
      <color attach="background" args={[theme.bg]} />
      <fog attach="fog" args={[theme.fog, 17, 45]} />

      <ambientLight intensity={0.4} />
      <directionalLight position={[6, 12, 6]} intensity={0.75} color="#cbd5e1" />
      <Environment resolution={256}>
        <Lightformer intensity={4} position={[-3,8,-5]} rotation={[Math.PI/2,0,.58]} scale={[10,1.15,1]} color="#f1f5fa" />
        <Lightformer intensity={3} position={[8,3,0]} rotation={[0,-Math.PI/2,-.18]} scale={[8,.65,1]} color="#d4e5ed" />
        <Lightformer intensity={2.8} position={[-8,2,1]} rotation={[0,Math.PI/2,.15]} scale={[8,.38,1]} color="#e5edf2" />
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
        reducedMotion={props.reducedMotion}
        visible={props.cameraPreset !== 'topdown'}
      />

      <CameraRig
        cameraPreset={props.cameraPreset}
        topdownZoom={props.topdownZoom}
        ghostCoord={props.ghostCoord}
        size={props.size}
        reducedMotion={props.reducedMotion}
      />

      <FpsMonitor key={props.quality} quality={props.quality} onFps={props.onFps} />
    </Canvas>
  );
}

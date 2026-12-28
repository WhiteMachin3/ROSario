import { useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, TransformControls, GizmoHelper, GizmoViewport, Grid, Html } from "@react-three/drei";
import * as THREE from "three";
import { SegmentedControl } from "../ui/Tabs";
import { useLanguage } from "../../i18n";

/**
 * Interactive 3D editor for the TF tree. Each frame is rendered as a
 * <group> nested under its parent, with position/quaternion set to its own
 * transform — the three.js scene graph nesting performs the
 * composition of transforms (no need to accumulate forward kinematics manually).
 *
 * Axis convention: map ROS (x,y,z) 1:1 to three.js (x,y,z), with no
 * Z-up→Y-up conversion. This is mathematically self-consistent (values read
 * drag exactly matches what is published), at the cost of screen "up"
 * not matching the ROS Z axis. Compensate by setting `camera.up = [0,0,1]` so
 * the visual orbit treats Z as vertical.
 *
 * Only non-root frames are selectable/draggable: a root frame has no
 * has a parent→child transform to poison (no incoming TF).
 */

interface RawTF {
  parent: string;
  child: string;
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
}

export interface TFEdit {
  parentFrame: string;
  childFrame: string;
  offsetX: number;
  offsetY: number;
  yawDeg: number;
}

function buildTree(raw: RawTF[]) {
  const childrenMap: Record<string, string[]> = {};
  const byChild: Record<string, RawTF> = {};
  const allChildren = new Set<string>();
  for (const tf of raw) {
    if (!childrenMap[tf.parent]) childrenMap[tf.parent] = [];
    if (!childrenMap[tf.parent].includes(tf.child)) childrenMap[tf.parent].push(tf.child);
    byChild[tf.child] = tf;
    allChildren.add(tf.child);
  }
  const roots = Object.keys(childrenMap).filter((f) => !allChildren.has(f));
  return { childrenMap, roots: roots.length ? roots : Object.keys(byChild), getTransform: (f: string) => byChild[f] };
}

function FrameGroup({
  frame, childrenMap, getTransform, selected, onSelect, groupRefs,
}: {
  frame: string;
  childrenMap: Record<string, string[]>;
  getTransform: (f: string) => RawTF | undefined;
  selected: string | null;
  onSelect: (frame: string, ref: THREE.Group) => void;
  groupRefs: React.MutableRefObject<Record<string, THREE.Group | null>>;
}) {
  const tf = getTransform(frame);
  const pos: [number, number, number] = tf ? [tf.x, tf.y, tf.z] : [0, 0, 0];
  const quat: [number, number, number, number] = tf ? [tf.qx, tf.qy, tf.qz, tf.qw] : [0, 0, 0, 1];
  const kids = childrenMap[frame] ?? [];
  const isSelected = selected === frame;
  const isRoot = !tf;

  return (
    <group
      ref={(g) => { groupRefs.current[frame] = g; }}
      position={pos}
      quaternion={quat}
    >
      <mesh
        onClick={(e) => {
          e.stopPropagation();
          if (isRoot) return;
          const g = groupRefs.current[frame];
          if (g) onSelect(frame, g);
        }}
      >
        <sphereGeometry args={[0.09, 12, 12]} />
        <meshStandardMaterial
          color={isSelected ? "#f59e0b" : isRoot ? "#6b7280" : "#22d3ee"}
          emissive={isSelected ? "#f59e0b" : "#000000"}
          emissiveIntensity={isSelected ? 0.4 : 0}
        />
      </mesh>
      <axesHelper args={[0.35]} />
      <Html distanceFactor={8} position={[0, 0.18, 0]} occlude={false}>
        <span className="text-[9px] font-mono text-gray-200 bg-surface-900/80 px-1 rounded whitespace-nowrap pointer-events-none">
          {frame}
        </span>
      </Html>
      {kids.map((k) => {
        const childTf = getTransform(k)!;
        return (
          <group key={k}>
            <line>
              <bufferGeometry>
                <bufferAttribute
                  attach="attributes-position"
                  args={[new Float32Array([0, 0, 0, childTf.x, childTf.y, childTf.z]), 3]}
                />
              </bufferGeometry>
              <lineBasicMaterial color="#4b5563" />
            </line>
            <FrameGroup
              frame={k}
              childrenMap={childrenMap}
              getTransform={getTransform}
              selected={selected}
              onSelect={onSelect}
              groupRefs={groupRefs}
            />
          </group>
        );
      })}
    </group>
  );
}

export default function TFTree3D({ transforms, onPublish }: { transforms: RawTF[]; onPublish: (edit: TFEdit) => void }) {
  const { text } = useLanguage();
  const { childrenMap, roots, getTransform } = useMemo(() => buildTree(transforms), [transforms]);
  const groupRefs = useRef<Record<string, THREE.Group | null>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<"translate" | "rotate">("translate");
  const [orbitEnabled, setOrbitEnabled] = useState(true);
  const [dragVersion, setDragVersion] = useState(0);

  function handleSelect(frame: string) {
    setSelected(frame);
  }

  const selectedGroup = selected ? groupRefs.current[selected] : null;

  function readCurrent(): TFEdit | null {
    if (!selected || !selectedGroup) return null;
    const tf = getTransform(selected);
    if (!tf) return null;
    const euler = new THREE.Euler().setFromQuaternion(selectedGroup.quaternion, "XYZ");
    return {
      parentFrame: tf.parent,
      childFrame: selected,
      offsetX: selectedGroup.position.x,
      offsetY: selectedGroup.position.y,
      yawDeg: THREE.MathUtils.radToDeg(euler.z),
    };
  }

  // Recomputed on every drag (dragVersion) for the live readout and
  // publish. `dragVersion` does not appear in the `readCurrent` body
  // This is intentional: TransformControls mutates `selectedGroup.position/.quaternion`
  // imperatively (three.js), without changing the identity of
  // `selectedGroup`; without this synthetic "bump", the readout would never
  // refresh during a drag. Keep `getTransform` in the deps; otherwise, if
  // when new TF arrives while a frame is selected but not being dragged
  // the value changes, the readout would keep the PREVIOUS transform offset/yaw
  // (`useMemo` would not recalculate because `transforms` is not directly in its
  // deps, only accessed through `getTransform`, which changes on every
  // `transforms` updates).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const current = useMemo(readCurrent, [selected, selectedGroup, dragVersion, getTransform]);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-[380px] bg-surface-900 border border-surface-700 rounded-xl overflow-hidden">
        <Canvas dpr={[1, 1.5]} camera={{ position: [6, 6, 6], fov: 50 }} onCreated={({ camera }) => camera.up.set(0, 0, 1)}>
          <color attach="background" args={["#090e17"]} />
          <ambientLight intensity={0.7} />
          <pointLight position={[5, 5, 8]} intensity={0.6} />
          <Grid args={[20, 20]} cellColor="#263449" sectionColor="#40536d" fadeDistance={20} infiniteGrid />
          {roots.map((r) => (
            <FrameGroup
              key={r}
              frame={r}
              childrenMap={childrenMap}
              getTransform={getTransform}
              selected={selected}
              onSelect={handleSelect}
              groupRefs={groupRefs}
            />
          ))}
          {selectedGroup && (
            <TransformControls
              object={selectedGroup}
              mode={mode}
              // Publish offset_x/offset_y (position.x/y) in "move" mode and yaw
              // (euler.z) in "rotate" mode — the visible gizmo axes must
              // match that: X/Y are draggable only when moving, Z (yaw)
              // rotation only, or the gizmo would offer handles that do not publish anything.
              showX={mode === "translate"} showY={mode === "translate"} showZ={mode === "rotate"}
              onMouseDown={() => setOrbitEnabled(false)}
              onMouseUp={() => {
                setOrbitEnabled(true);
                setDragVersion((v) => v + 1);
              }}
            />
          )}
          <OrbitControls makeDefault enabled={orbitEnabled} enableDamping dampingFactor={0.1} />
          <GizmoHelper alignment="bottom-right" margin={[60, 60]}>
            <GizmoViewport axisColors={["#ef4444", "#22c55e", "#3b82f6"]} labelColor="white" />
          </GizmoHelper>
        </Canvas>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="text-gray-400 flex-1 min-w-0">
          {selected && current ? (
            <span className="font-mono">
              <span className="text-amber-400">{current.parentFrame}</span>
              {" → "}
              <span className="text-amber-400">{current.childFrame}</span>
              {": "}
              x={current.offsetX.toFixed(2)} y={current.offsetY.toFixed(2)} yaw={current.yawDeg.toFixed(1)}°
            </span>
          ) : (
            text.tfSelectFrameHint
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <SegmentedControl
            value={mode}
            onChange={setMode}
            options={[
              { value: "translate", label: text.tfMove },
              { value: "rotate", label: text.tfRotate },
            ]}
          />
          <button
            type="button"
            disabled={!current}
            onClick={() => current && onPublish(current)}
            className="px-2.5 py-1 rounded text-[11px] font-medium bg-red-900/60 text-red-300 border border-red-800 hover:bg-red-900 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {text.tfPublishModified}
          </button>
        </div>
      </div>
    </div>
  );
}

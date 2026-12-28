import { useMemo, useRef } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, GizmoHelper, GizmoViewport, Grid } from "@react-three/drei";
import * as THREE from "three";

interface Props {
  xyzBase64: string;
  intensityBase64?: string;
  count: number;
}

function base64ToFloat32(b64: string): Float32Array {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

function Points({ xyzBase64, intensityBase64 }: Pick<Props, "xyzBase64" | "intensityBase64">) {
  const geomRef = useRef<THREE.BufferGeometry>(null);

  const { positions, colors } = useMemo(() => {
    const positions = base64ToFloat32(xyzBase64);
    const n = positions.length / 3;
    const colors = new Float32Array(n * 3);
    const intensities = intensityBase64 ? base64ToFloat32(intensityBase64) : null;
    // Color by height (Z) when intensity is absent, or by intensity when present.
    let minV = Infinity, maxV = -Infinity;
    const source = intensities ?? new Float32Array(n);
    if (!intensities) {
      for (let i = 0; i < n; i++) source[i] = positions[i * 3 + 2];
    }
    for (let i = 0; i < n; i++) {
      const v = source[i];
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const span = (maxV - minV) || 1;
    const color = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const t = (source[i] - minV) / span;
      // gradiente azul → cian → amarillo
      color.setHSL(0.66 - 0.5 * t, 0.9, 0.5);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
    return { positions, colors };
  }, [xyzBase64, intensityBase64]);

  return (
    <points>
      <bufferGeometry ref={geomRef}>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-color" args={[colors, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.04} vertexColors sizeAttenuation />
    </points>
  );
}

export default function PointCloud3D({ xyzBase64, intensityBase64 }: Props) {
  return (
    <Canvas frameloop="demand" camera={{ position: [4, 4, 4], fov: 50 }} dpr={[1, 1.5]}>
      <color attach="background" args={["#090e17"]} />
      <ambientLight intensity={0.4} />
      <Grid args={[20, 20]} cellColor="#263449" sectionColor="#40536d" fadeDistance={20} infiniteGrid />
      <Points xyzBase64={xyzBase64} intensityBase64={intensityBase64} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.1} />
      <GizmoHelper alignment="bottom-right" margin={[60, 60]}>
        <GizmoViewport axisColors={["#ef4444", "#22c55e", "#3b82f6"]} labelColor="white" />
      </GizmoHelper>
    </Canvas>
  );
}

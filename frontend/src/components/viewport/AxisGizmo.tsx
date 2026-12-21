import { useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { useGizmoContext } from '@react-three/drei'
import { CanvasTexture, Vector3 } from 'three'

/** Gizmo XYZ con etichette sia positive sia negative su ogni asse:
 * +X/+Y/+Z e -X/-Y/-Z. Il segno indica il verso di movimento; per le
 * rotazioni vale la regola della mano destra (pollice sull'asse, dita nel
 * verso positivo). Un clic su un'etichetta orienta la camera su quell'asse. */

const AXES = [
  { pos: [1, 0, 0], neg: [-1, 0, 0], color: '#ff2060', rot: [0, 0, 0] as [number, number, number], labels: ['+X', '-X'] },
  { pos: [0, 1, 0], neg: [0, -1, 0], color: '#20df80', rot: [0, 0, Math.PI / 2] as [number, number, number], labels: ['+Y', '-Y'] },
  { pos: [0, 0, 1], neg: [0, 0, -1], color: '#2080ff', rot: [0, -Math.PI / 2, 0] as [number, number, number], labels: ['+Z', '-Z'] },
]

function AxisHead({
  position, color, label, onClick,
}: {
  position: [number, number, number]
  color: string
  label: string
  onClick?: () => void
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const context = canvas.getContext('2d')
    if (context) {
      context.beginPath()
      context.arc(32, 32, 19, 0, 2 * Math.PI)
      context.closePath()
      context.fillStyle = color
      context.fill()
      context.font = 'bold 19px Inter var, Arial, sans-serif'
      context.textAlign = 'center'
      context.fillStyle = '#071013'
      context.fillText(label, 32, 39)
    }
    return new CanvasTexture(canvas)
  }, [color, label])

  return (
    <sprite
      position={position}
      scale={1}
      onPointerDown={onClick ? (e) => { e.stopPropagation(); onClick() } : undefined}
    >
      <spriteMaterial map={texture} alphaTest={0.3} toneMapped={false} />
    </sprite>
  )
}

export function AxisGizmo() {
  const gl = useThree((s) => s.gl)
  const { tweenCamera } = useGizmoContext()
  void gl

  return (
    <group scale={40}>
      {AXES.map((axis) => (
        <group key={axis.labels[0]} rotation={axis.rot}>
          <mesh position={[0.4, 0, 0]}>
            <boxGeometry args={[0.8, 0.05, 0.05]} />
            <meshBasicMaterial color={axis.color} toneMapped={false} />
          </mesh>
        </group>
      ))}
      {AXES.map((axis) => (
        <AxisHead
          key={`${axis.labels[0]}-pos`}
          position={axis.pos as [number, number, number]}
          color={axis.color}
          label={axis.labels[0]}
          onClick={() => tweenCamera(new Vector3(axis.pos[0], axis.pos[1], axis.pos[2]))}
        />
      ))}
      {AXES.map((axis) => (
        <AxisHead
          key={`${axis.labels[1]}-neg`}
          position={axis.neg as [number, number, number]}
          color={`${axis.color}99`}
          label={axis.labels[1]}
          onClick={() => tweenCamera(new Vector3(axis.neg[0], axis.neg[1], axis.neg[2]))}
        />
      ))}
    </group>
  )
}

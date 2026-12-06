import { describe, expect, it } from 'vitest'
import { decodeOfb } from '@/lib/ofb'

/** Costruisce un buffer OFB1 come fa backend/app/results_service.py::encode. */
function build(positions: number[], indices: number[], field?: { name: string; values: number[] }) {
  const f32 = (a: number[]) => new Uint8Array(new Float32Array(a).buffer)
  const u32 = (a: number[]) => new Uint8Array(new Uint32Array(a).buffer)
  const parts: { name: string; bytes: Uint8Array; type: string }[] = [
    { name: 'positions', bytes: f32(positions), type: 'f32' },
    { name: 'indices', bytes: u32(indices), type: 'u32' },
  ]
  if (field) parts.push({ name: `f:${field.name}`, bytes: f32(field.values), type: 'f32' })
  const buffers: Record<string, any> = {}
  let off = 0
  for (const p of parts) { buffers[p.name] = { offset: off, length: p.bytes.length, type: p.type }; off += p.bytes.length }
  const fields = field
    ? { [field.name]: { buffer: `f:${field.name}`, min: Math.min(...field.values), max: Math.max(...field.values) } }
    : {}
  const head = new TextEncoder().encode(JSON.stringify({ kind: 'surface', n_points: positions.length / 3, n_indices: indices.length, buffers, fields }))
  const pad = (-head.length % 4 + 4) % 4
  const padded = new Uint8Array(head.length + pad).fill(32); padded.set(head)
  const out = new Uint8Array(8 + padded.length + off)
  out.set([79, 70, 66, 49])
  new DataView(out.buffer).setUint32(4, padded.length, true)
  out.set(padded, 8)
  let o = 8 + padded.length
  for (const p of parts) { out.set(p.bytes, o); o += p.bytes.length }
  return out.buffer
}

describe('decodeOfb', () => {
  it('legge posizioni, indici e campi', () => {
    const d = decodeOfb(build([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2], { name: 'p', values: [1, 2, 3] }))
    expect(d.kind).toBe('surface')
    expect(Array.from(d.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0])
    expect(Array.from(d.indices)).toEqual([0, 1, 2])
    expect(d.fields.p.max).toBe(3)
    expect(Array.from(d.fields.p.values)).toEqual([1, 2, 3])
  })

  it('rifiuta un formato sconosciuto con un errore leggibile', () => {
    expect(() => decodeOfb(new TextEncoder().encode('<html>502 Bad Gateway</html>').buffer)).toThrow(/OFB1/)
  })
})

/** Decoder del formato binario "OFB1" prodotto da backend/app/results_service.py:
 *  magic(4) | header_len u32 LE | header JSON (padded a 4) | buffer. */
export interface OfbField { buffer: string; min: number; max: number }
export interface OfbData {
  kind: 'surface' | 'lines'
  positions: Float32Array
  indices: Uint32Array
  fields: Record<string, { values: Float32Array; min: number; max: number }>
}

export function decodeOfb(buf: ArrayBuffer): OfbData {
  const view = new DataView(buf)
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  if (magic !== 'OFB1') throw new Error('Risposta non valida dal server (formato OFB1 atteso)')
  const headerLen = view.getUint32(4, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headerLen)))
  const base = 8 + headerLen

  const slice = (name: string) => {
    const b = header.buffers[name]
    return { offset: base + b.offset, count: b.length / 4, type: b.type as string }
  }
  const p = slice('positions')
  const i = slice('indices')
  const fields: OfbData['fields'] = {}
  for (const [name, f] of Object.entries<OfbField>(header.fields)) {
    const s = slice(f.buffer)
    fields[name] = { values: new Float32Array(buf, s.offset, s.count), min: f.min, max: f.max }
  }
  return {
    kind: header.kind,
    positions: new Float32Array(buf, p.offset, p.count),
    indices: new Uint32Array(buf, i.offset, i.count),
    fields,
  }
}

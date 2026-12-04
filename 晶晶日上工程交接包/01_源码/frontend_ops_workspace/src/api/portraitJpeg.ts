export const portraitSourceLimit = 20 * 1024 * 1024
export const portraitJpegLimit = 8 * 1024 * 1024
export const portraitMaxEdge = 3072
export const portraitSourceAccept = '.jpg,.jpeg,.png,.webp,.heic,.heif'

export function portraitDimensions(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > 16384 || height > 16384 || width * height > 64_000_000) {
    throw new Error('原图分辨率超出本机处理范围。')
  }
  const scale = Math.min(1, portraitMaxEdge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export async function portraitSource(file: Blob) {
  if (!file.size || file.size > portraitSourceLimit) throw new Error('原图须为不超过 20 MiB 的非空文件。')
  const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer())
  const chars = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end))
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (chars(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (chars(0, 4) === 'RIFF' && chars(8, 12) === 'WEBP') return 'image/webp'
  if (chars(4, 8) === 'ftyp' && /^(?:heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(chars(8, 12))) return 'image/heic'
  throw new Error('原图格式无法核对，请选择 JPEG、PNG、WebP 或 HEIC/HEIF。')
}

export async function portraitJpeg(file: File, signal: AbortSignal) {
  const source = await portraitSource(file)
  signal.throwIfAborted()
  if (!globalThis.createImageBitmap) throw new Error('当前浏览器无法处理参考图，请使用支持本机图片转换的浏览器。')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file.slice(0, file.size, source), { imageOrientation: 'from-image' })
  } catch {
    signal.throwIfAborted()
    throw new Error(source === 'image/heic'
      ? '当前浏览器无法解码这张 HEIC/HEIF。请保留原图，并在设备上导出 JPEG 后选用。'
      : '当前浏览器无法解码这张原图，请核对文件。')
  }
  try {
    signal.throwIfAborted()
    const dimensions = portraitDimensions(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    try {
      canvas.width = dimensions.width
      canvas.height = dimensions.height
      const draw = canvas.getContext('2d', { alpha: false })
      if (!draw) throw new Error('当前浏览器无法生成 JPEG。')
      draw.fillStyle = '#fff'
      draw.fillRect(0, 0, canvas.width, canvas.height)
      draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.92, 0.82, 0.70, 0.55]) {
        const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
        signal.throwIfAborted()
        if (!jpeg?.size || jpeg.type !== 'image/jpeg') throw new Error('当前浏览器未生成可用的 JPEG。')
        if (jpeg.size <= portraitJpegLimit) return new File([jpeg], 'portrait-reference.jpg', { type: 'image/jpeg' })
      }
      throw new Error('无法将参考图压缩到 8 MiB 以内。')
    } finally {
      canvas.width = canvas.height = 0
    }
  } finally { bitmap.close() }
}

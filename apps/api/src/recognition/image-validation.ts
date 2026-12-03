import { imageSize } from 'image-size'
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_SAMPLE_SIDE } from './recognition.constants'
import { RecognitionException } from './recognition.errors'

export type ValidatedImage = {
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  width: number
  height: number
  buffer: Buffer
}

const DATA_URL_PATTERN = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/]+={0,2})$/i

type SniffedType = 'png' | 'jpg' | 'webp'

function sniffType(buffer: Buffer): SniffedType | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png'
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg'
  }

  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'webp'
  }

  return null
}

function invalidImage(message: string): RecognitionException {
  return new RecognitionException('AI_INVALID_IMAGE', message, 400)
}

export function validateImageDataUrl(dataUrl: string): ValidatedImage {
  const match = DATA_URL_PATTERN.exec(dataUrl)
  if (!match) {
    throw invalidImage('图片必须是 PNG/JPEG/WebP 的 base64 data URL')
  }

  const declaredMime = match[1].toLowerCase()
  const base64 = match[2]
  if (base64.length === 0 || base64.length % 4 !== 0) {
    throw invalidImage('图片 base64 不完整')
  }

  const buffer = Buffer.from(base64, 'base64')
  if (buffer.length === 0) {
    throw invalidImage('图片内容为空')
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new RecognitionException('AI_IMAGE_TOO_LARGE', '图片解码后超过 2MB 限制', 413)
  }

  const sniffed = sniffType(buffer)
  if (!sniffed) {
    throw invalidImage('无法识别图片的实际格式')
  }

  const declaredType = declaredMime === 'image/jpg' ? 'jpg' : declaredMime.slice('image/'.length)
  if (sniffed !== declaredType) {
    throw invalidImage('图片声明的格式与实际内容不一致')
  }

  let dimensions: ReturnType<typeof imageSize>
  try {
    dimensions = imageSize(buffer)
  } catch {
    throw invalidImage('无法读取图片尺寸')
  }

  const { width, height } = dimensions
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw invalidImage('图片尺寸无效')
  }

  if (Math.max(width, height) > MAX_SAMPLE_SIDE) {
    throw invalidImage(`图片最长边不能超过 ${MAX_SAMPLE_SIDE}px`)
  }

  if (width * height > MAX_IMAGE_PIXELS) {
    throw invalidImage(`图片总像素不能超过 ${MAX_IMAGE_PIXELS}`)
  }

  return {
    mime: declaredMime === 'image/jpg' ? 'image/jpeg' : (declaredMime as ValidatedImage['mime']),
    width,
    height,
    buffer,
  }
}

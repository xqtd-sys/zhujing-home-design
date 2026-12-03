import { MAX_IMAGE_BYTES } from './recognition.constants'
import { RecognitionException } from './recognition.errors'
import { validateImageDataUrl } from './image-validation'

function makePng(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'ascii')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  buffer[24] = 8
  buffer[25] = 6
  return buffer
}

function asDataUrl(buffer: Buffer, mime = 'image/png'): string {
  return `data:${mime};base64,${buffer.toString('base64')}`
}

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(RecognitionException)
    expect((error as RecognitionException).code).toBe(code)
    return
  }
  throw new Error('expected function to throw')
}

describe('validateImageDataUrl', () => {
  it('accepts a valid PNG data URL and returns its dimensions', () => {
    expect(validateImageDataUrl(asDataUrl(makePng(320, 240)))).toMatchObject({
      mime: 'image/png',
      width: 320,
      height: 240,
    })
  })

  it('rejects a non-data-URL string', () => {
    expectCode(() => validateImageDataUrl('not-an-image'), 'AI_INVALID_IMAGE')
  })

  it('rejects malformed base64', () => {
    expectCode(() => validateImageDataUrl('data:image/png;base64,!!!!'), 'AI_INVALID_IMAGE')
  })

  it('rejects a declared MIME that does not match the actual magic bytes', () => {
    expectCode(() => validateImageDataUrl(asDataUrl(makePng(10, 10), 'image/jpeg')), 'AI_INVALID_IMAGE')
  })

  it('rejects an image whose decoded bytes exceed 2MB', () => {
    expectCode(() => validateImageDataUrl(asDataUrl(Buffer.alloc(MAX_IMAGE_BYTES + 1))), 'AI_IMAGE_TOO_LARGE')
  })

  it('rejects an image whose longest side exceeds 1400px', () => {
    expectCode(() => validateImageDataUrl(asDataUrl(makePng(1401, 1))), 'AI_INVALID_IMAGE')
  })

  it('rejects an image whose pixel count exceeds 1,960,000', () => {
    expectCode(() => validateImageDataUrl(asDataUrl(makePng(2000, 2000))), 'AI_INVALID_IMAGE')
  })
})

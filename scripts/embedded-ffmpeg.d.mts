export const OSS_IMAGE_PROCESSING_MAX_BYTES: 20_000_000

export function preprocessImageForOss(content: Buffer): Promise<{
  content: Buffer
  contentType: 'image/png'
  dimensions: {
    width: number
    height: number
  }
  binary: {
    provider: '@seydx/node-av-ffmpeg-lgpl'
    version: string
    sha256: string
    usedPathLookup: false
  }
}>

export function upscaleHeroImage(
  content: Buffer,
  orientation: 'landscape' | 'portrait',
): Promise<{
  content: Buffer
  contentType: 'image/png'
  dimensions: { width: number, height: number }
  filter: string
  binary: {
    provider: '@seydx/node-av-ffmpeg-lgpl'
    version: string
    sha256: string
    usedPathLookup: false
  }
}>

export function upscaleImageToMinimum(
  content: Buffer,
  minimumDimensions: { width: number, height: number },
): Promise<{
  content: Buffer
  contentType: 'image/png'
  dimensions: { width: number, height: number }
  filter: string
  binary: {
    provider: '@seydx/node-av-ffmpeg-lgpl'
    version: string
    sha256: string
    usedPathLookup: false
  }
}>

export function fitImageToSquare(
  content: Buffer,
  side: number,
): Promise<{
  content: Buffer
  contentType: 'image/png'
  dimensions: { width: number, height: number }
  filter: string
  binary: {
    provider: '@seydx/node-av-ffmpeg-lgpl'
    version: string
    sha256: string
    usedPathLookup: false
  }
}>

export function decodeImageToPng(content: Buffer): Promise<{
  content: Buffer
  contentType: 'image/png'
}>

export function inspectImageDimensions(content: Buffer): Promise<{
  width: number
  height: number
  format: 'png' | 'jpeg' | 'webp'
  orientation: number
}>

export function embeddedFfmpegPath(): string
export const QR_DECODE_SIZE: 512
export function decodeQrRgba(content: Buffer): Promise<Buffer>

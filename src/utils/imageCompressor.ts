const MAX_EDGE = 2048
const JPEG_QUALITY = 0.82
const PASSTHROUGH_SIZE = 200 * 1024

interface DecodedImage {
  width: number
  height: number
  draw: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => void
  release: () => void
}

async function decodeImage(file: File, targetMaxEdge: number): Promise<DecodedImage | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const probe = await createImageBitmap(file, { imageOrientation: 'from-image' })
      const sourceMax = Math.max(probe.width, probe.height)
      if (sourceMax <= targetMaxEdge) {
        return {
          width: probe.width,
          height: probe.height,
          draw: (ctx) => ctx.drawImage(probe, 0, 0, probe.width, probe.height),
          release: () => probe.close(),
        }
      }
      const scale = targetMaxEdge / sourceMax
      const resized = await createImageBitmap(file, {
        imageOrientation: 'from-image',
        resizeWidth: Math.round(probe.width * scale),
        resizeHeight: Math.round(probe.height * scale),
        resizeQuality: 'high',
      }).catch(() => null)

      if (resized) {
        probe.close()
        return {
          width: resized.width,
          height: resized.height,
          draw: (ctx) => ctx.drawImage(resized, 0, 0, resized.width, resized.height),
          release: () => resized.close(),
        }
      }
      probe.close()
    } catch {
      // fallback to HTMLImageElement
    }
  }

  return new Promise((resolve) => {
    if (typeof URL === 'undefined' || typeof Image === 'undefined') {
      resolve(null)
      return
    }
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const sourceMax = Math.max(img.naturalWidth, img.naturalHeight)
      const scale = sourceMax > targetMaxEdge ? targetMaxEdge / sourceMax : 1
      const width = Math.max(1, Math.round(img.naturalWidth * scale))
      const height = Math.max(1, Math.round(img.naturalHeight * scale))
      resolve({
        width,
        height,
        draw: (ctx) => ctx.drawImage(img, 0, 0, width, height),
        release: () => URL.revokeObjectURL(url),
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    img.src = url
  })
}

function canvasToBlob(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  quality: number,
): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: 'image/jpeg', quality })
  }
  return new Promise((resolve) => {
    ;(canvas as HTMLCanvasElement).toBlob((blob) => resolve(blob), 'image/jpeg', quality)
  })
}

export async function compressClientImage(
  file: File,
  maxEdge: number = MAX_EDGE,
  quality: number = JPEG_QUALITY,
): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') {
    return file
  }
  if (file.size <= PASSTHROUGH_SIZE) {
    return file
  }

  const decoded = await decodeImage(file, maxEdge)
  if (!decoded) return file

  try {
    if (decoded.width <= maxEdge && decoded.height <= maxEdge && file.size < 1024 * 1024) {
      return file
    }

    let canvas: HTMLCanvasElement | OffscreenCanvas
    let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    try {
      if (typeof OffscreenCanvas !== 'undefined') {
        const offscreen = new OffscreenCanvas(decoded.width, decoded.height)
        canvas = offscreen
        ctx = offscreen.getContext('2d')
      } else {
        const element = document.createElement('canvas')
        element.width = decoded.width
        element.height = decoded.height
        canvas = element
        ctx = element.getContext('2d')
      }
    } catch {
      return file
    }

    if (!ctx) return file

    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    decoded.draw(ctx)

    const blob = await canvasToBlob(canvas, quality)
    if (!blob || blob.size >= file.size) {
      return file
    }

    const baseName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name
    return new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    })
  } catch {
    return file
  } finally {
    decoded.release()
  }
}

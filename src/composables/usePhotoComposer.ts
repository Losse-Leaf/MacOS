import { onBeforeUnmount, ref, type Ref } from 'vue'
import { api, ApiError } from '../services/api'
import { appStore, showToast } from '../stores/appStore'
import type { Attachment } from '../types/api'
import { extractPhotoExif, reverseGeocodeCoordinates } from '../utils/exifReader'
import { toDatetimeLocalValue } from '../utils/format'
import { compressClientImage } from '../utils/imageCompressor'

export interface StagedLocalPhoto {
  id: string
  file: File
  previewUrl: string
}

function isNetworkLikeUploadError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 0 || err.status >= 500 || err.status === 429
  }
  return true
}

export function usePhotoComposer(options: {
  occurredLocal: Ref<string>
  occurredTouched: Ref<boolean>
  locationInput: Ref<string>
  errorMsg: Ref<string>
}) {
  const attachments = ref<Attachment[]>([])
  const stagedPhotos = ref<StagedLocalPhoto[]>([])
  const sessionUploadedKeys = new Set<string>()
  const exifCoords = ref<{ lat: number; lon: number } | null>(null)
  const isGeocoding = ref(false)
  const isUploading = ref(false)

  function revokeStagedUrls() {
    for (const item of stagedPhotos.value) {
      URL.revokeObjectURL(item.previewUrl)
    }
    stagedPhotos.value = []
  }

  function cleanupUncommittedUploads() {
    if (sessionUploadedKeys.size > 0) {
      const keys = Array.from(sessionUploadedKeys)
      sessionUploadedKeys.clear()
      void api.cleanupUploads(keys)
    }
    revokeStagedUrls()
  }

  function resetComposerMedia(initialAttachments: Attachment[] = []) {
    sessionUploadedKeys.clear()
    revokeStagedUrls()
    attachments.value = [...initialAttachments]
    exifCoords.value = null
  }

  function markCommitted() {
    sessionUploadedKeys.clear()
    revokeStagedUrls()
  }

  async function resolveExifLocation() {
    if (!exifCoords.value || isGeocoding.value) return
    isGeocoding.value = true
    try {
      const place = await reverseGeocodeCoordinates(exifCoords.value.lat, exifCoords.value.lon)
      if (place) {
        options.locationInput.value = place
        showToast(`已填入照片拍摄地：${place}`)
      } else {
        showToast('未能从坐标解析出具体地名', true)
      }
    } finally {
      isGeocoding.value = false
    }
  }

  async function handleFiles(files: FileList | File[]) {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (!imgs.length) return
    isUploading.value = true
    options.errorMsg.value = ''
    try {
      for (const rawFile of imgs) {
        const exif = await extractPhotoExif(rawFile)
        if (exif.occurredAt && !options.occurredTouched.value) {
          options.occurredLocal.value = toDatetimeLocalValue(exif.occurredAt)
        }
        if (
          typeof exif.latitude === 'number' &&
          typeof exif.longitude === 'number' &&
          !exifCoords.value
        ) {
          exifCoords.value = { lat: exif.latitude, lon: exif.longitude }
        }

        const compressed = await compressClientImage(rawFile)
        if (!appStore.isOnline) {
          stagedPhotos.value.push({
            id: crypto.randomUUID(),
            file: compressed,
            previewUrl: URL.createObjectURL(compressed),
          })
          continue
        }
        try {
          const uploaded = await api.uploadImageFile(compressed)
          attachments.value.push(uploaded)
          if (uploaded.object_key) {
            sessionUploadedKeys.add(uploaded.object_key)
          }
        } catch (err) {
          if (!isNetworkLikeUploadError(err)) {
            throw err
          }
          stagedPhotos.value.push({
            id: crypto.randomUUID(),
            file: compressed,
            previewUrl: URL.createObjectURL(compressed),
          })
        }
      }
    } catch (err) {
      options.errorMsg.value = err instanceof Error ? err.message : '图片上传失败'
    } finally {
      isUploading.value = false
    }
  }

  function removeUploadedAttachment(idx: number) {
    const [removed] = attachments.value.splice(idx, 1)
    if (removed?.object_key && sessionUploadedKeys.has(removed.object_key)) {
      sessionUploadedKeys.delete(removed.object_key)
      void api.cleanupUploads([removed.object_key])
    }
  }

  function removeStagedPhoto(idx: number) {
    const [removed] = stagedPhotos.value.splice(idx, 1)
    if (removed) URL.revokeObjectURL(removed.previewUrl)
  }

  onBeforeUnmount(() => {
    cleanupUncommittedUploads()
  })

  return {
    attachments,
    stagedPhotos,
    exifCoords,
    isGeocoding,
    isUploading,
    resetComposerMedia,
    cleanupUncommittedUploads,
    markCommitted,
    resolveExifLocation,
    handleFiles,
    removeUploadedAttachment,
    removeStagedPhoto,
  }
}

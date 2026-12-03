import { onBeforeUnmount, watch, type Ref } from 'vue'
import { attachDialogLightDismiss, closeDialogAnimated } from '../utils/format'

export function useModalDialog(
  dialogRef: Ref<HTMLDialogElement | null>,
  isOpen: () => boolean,
  onClosed: () => void,
  options?: {
    onOpen?: () => void
    canClose?: () => boolean
  },
) {
  let cleanupLightDismiss: (() => void) | null = null

  function closeModal() {
    if (options?.canClose && !options.canClose()) return
    const dlg = dialogRef.value
    if (dlg?.open) {
      void closeDialogAnimated(dlg).then(() => {
        onClosed()
      })
    } else {
      onClosed()
    }
  }

  function handleCancel(e: Event) {
    e.preventDefault()
    closeModal()
  }

  watch(
    isOpen,
    (open) => {
      const dlg = dialogRef.value
      if (!dlg) return
      if (open) {
        options?.onOpen?.()
        if (!dlg.open) dlg.showModal()
        cleanupLightDismiss?.()
        cleanupLightDismiss = attachDialogLightDismiss(dlg, closeModal)
      } else if (dlg.open) {
        void closeDialogAnimated(dlg)
      }
    },
  )

  onBeforeUnmount(() => {
    cleanupLightDismiss?.()
  })

  return {
    closeModal,
    handleCancel,
  }
}

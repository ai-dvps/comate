import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { createPortal } from 'react-dom'

// Keep viewport overlays outside constrained page layouts and animated ancestors.
const ModalOverlay = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>(
  function ModalOverlay({ className, ...props }, ref) {
    return createPortal(
      <div {...props} ref={ref} data-modal-overlay="" className={`fixed inset-0 ${className ?? ''}`} />,
      document.body,
    )
  },
)

export default ModalOverlay

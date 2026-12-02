import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  maxWidth?: string; // e.g. '500px', '800px'
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = '520px'
}) => {
  // Prevent body scroll when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  // Close on a backdrop click only when the press also started on the backdrop. A drag that starts
  // inside the dialog (selecting text, resizing a textarea) and ends outside fires "click" on the
  // backdrop too, which used to close the modal mid-typing.
  const pressStartedOnBackdropRef = useRef(false);

  if (!isOpen) return null;

  return (
    <div
      className="vh-modal-backdrop"
      onMouseDown={(e) => {
        pressStartedOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const startedOnBackdrop = pressStartedOnBackdropRef.current;
        pressStartedOnBackdropRef.current = false;
        if (startedOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div 
        className="vh-modal-content-wrapper" 
        style={{ maxWidth }} 
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="vh-modal-header">
          {title ? <h3 className="vh-modal-title">{title}</h3> : <div />}
          <button className="vh-modal-close-btn" onClick={onClose} aria-label="Close modal">
            <X size={20} />
          </button>
        </div>
        
        {/* Modal Body */}
        <div className="vh-modal-body">
          {children}
        </div>
      </div>
    </div>
  );
};

export default Modal;

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './Modal';
import { MotionButton } from './MotionButton';

interface ConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Ya, Lanjutkan',
  cancelLabel = 'Batal',
  danger = true,
}) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <span
          className={`inline-flex items-center gap-2 ${
            danger ? 'text-[#F87171]' : 'text-[#F2F2F2]'
          }`}
        >
          {danger && <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{title}</span>
        </span>
      }
      footer={
        <>
          <MotionButton type="button" variant="secondary" onClick={onClose}>
            {cancelLabel}
          </MotionButton>
          <MotionButton
            type="button"
            variant={danger ? 'danger' : 'primary'}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </MotionButton>
        </>
      }
    >
      <div className="text-xs text-[#D4D4D4] leading-relaxed">{message}</div>
    </Modal>
  );
};

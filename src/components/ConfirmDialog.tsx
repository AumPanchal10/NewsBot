import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { Button } from './ui';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  affectedDetails?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  affectedDetails = [],
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const dialogRef = useDialogFocus<HTMLDivElement>({
    open,
    onClose: loading ? () => undefined : onCancel,
    closeOnEscape: !loading,
  });

  if (!open) return null;

  return (
    <div
      className="ds-animate-fade-in fixed inset-0 z-[60] flex items-center justify-center bg-[#0B1220]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      data-dialog-layer="confirm"
      onClick={(e) => {
        if (!loading && e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ds-animate-dialog-in w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-white p-6 shadow-2xl focus:outline-none"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-surface-accent)] text-[var(--accent-primary)]">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h2
              id="confirm-dialog-title"
              className="font-display text-[17px] font-semibold text-[var(--text-primary)]"
            >
              {title}
            </h2>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onCancel}
            disabled={loading}
            aria-label="Close confirmation dialog"
            className="h-8 w-8 p-0"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <p className="ds-body mt-3">{description}</p>

        {affectedDetails.length > 0 && (
          <ul className="mt-4 space-y-1.5 rounded-xl bg-[var(--bg-surface-subtle)] p-3.5 text-[13px] text-[var(--text-secondary)]">
            {affectedDetails.map((detail, idx) => (
              <li key={idx} className="leading-relaxed">
                {detail}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <Button variant="secondary" size="md" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant="primary" size="md" onClick={onConfirm} loading={loading}>
            {loading ? 'Processing…' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};

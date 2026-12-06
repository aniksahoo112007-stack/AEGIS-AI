import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function SideDrawer({
  open,
  eyebrow,
  title,
  description,
  onClose,
  disabled = false,
  children,
}: {
  open: boolean;
  eyebrow?: string;
  title: string;
  description?: string;
  onClose(): void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      className="side-drawer"
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!disabled) onClose();
      }}
      onClick={event => {
        if (event.target === ref.current && !disabled) onClose();
      }}
    >
      <header className="side-drawer-header">
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <h2 id={titleId}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={`Close ${title}`}
          disabled={disabled}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="side-drawer-body">{children}</div>
    </dialog>
  );
}

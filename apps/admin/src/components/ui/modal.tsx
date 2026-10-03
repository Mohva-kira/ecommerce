import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button, cx } from './primitives';

/**
 * A modal dialog. Opaque, not translucent: a confirmation that moves money must
 * be the only thing legible on screen.
 */
export function Modal({
  isOpen,
  title,
  onClose,
  children,
  footer,
  width = 'md',
}: {
  readonly isOpen: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly width?: 'md' | 'lg' | 'xl';
}): ReactNode {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const widthClass = width === 'xl' ? 'max-w-3xl' : width === 'lg' ? 'max-w-2xl' : 'max-w-lg';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-admin-text/40 p-6">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cx(
          'w-full rounded-md border border-admin-border bg-admin-surface shadow-lg focus:outline-none',
          widthClass,
        )}
      >
        <header className="flex h-10 items-center justify-between border-b border-admin-border bg-admin-surface-muted px-3">
          <h2 className="text-sm font-semibold text-admin-text">{title}</h2>
          <Button variant="ghost" onClick={onClose} aria-label="Fermer">
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </header>
        <div className="p-3">{children}</div>
        {footer !== undefined ? (
          <footer className="flex items-center justify-end gap-2 border-t border-admin-border px-3 py-2">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  );
}

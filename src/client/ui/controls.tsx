import { type ComponentProps, type ReactNode, useEffect, useId, useRef } from 'react';
import { Link } from 'react-router';
import { Icon } from './Icon';

const base =
  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control px-4 text-[15px] no-underline disabled:cursor-default disabled:opacity-60';
const VARIANTS = {
  primary: `${base} bg-accent font-bold text-on-accent`,
  secondary: `${base} border border-control font-medium text-ink`,
  plain: `${base} font-medium text-ink`,
} as const;
type Variant = keyof typeof VARIANTS;

type ButtonProps = ComponentProps<'button'> & { variant?: Variant; 'data-start'?: boolean };
export function Button({ variant = 'secondary', className = '', ...props }: ButtonProps) {
  return <button type="button" className={`${VARIANTS[variant]} ${className}`} {...props} />;
}
export function ButtonLink({ variant = 'secondary', className = '', ...props }: ComponentProps<typeof Link> & { variant?: Variant }) {
  return <Link className={`${VARIANTS[variant]} ${className}`} {...props} />;
}
export function IconButton({ label, className = '', ...props }: ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-11 flex-none cursor-pointer items-center justify-center rounded-control ${className}`}
      {...props}
    />
  );
}

export const inputClass =
  'min-h-11 w-full rounded-control border border-control bg-ground px-3 text-base text-ink aria-invalid:border-error';

interface FieldProps {
  label: string;
  hint?: string;
  error?: string | undefined;
}
export function Field({ label, hint, error, className = '', ...props }: FieldProps & ComponentProps<'input'>) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        className={`${inputClass} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${id}-note` : undefined}
        {...props}
      />
      {note && (
        <p id={`${id}-note`} className={`mt-1.5 text-sm ${error ? 'text-error' : 'text-muted'}`}>
          {note}
        </p>
      )}
    </div>
  );
}
export function TextArea({ label, hint, className = '', ...props }: Omit<FieldProps, 'error'> & ComponentProps<'textarea'>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        className={`w-full resize-y rounded-control border border-control bg-ground p-3 font-mono text-sm leading-relaxed ${className}`}
        aria-describedby={hint ? `${id}-note` : undefined}
        {...props}
      />
      {hint && (
        <p id={`${id}-note`} className="mt-1.5 text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
export function Select({ label, children, ...props }: { label: string } & ComponentProps<'select'>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <select id={id} className={inputClass} {...props}>
        {children}
      </select>
    </div>
  );
}

export function Tag({ children, accent = false }: { children: ReactNode; accent?: boolean }) {
  return (
    <span className={`inline-block rounded-md px-2 py-0.5 text-[13px] font-medium ${accent ? 'bg-accent-tint' : 'bg-raised'}`}>{children}</span>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex gap-2.5 rounded-control bg-raised p-3 text-[15px] text-error">
      <Icon name="warning" size={20} />
      <span>{children}</span>
    </div>
  );
}

export function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="grid max-w-lg justify-items-start gap-4">
      <ErrorNote>{message}</ErrorNote>
      <Button onClick={onRetry}>Try again</Button>
    </div>
  );
}
export function Loading() {
  return (
    <p role="status" className="py-12 text-center text-muted">
      Loading…
    </p>
  );
}

interface ModalProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
}
/** Mount it to open it. Escape closes it. */
export function Modal({ title, children, onClose }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-start]')?.focus();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(460px,calc(100vw-32px))] rounded-panel bg-panel p-6 text-ink backdrop:bg-black/60"
    >
      <h2 id={id} className="mb-1.5 text-xl leading-snug font-bold">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

interface ConfirmProps extends ModalProps {
  /** Names the action, such as "Delete prompt". */
  confirm: string;
  /** Names what happens instead, such as "Keep prompt". */
  cancel: string;
  busy?: boolean;
  /** The action is not possible yet, for example because something must be typed first. */
  blocked?: boolean;
  error?: string | undefined;
  onConfirm: () => void;
}
export function ConfirmDialog({ title, children, confirm, cancel, busy = false, blocked = false, error, onConfirm, onClose }: ConfirmProps) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="mb-5 text-muted">{children}</div>
      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <div className="flex flex-wrap gap-2.5">
        <Button variant="primary" onClick={onConfirm} disabled={busy || blocked}>
          {confirm}
        </Button>
        {/* Starting on the harmless choice means a stray Enter changes nothing. */}
        <Button data-start onClick={onClose} disabled={busy}>
          {cancel}
        </Button>
      </div>
    </Modal>
  );
}

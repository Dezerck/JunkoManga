import * as RDialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ')
export { cx }

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'subtle' | 'danger'; size?: 'sm' | 'md' }
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = 'subtle', size = 'md', className, ...p }, ref) {
  return (
    <button
      ref={ref}
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap',
        size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-3 text-[13px]',
        variant === 'primary' && 'bg-accent text-white hover:brightness-110',
        variant === 'subtle' && 'bg-raised border border-line hover:bg-hover',
        variant === 'ghost' && 'hover:bg-hover text-muted hover:text-fg',
        variant === 'danger' && 'bg-danger/90 text-white hover:bg-danger',
        className
      )}
    />
  )
})

export function IconButton({ label, active, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      {...p}
      className={cx(
        'inline-flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-40',
        active && 'bg-hover text-accent',
        className
      )}
    />
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={cx('h-8 w-full rounded-md border border-line bg-sunken px-2.5 text-[13px] outline-none focus:border-accent selectable', className)} />
})

export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...p} className={cx('w-full rounded-md border border-line bg-sunken px-2.5 py-2 text-[13px] outline-none focus:border-accent selectable resize-y', className)} />
}

export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...p} className={cx('h-8 rounded-md border border-line bg-sunken px-2 text-[13px] outline-none focus:border-accent', className)}>
      {children}
    </select>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted/80">{hint}</span>}
    </label>
  )
}

export function Dialog({ open, onClose, title, children, wide, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  return (
    <RDialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-40 bg-black/50 fade-in" />
        <RDialog.Content
          aria-describedby={undefined}
          className={cx('fixed left-1/2 top-1/2 z-50 flex max-h-[88vh] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-line bg-raised shadow-2xl fade-in', wide ? 'w-[min(1000px,94vw)]' : 'w-[min(560px,94vw)]')}
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <RDialog.Title className="text-sm font-semibold">{title}</RDialog.Title>
            <RDialog.Close asChild>
              <IconButton label="Close">
                <X size={16} />
              </IconButton>
            </RDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  )
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded px-1.5 py-0.5 text-[10.5px] font-medium',
        tone === 'neutral' && 'bg-hover text-muted',
        tone === 'accent' && 'bg-accent/15 text-accent',
        tone === 'ok' && 'bg-ok/15 text-ok',
        tone === 'warn' && 'bg-warn/15 text-warn',
        tone === 'danger' && 'bg-danger/15 text-danger'
      )}
    >
      {children}
    </span>
  )
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-muted">
      {icon}
      <div className="text-sm font-medium text-fg">{title}</div>
      {children && <div className="max-w-md text-[13px]">{children}</div>}
    </div>
  )
}

export function Progress({ value }: { value: number | null }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-hover">
      <div className={cx('h-full rounded-full bg-accent transition-all', value == null && 'w-1/3 animate-pulse')} style={value == null ? undefined : { width: `${Math.round(value * 100)}%` }} />
    </div>
  )
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[] }) {
  return (
    <div role="tablist" className="flex gap-0.5 overflow-x-auto rounded-lg bg-sunken p-0.5">
      {items.map((i) => (
        <button
          key={i.id}
          role="tab"
          aria-selected={value === i.id}
          onClick={() => onChange(i.id)}
          className={cx('flex-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors', value === i.id ? 'bg-raised text-fg shadow-sm' : 'text-muted hover:text-fg')}
        >
          {i.label}
        </button>
      ))}
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-sunken px-1 py-px font-mono text-[10px] text-muted">{children}</kbd>
}

/** Japanese text with ruby furigana from tokenizer output. */
export function Ruby({ parts, show = true }: { parts: { text: string; ruby?: string }[]; show?: boolean }) {
  return (
    <>
      {parts.map((p, i) =>
        p.ruby && show ? (
          <ruby key={i}>
            {p.text}
            <rt>{p.ruby}</rt>
          </ruby>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </>
  )
}

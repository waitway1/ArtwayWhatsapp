import { cloneElement, isValidElement, useEffect, useId, useRef } from "react";
import type { ButtonHTMLAttributes, ReactElement, ReactNode } from "react";

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "ghost";
  size?: "normal" | "sm" | "icon";
  block?: boolean;
};

export function Btn({ variant = "default", size = "normal", block, className = "", ...rest }: BtnProps) {
  const cls = ["btn", variant !== "default" ? variant : "", size !== "normal" ? size : "",
    block ? "block" : "", className].filter(Boolean).join(" ");
  return <button className={cls} {...rest} />;
}

export function Eyebrow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`eyebrow ${className}`}>{children}</p>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>
    {isValidElement(children) ? cloneElement(children as ReactElement<{ id?: string }>, { id }) : children}</div>;
}

export function Modal({ title, eyebrow, onClose, footer, wide, children }: {
  title: string; eyebrow?: string; onClose: () => void; footer?: ReactNode;
  wide?: boolean; children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = dialogRef.current;
    const focusable = () => node ? [...node.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.getClientRects().length > 0) : [];
    (focusable()[0] ?? node)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, []);

  return (
    <div className="backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? "wide" : ""}`} ref={dialogRef} tabIndex={-1}
        role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>{eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}<h2 className="h2" style={{ marginTop: eyebrow ? 4 : 0 }}>{title}</h2></div>
          <Btn variant="ghost" size="icon" aria-label="关闭" onClick={onClose}>×</Btn>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Empty({ eyebrow, title, copy, action }: {
  eyebrow: string; title: string; copy: string; action?: ReactNode;
}) {
  return (
    <div className="empty">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="display">{title}</h1>
      <p className="lede">{copy}</p>
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function Skeleton() {
  return <div className="skeleton" aria-label="正在载入"><i /><i /><i /><i /></div>;
}

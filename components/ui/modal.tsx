"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";

import { buttonClasses, type ButtonSize, type ButtonVariant } from "@/components/ui/button";
import { cn } from "@/lib/cn";

interface ModalContextValue {
  close: () => void;
}

const ModalContext = createContext<ModalContextValue>({ close: () => {} });

/** Lets a form inside a modal close it once the action has succeeded. */
export function useModal(): ModalContextValue {
  return useContext(ModalContext);
}

/**
 * Built on the native dialog element, which brings focus trapping, Escape to
 * dismiss and inert background content without a third-party library.
 */
export function Modal({
  trigger,
  triggerVariant = "secondary",
  triggerSize = "sm",
  triggerClassName,
  title,
  description,
  children,
  width = "md",
}: {
  trigger: ReactNode;
  triggerVariant?: ButtonVariant;
  triggerSize?: ButtonSize;
  triggerClassName?: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  width?: "sm" | "md" | "lg";
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  const close = useCallback(() => {
    dialogRef.current?.close();
    setOpen(false);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const widths = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl" } as const;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={buttonClasses(triggerVariant, triggerSize, triggerClassName)}
      >
        {trigger}
      </button>

      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === dialogRef.current) close();
        }}
        aria-label={title}
        className={cn(
          "w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-0 text-ink shadow-overlay",
          "backdrop:bg-black/45 backdrop:backdrop-blur-[2px] open:animate-none",
          "fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 max-h-[calc(100vh-3rem)] overflow-y-auto",
          widths[width],
        )}
      >
        {open ? (
          <ModalContext.Provider value={{ close }}>
            <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-3.5">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-ink">{title}</h2>
                {description ? (
                  <p className="mt-0.5 text-[0.8125rem] text-ink-muted">{description}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className="-mr-1.5 -mt-1 rounded-md p-1.5 text-ink-subtle hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="px-5 py-4">{children}</div>
          </ModalContext.Provider>
        ) : null}
      </dialog>
    </>
  );
}

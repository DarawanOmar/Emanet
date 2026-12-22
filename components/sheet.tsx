"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Drawer } from "vaul";

/** Above this, the visual viewport is shorter because a keyboard is open. */
const KEYBOARD_MIN = 120;

/**
 * Keeps an open sheet sitting on top of the on-screen keyboard.
 *
 * iOS doesn't resize the page for the keyboard: it covers the bottom of the
 * layout viewport and also scrolls the visible part up (visualViewport
 * offsetTop) so the focused field shows. vaul's own repositioning ignores
 * that scroll, which left a keyboard-sized gap under the sheet. This lifts
 * the sheet by exactly the covered part and caps its height to what's
 * visible, so the field and the Save button stay on screen.
 */
function useKeyboardInset(
  open: boolean,
  contentRef: RefObject<HTMLDivElement | null>,
  scrollRef: RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!open || !viewport) return;
    let frame = 0;
    let keyboardWasOpen = false;

    // Scrolls the focused field into the sheet's visible area, without
    // scrolling the page itself.
    const revealFocused = () => {
      const scroller = scrollRef.current;
      const active = document.activeElement;
      if (!scroller || !(active instanceof HTMLElement) || !scroller.contains(active)) return;
      const box = scroller.getBoundingClientRect();
      const field = active.getBoundingClientRect();
      const gap = 16;
      if (field.bottom > box.bottom - gap) scroller.scrollTop += field.bottom - box.bottom + gap;
      else if (field.top < box.top + gap) scroller.scrollTop -= box.top + gap - field.top;
    };

    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const sheet = contentRef.current;
        if (!sheet) return;
        const covered = window.innerHeight - viewport.height - viewport.offsetTop;
        const keyboardOpen = window.innerHeight - viewport.height > KEYBOARD_MIN;
        sheet.style.setProperty("--kb-inset", `${Math.max(0, Math.round(covered))}px`);
        sheet.style.setProperty("--vv-height", `${Math.round(viewport.height)}px`);
        sheet.toggleAttribute("data-keyboard", keyboardOpen);
        if (keyboardOpen && !keyboardWasOpen) {
          // After the new size has been laid out.
          requestAnimationFrame(revealFocused);
        }
        keyboardWasOpen = keyboardOpen;
      });
    };

    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [open, contentRef, scrollRef]);
}

/**
 * Bottom sheet: follows the finger, flick down to dismiss, tap outside to
 * close. Used for every form and confirmation in the app.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  nested = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  /** Pinned under the scrolling content, e.g. a form's submit button. */
  footer?: ReactNode;
  /** Opened from inside another sheet: that one stays open underneath. */
  nested?: boolean;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useKeyboardInset(open, contentRef, scrollRef);
  const Root = nested ? Drawer.NestedRoot : Drawer.Root;

  return (
    // repositionInputs off: useKeyboardInset handles the keyboard instead.
    <Root open={open} onOpenChange={onOpenChange} repositionInputs={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <Drawer.Content
          ref={contentRef}
          className="group/sheet fixed inset-x-0 bottom-[var(--kb-inset,0px)] z-50 mx-auto flex max-h-[min(94dvh,calc(var(--vv-height,100dvh)-var(--safe-top)-0.75rem))] w-full max-w-xl flex-col rounded-t-[28px] bg-surface outline-none"
        >
          <div
            aria-hidden
            className="mx-auto mt-2.5 mb-1 h-1.5 w-10 shrink-0 rounded-full bg-line"
          />
          <div className="px-5 pt-2 pb-3">
            <Drawer.Title className="text-xl font-semibold tracking-tight">
              {title}
            </Drawer.Title>
            {description ? (
              <Drawer.Description className="mt-1 text-sm text-ink-2">
                {description}
              </Drawer.Description>
            ) : (
              <Drawer.Description className="sr-only">{title}</Drawer.Description>
            )}
          </div>
          <div
            ref={scrollRef}
            className={
              footer
                ? "no-scrollbar min-h-0 overflow-y-auto overscroll-contain px-5 pb-4"
                : "no-scrollbar min-h-0 overflow-y-auto overscroll-contain px-5 pb-[calc(1.25rem+var(--safe-bottom))] group-data-keyboard/sheet:pb-5"
            }
          >
            {children}
          </div>
          {footer && (
            // On the keyboard there is no home indicator to clear.
            <div className="shrink-0 space-y-3 border-t border-line px-5 pt-3 pb-[calc(1rem+var(--safe-bottom))] group-data-keyboard/sheet:pb-3">
              {footer}
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Root>
  );
}

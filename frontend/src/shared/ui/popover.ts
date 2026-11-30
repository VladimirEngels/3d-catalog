import "./compact-controls.css";

export function anchorPopover(trigger: HTMLElement, panel: HTMLElement, side: "left" | "below" = "below"): () => void {
  panel.setAttribute("popover", "auto");
  panel.classList.add("anchored-popover");
  trigger.setAttribute("aria-expanded", "false");
  document.body.append(panel);

  function position(): void {
    const anchor = trigger.getBoundingClientRect();
    if (!trigger.isConnected || !anchor.width || anchor.bottom < 0 || anchor.top > innerHeight) {
      panel.hidePopover();
      return;
    }
    const scale = Number(getComputedStyle(document.documentElement).getPropertyValue("--site-scale")) || 1;
    panel.style.maxWidth = `${(innerWidth - 16) / scale}px`;
    panel.style.maxHeight = `${(innerHeight - 16) / scale}px`;
    const { width, height } = panel.getBoundingClientRect();
    const left = side === "left" && anchor.left - width >= 16 ? anchor.left - width - 8 : anchor.right - width;
    const top = side === "left" ? anchor.top : anchor.bottom + 8;
    panel.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8)) / scale}px`;
    panel.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8)) / scale}px`;
  }

  trigger.addEventListener("click", () => {
    if (panel.matches(":popover-open")) panel.hidePopover();
    else { panel.showPopover({ source: trigger }); position(); }
  });
  panel.addEventListener("toggle", () => {
    const open = panel.matches(":popover-open");
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      position();
      window.addEventListener("resize", position);
      window.addEventListener("scroll", position, true);
    } else {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    }
  });
  return () => {
    window.removeEventListener("resize", position);
    window.removeEventListener("scroll", position, true);
    panel.remove();
  };
}

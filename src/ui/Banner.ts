import { escapeHtml } from "./dom";
import { stageElement } from "./Rotate";

/**
 * Small message box at the bottom of the screen, above everything else.
 * Used to show errors on phones, where there is no developer console.
 */
let box: HTMLElement | null = null;
let count = 0;

export function showBanner(text: string, kind: "error" | "info" = "info"): void {
  if (count >= 4) return;
  count++;
  if (!box) {
    box = document.createElement("div");
    box.className = "banner-box";
    stageElement().appendChild(box);
  }
  const item = document.createElement("div");
  item.className = `banner ${kind}`;
  item.innerHTML = `<span>${escapeHtml(text)}</span><button type="button" aria-label="Close">×</button>`;
  item.querySelector("button")!.addEventListener("click", () => {
    item.remove();
    count--;
  });
  box.appendChild(item);
  if (kind === "info") {
    setTimeout(() => {
      if (item.isConnected) {
        item.remove();
        count--;
      }
    }, 9000);
  }
}

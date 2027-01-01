import van from "vanjs-core";
import { createAppShell, type UIEventMap } from "./ui-shell.js";

/** Mount the five body-root components before the controller captures references. */
export function mountAppUI(events: UIEventMap): void {
  const mount = document.getElementById("appMount");
  const parent = mount?.parentElement;
  if (!mount || !parent) throw new Error("Luanti Architect app mount point is missing.");
  van.add(parent, ...createAppShell(events));
  mount.remove();
}

import { lazyComponent } from "../../lazy/lazy-component";
import { lazyModule } from "../../lazy/lazy-module";

// The window bar's menu opens on a click: it loads once the window is idle,
// so the first open doesn't wait, and the startup chunk carries none of it.
const moreMenuModule = lazyModule("more-menu", () => import("./MoreMenu"), {
  warm: true,
});

export const MoreMenu = lazyComponent(moreMenuModule, (m) => m.MoreMenu);

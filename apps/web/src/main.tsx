import "./lib/zodConfig";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { auth } from "./lib/auth";
import { listenForInstallPrompt } from "./lib/install";
import { registerPwa } from "./lib/pwa";
import { sync } from "./lib/sync";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

listenForInstallPrompt();
void auth.bootstrap();
sync.start();
registerPwa();

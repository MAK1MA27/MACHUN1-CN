import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WorkspaceApp } from "./components/WorkspaceApp";
import { isIosApp } from "./core/iosBridge";
import "./styles.css";
import "./mobile.css";
import "./workspace.css";

if (isIosApp()) document.documentElement.classList.add("machun-ios");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WorkspaceApp />
  </StrictMode>,
);

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// 只保留白色风格，不再提供明暗主题切换
createRoot(document.getElementById("root")!).render(
  <StrictMode><div className="swiss-root"><App /></div></StrictMode>,
);

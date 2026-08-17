import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { PasswordResetPage } from "./Auth";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {window.location.pathname === "/reset-password" ? <PasswordResetPage /> : <App />}
  </StrictMode>,
);

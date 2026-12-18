import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./style.css";
import { App } from "./App";
createRoot(document.getElementById("app")!).render(
  <QueryClientProvider client={new QueryClient()}>
    <App />
  </QueryClientProvider>,
);
if (import.meta.env.VITE_RELEASE_PROOF === "1") void import("./proof").then((m) => m.rehearse());

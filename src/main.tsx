import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./style.css";
import { App } from "./App";
// Everything runs on this computer. By default, queries and changes would wait while it is offline.
const local = { networkMode: "always" } as const;
const client = new QueryClient({ defaultOptions: { queries: local, mutations: local } });
createRoot(document.getElementById("app")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
if (import.meta.env.VITE_RELEASE_PROOF === "1") void import("./proof").then((m) => m.rehearse());

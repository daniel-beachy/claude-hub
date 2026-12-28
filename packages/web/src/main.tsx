import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { NotFound, Shell } from "./components/Shell.tsx";
import { ChatView } from "./pages/Chat.tsx";
import { Imports } from "./pages/Imports.tsx";
import { Insights } from "./pages/Insights.tsx";
import { Loops } from "./pages/Loops.tsx";
import { Search } from "./pages/Search.tsx";
import { Setup } from "./pages/Setup.tsx";
import "./index.css";

const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 15_000 } } });

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Shell>
          <Routes>
            <Route path="/" element={<Search />} />
            <Route path="/chat/:id" element={<ChatView />} />
            <Route path="/loops" element={<Loops />} />
            <Route path="/insights" element={<Insights />} />
            <Route path="/imports" element={<Imports />} />
            <Route path="/setup" element={<Setup />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Shell>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

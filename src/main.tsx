import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import "./index.css";
import { AuthProvider, useAuth } from "./lib/auth";
import { Shell } from "./components/shell";
import { Loading } from "./components/ui";
import Login from "./pages/Login";
import Pending from "./pages/Pending";
import SetPassword from "./pages/SetPassword";

const Today = lazy(() => import("./pages/Today"));
const Leads = lazy(() => import("./pages/Leads"));
const LeadProfile = lazy(() => import("./pages/LeadProfile"));
const Investments = lazy(() => import("./pages/Investments"));
const ImportPage = lazy(() => import("./pages/Import"));
const Team = lazy(() => import("./pages/Team"));
const Results = lazy(() => import("./pages/Results"));
const Enquiry = lazy(() => import("./pages/Enquiry"));

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: true } } });

function SignedIn() {
  const { session, me, ready, isManager } = useAuth();
  if (!ready) return <div className="grid min-h-dvh place-items-center"><Loading /></div>;
  if (!session) return <Login />;
  if (!me || !me.is_active) return <Pending />;
  if (me.must_change_password) return <SetPassword />;
  const home = me.role === "ops" ? <Navigate to="/investments" replace /> : <Today />;
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={home} />
          <Route path="leads" element={<Leads />} />
          <Route path="leads/:id" element={<LeadProfile />} />
          <Route path="investments" element={<Investments />} />
          {me.role !== "ops" && <Route path="results" element={<Results />} />}
          {isManager && <Route path="import" element={<ImportPage />} />}
          {isManager && <Route path="team" element={<Team />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <Routes>
          {/* Public: the enquiry form needs no sign-in. */}
          <Route path="/enquiry" element={<Suspense fallback={<Loading />}><Enquiry /></Suspense>} />
          <Route path="*" element={<AuthProvider><SignedIn /></AuthProvider>} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-center" richColors closeButton />
    </QueryClientProvider>
  </StrictMode>,
);

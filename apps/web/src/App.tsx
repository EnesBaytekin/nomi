import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { LoginPage } from "./features/auth/LoginPage";
import { EntryScreen } from "./features/entry/EntryScreen";
import { legacyHistoryPath } from "./features/history/filters";
import { Shell } from "./features/shell/Shell";
import { useAuthState } from "./lib/hooks";
import { queryClient } from "./lib/queryClient";
import Settings from "./routes/Settings";
import { Spinner } from "./ui";

const Stats = lazy(() => import("./routes/Stats"));
const History = lazy(() => import("./routes/History"));

/** The old "Harcamalar" tab moved to /gecmis; its bookmarks keep their filters. */
function StatsRoute() {
  const { search } = useLocation();
  const legacy = legacyHistoryPath(search);
  if (legacy) return <Navigate to={legacy} replace />;
  return <Stats />;
}

function Authed() {
  const { status, user } = useAuthState();
  if (status === "loading") {
    return (
      <div className="flex h-dvh items-center justify-center">
        <Spinner label="Açılıyor" />
      </div>
    );
  }
  if (status === "anon" || !user) return <Navigate to="/giris" replace />;
  return (
    <Routes>
      <Route element={<Shell user={user} />}>
        <Route index element={<EntryScreen user={user} />} />
        <Route
          path="gecmis"
          element={
            <Suspense fallback={<Spinner />}>
              <History />
            </Suspense>
          }
        />
        <Route
          path="istatistik"
          element={
            <Suspense fallback={<Spinner />}>
              <StatsRoute />
            </Suspense>
          }
        />
        <Route path="ayarlar" element={<Settings user={user} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/giris" element={<LoginPage />} />
          <Route path="/*" element={<Authed />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

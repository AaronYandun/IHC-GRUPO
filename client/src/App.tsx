import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AdminLayout } from "./AdminLayout";
import { api, type SessionUser } from "./api";
import { CodesPage } from "./CodesPage";
import { DashboardPage } from "./DashboardPage";
import { EventFormPage } from "./EventFormPage";
import { EventsPage } from "./EventsPage";
import { GuestFormPage } from "./GuestFormPage";
import { GuestsPage } from "./GuestsPage";
import { HistoryPage } from "./HistoryPage";
import { ImportPage } from "./ImportPage";
import { LoginForm } from "./LoginForm";
import { PrintPage } from "./PrintPage";
import { ReportsPage } from "./ReportsPage";
import { ScanPage } from "./ScanPage";
import { StaffHome } from "./StaffHome";
import { TourProvider } from "./tour/Tour";
import { UsersPage } from "./UsersPage";

type AuthState = { status: "loading" } | { status: "anonymous"; notice?: string } | { status: "authenticated"; user: SessionUser };

export function App() {
  const [auth, setAuth] = useState<AuthState>({ status: "loading" });

  // Al abrir la app se consulta si ya hay una sesión vigente (cookie)
  useEffect(() => {
    let active = true;
    api<{ user: SessionUser }>("/auth/me")
      .then(({ user }) => active && setAuth({ status: "authenticated", user }))
      // 401 es lo normal sin sesión; ante cualquier otro error también se muestra el login
      .catch(() => active && setAuth({ status: "anonymous" }));
    return () => {
      active = false;
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch {
      /* si no hay red igualmente se vuelve al login; la sesión caduca sola */
    }
    setAuth({ status: "anonymous" });
  }, []);

  const sessionExpired = useCallback(
    () => setAuth({ status: "anonymous", notice: "Tu sesión expiró. Inicia sesión de nuevo." }),
    [],
  );

  // El tutorial envuelve todas las pantallas para seguir activo al cambiar de perfil
  return (
    <TourProvider user={auth.status === "authenticated" ? auth.user : null} ready={auth.status !== "loading"}>
      {screen()}
    </TourProvider>
  );

  function screen() {
    if (auth.status === "loading") {
      return (
        <main className="app">
          <p role="status">Cargando…</p>
        </main>
      );
    }

    if (auth.status === "anonymous") {
      return <LoginForm notice={auth.notice} onLogin={(user) => setAuth({ status: "authenticated", user })} />;
    }

    // Cada rol ve solo sus pantallas. El servidor vuelve a validar el rol en cada petición.
    if (auth.user.role === "STAFF") {
      return <StaffHome user={auth.user} onLogout={logout} onSessionExpired={sessionExpired} />;
    }

    return (
      <Routes>
        <Route element={<AdminLayout user={auth.user} onLogout={logout} />}>
          <Route path="/eventos" element={<EventsPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/nuevo" element={<EventFormPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/editar" element={<EventFormPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/importar" element={<ImportPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/codigos" element={<CodesPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/invitados" element={<GuestsPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/invitados/nuevo" element={<GuestFormPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/invitados/:guestId/editar" element={<GuestFormPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/imprimir" element={<PrintPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/panel" element={<DashboardPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/historial" element={<HistoryPage onSessionExpired={sessionExpired} />} />
          <Route path="/eventos/:id/reportes" element={<ReportsPage onSessionExpired={sessionExpired} />} />
          <Route path="/escanear" element={<ScanPage onSessionExpired={sessionExpired} />} />
          <Route path="/usuarios" element={<UsersPage onSessionExpired={sessionExpired} />} />
          <Route path="*" element={<Navigate to="/eventos" replace />} />
        </Route>
      </Routes>
    );
  }
}

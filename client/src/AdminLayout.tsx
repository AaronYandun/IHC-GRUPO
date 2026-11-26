import { NavLink, Outlet } from "react-router-dom";
import type { SessionUser } from "./api";
import { Header } from "./Header";

interface Props {
  user: SessionUser;
  onLogout: () => void;
}

/** Marco de todas las pantallas del administrador: barra superior con navegación. */
export function AdminLayout({ user, onLogout }: Props) {
  return (
    <>
      <Header
        user={user}
        onLogout={onLogout}
        nav={
          <nav className="nav" aria-label="Secciones">
            <NavLink to="/eventos">Eventos</NavLink>
            <NavLink to="/escanear">Escanear</NavLink>
            <NavLink to="/usuarios">Usuarios</NavLink>
          </nav>
        }
      />
      <main className="app">
        <Outlet />
      </main>
    </>
  );
}

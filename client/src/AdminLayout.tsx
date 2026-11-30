import { NavLink, Outlet } from "react-router-dom";
import type { SessionUser } from "./api";
import { Header } from "./Header";
import { Icon } from "./Icon";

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
            <NavLink to="/eventos">
              <Icon name="calendar" />
              Eventos
            </NavLink>
            <NavLink to="/escanear">
              <Icon name="scan" />
              Escanear
            </NavLink>
            <NavLink to="/usuarios">
              <Icon name="users" />
              Usuarios
            </NavLink>
          </nav>
        }
      />
      <main className="app">
        <Outlet />
      </main>
    </>
  );
}

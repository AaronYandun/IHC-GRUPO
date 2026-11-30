import type { ReactNode } from "react";
import type { SessionUser } from "./api";
import { BrandMark } from "./Icon";

interface Props {
  user: SessionUser;
  onLogout: () => void;
  /** Enlaces de navegación (solo el administrador los tiene). */
  nav?: ReactNode;
}

const ROLE_LABEL = { ADMIN: "Administrador", STAFF: "Staff" } as const;

export function Header({ user, onLogout, nav }: Props) {
  return (
    <header className="topbar">
      <div className="topbar__row">
        <div className="topbar__id">
          <BrandMark />
          <div>
            <strong>{user.username}</strong>
            <span className="topbar__role">{ROLE_LABEL[user.role]}</span>
          </div>
        </div>
        <button type="button" className="btn btn--secondary" onClick={onLogout}>
          Cerrar sesión
        </button>
      </div>
      {nav}
    </header>
  );
}

import type { ReactNode } from "react";
import type { SessionUser } from "./api";
import { BrandMark, Icon } from "./Icon";
import { useTour } from "./tour/context";

interface Props {
  user: SessionUser;
  onLogout: () => void;
  /** Enlaces de navegación (solo el administrador los tiene). */
  nav?: ReactNode;
}

const ROLE_LABEL = { ADMIN: "Administrador", STAFF: "Staff" } as const;

export function Header({ user, onLogout, nav }: Props) {
  const tour = useTour();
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
        <div className="topbar__tools">
          {tour && (
            <button type="button" className="btn btn--secondary" onClick={tour.open}>
              <Icon name="help" />
              <span className="topbar__tour-text">Tutorial</span>
            </button>
          )}
          <button type="button" className="btn btn--secondary" onClick={onLogout} data-tour="logout">
            Cerrar sesión
          </button>
        </div>
      </div>
      {nav}
    </header>
  );
}

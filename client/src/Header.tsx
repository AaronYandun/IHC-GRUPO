import type { SessionUser } from "./api";

interface Props {
  user: SessionUser;
  onLogout: () => void;
}

const ROLE_LABEL = { ADMIN: "Administrador", STAFF: "Staff" } as const;

export function Header({ user, onLogout }: Props) {
  return (
    <header className="topbar">
      <div>
        <strong>{user.username}</strong>
        <span className="topbar__role">{ROLE_LABEL[user.role]}</span>
      </div>
      <button type="button" className="btn btn--secondary" onClick={onLogout}>
        Cerrar sesión
      </button>
    </header>
  );
}

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, type ManagedUser, type SessionUser } from "./api";
import { Header } from "./Header";

interface Props {
  user: SessionUser;
  onLogout: () => void;
  /** La API respondió 401: la sesión ya no es válida. */
  onSessionExpired: () => void;
}

export function AdminHome({ user, onLogout, onSessionExpired }: Props) {
  return (
    <>
      <Header user={user} onLogout={onLogout} />
      <main className="app">
        <h1>Panel del administrador</h1>
        <UsersPanel onSessionExpired={onSessionExpired} />
      </main>
    </>
  );
}

function UsersPanel({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [users, setUsers] = useState<ManagedUser[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const handle = useCallback(
    (err: unknown): string => {
      if (err instanceof ApiError && err.status === 401) {
        onSessionExpired();
        return "";
      }
      return err instanceof ApiError ? err.message : "Ocurrió un error inesperado. Intenta de nuevo.";
    },
    [onSessionExpired],
  );

  const load = useCallback(async () => {
    try {
      const { users } = await api<{ users: ManagedUser[] }>("/users");
      setUsers(users);
      setLoadError(null);
    } catch (err) {
      setLoadError(handle(err));
    }
  }, [handle]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section aria-labelledby="users-title">
      <h2 id="users-title">Usuarios</h2>
      <CreateStaffForm onCreated={load} handle={handle} />

      {loadError && (
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {loadError}
        </p>
      )}
      {!users && !loadError && <p>Cargando usuarios…</p>}
      {users && <UserList users={users} onChanged={load} handle={handle} />}
    </section>
  );
}

function CreateStaffForm({ onCreated, handle }: { onCreated: () => Promise<void>; handle: (e: unknown) => string }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setOk(null);
    setBusy(true);
    try {
      const { user } = await api<{ user: ManagedUser }>("/users", { method: "POST", body: { username, password } });
      setOk(`Se creó el usuario Staff "${user.username}".`);
      setUsername("");
      setPassword("");
      await onCreated();
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form card" noValidate aria-labelledby="create-title">
      <h3 id="create-title">Crear usuario Staff</h3>
      <label htmlFor="new-username">Usuario</label>
      <input
        id="new-username"
        type="text"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        aria-describedby="new-username-help"
      />
      <small id="new-username-help">De 3 a 32 caracteres: letras, números, punto, guion o guion bajo.</small>

      <label htmlFor="new-password">Contraseña</label>
      <input
        id="new-password"
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-describedby="new-password-help"
      />
      <small id="new-password-help">Mínimo 8 caracteres.</small>

      {error && (
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
      )}
      {ok && (
        <p className="alert alert--ok" role="status">
          <span aria-hidden="true">✔</span> {ok}
        </p>
      )}
      <button type="submit" className="btn btn--primary" disabled={busy}>
        {busy ? "Creando…" : "Crear usuario"}
      </button>
    </form>
  );
}

function UserList({
  users,
  onChanged,
  handle,
}: {
  users: ManagedUser[];
  onChanged: () => Promise<void>;
  handle: (e: unknown) => string;
}) {
  const [error, setError] = useState<string | null>(null);

  async function setActive(u: ManagedUser, active: boolean) {
    setError(null);
    try {
      await api(`/users/${u.id}`, { method: "PATCH", body: { active } });
      await onChanged();
    } catch (err) {
      setError(handle(err) || null);
    }
  }

  return (
    <>
      {error && (
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
      )}
      <ul className="user-list">
        {users.map((u) => (
          <li key={u.id} className="card user">
            <div>
              <strong>{u.username}</strong>
              <div className="user__meta">
                {u.role === "ADMIN" ? "Administrador" : "Staff"} ·{" "}
                <span className={u.active ? "tag tag--ok" : "tag tag--off"}>
                  {u.active ? "✔ Activo" : "✖ Inactivo"}
                </span>
              </div>
            </div>
            {u.role === "STAFF" && (
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => setActive(u, !u.active)}
                aria-label={`${u.active ? "Desactivar" : "Activar"} a ${u.username}`}
              >
                {u.active ? "Desactivar" : "Activar"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

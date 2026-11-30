import { useState, type FormEvent } from "react";
import { api, ApiError, type SessionUser } from "./api";
import { ConnectionStatus } from "./ConnectionStatus";
import { BrandMark, Icon } from "./Icon";
import { useTour } from "./tour/context";

interface Props {
  /** Aviso previo, por ejemplo "tu sesión expiró". */
  notice?: string;
  onLogin: (user: SessionUser) => void;
}

export function LoginForm({ notice, onLogin }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tour = useTour();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const { user } = await api<{ user: SessionUser }>("/auth/login", { method: "POST", body: { username, password } });
      onLogin(user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Ocurrió un error inesperado. Intenta de nuevo.");
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <main className="app app--auth">
      <div className="auth__head">
        <BrandMark />
        <h1>QR Eventos</h1>
        <p className="subtitle">Control de acceso e invitados</p>
      </div>

      {notice && (
        <p className="alert alert--warn" role="status">
          <span aria-hidden="true">!</span> {notice}
        </p>
      )}

      <form onSubmit={submit} className="form card" noValidate>
        <h2>Iniciar sesión</h2>
        <p className="subtitle">Ingresa con tu cuenta de administrador o Staff</p>
        <label htmlFor="username">Usuario</label>
        <input
          id="username"
          name="username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />

        <label htmlFor="password">Contraseña</label>
        <input
          id="password"
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        <label className="check">
          <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
          Mostrar contraseña
        </label>

        {error && (
          <p className="alert alert--error" role="alert">
            <span aria-hidden="true">✖</span> {error}
          </p>
        )}

        <button type="submit" className="btn btn--primary" disabled={busy}>
          <Icon name="login" />
          {busy ? "Ingresando…" : "Ingresar"}
        </button>
      </form>

      {tour && (
        <p className="auth__tour">
          <button type="button" className="btn btn--secondary" onClick={tour.open}>
            <Icon name="help" />
            Ver tutorial
          </button>
        </p>
      )}

      <ConnectionStatus />
    </main>
  );
}

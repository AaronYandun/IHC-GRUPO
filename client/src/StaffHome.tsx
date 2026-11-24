import type { SessionUser } from "./api";
import { Header } from "./Header";

interface Props {
  user: SessionUser;
  onLogout: () => void;
}

/** Pantalla del Staff: solo verificación. El escaneo real llega en la Fase 7. */
export function StaffHome({ user, onLogout }: Props) {
  return (
    <>
      <Header user={user} onLogout={onLogout} />
      <main className="app">
        <h1>Verificación de ingreso</h1>
        <p className="alert alert--info" role="status">
          <span aria-hidden="true">i</span> El escaneo de códigos QR estará disponible próximamente.
        </p>
      </main>
    </>
  );
}

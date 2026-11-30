import type { SessionUser } from "./api";
import { Header } from "./Header";
import { ScanPage } from "./ScanPage";

interface Props {
  user: SessionUser;
  onLogout: () => void;
  onSessionExpired: () => void;
}

/** Pantalla del Staff: solo la verificación de ingreso. */
export function StaffHome({ user, onLogout, onSessionExpired }: Props) {
  return (
    <>
      <Header user={user} onLogout={onLogout} />
      <main className="app app--staff">
        <ScanPage onSessionExpired={onSessionExpired} />
      </main>
    </>
  );
}

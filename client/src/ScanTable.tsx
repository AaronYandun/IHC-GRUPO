import type { ReactNode } from "react";
import type { ScanRecord, ScanResultKind } from "./api";
import { formatDateTime } from "./format";

/** Nombre e icono de cada resultado: nunca depende solo del color. */
export const RESULT_TEXT: Record<ScanResultKind, string> = {
  VALID: "✔ Ingreso permitido",
  NO_PASSES: "✖ Pases agotados",
  NOT_FOUND: "✖ Código inexistente",
  INVALID: "✖ QR no válido",
  WRONG_EVENT: "✖ Otro evento",
  REVOKED: "✖ Código revocado",
  DUPLICATE: "! Ya escaneado",
};

export function ScanTable({ scans, action }: { scans: ScanRecord[]; action?: (s: ScanRecord) => ReactNode }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Fecha y hora</th>
            <th scope="col">Resultado</th>
            <th scope="col">Invitado</th>
            <th scope="col">Código</th>
            <th scope="col">Personas</th>
            <th scope="col">Staff</th>
            {action && <th scope="col">Acción</th>}
          </tr>
        </thead>
        <tbody>
          {scans.map((s) => (
            <tr key={s.id}>
              <td>{formatDateTime(s.createdAt)}</td>
              <td>{s.revertedAt ? `↩ Revertido por ${s.revertedBy} (${formatDateTime(s.revertedAt)}): ${s.revertReason}` : RESULT_TEXT[s.result]}</td>
              <td>{s.guestName ?? "—"}</td>
              <td>{s.code}</td>
              <td>{s.persons}</td>
              <td>{s.staff}</td>
              {action && <td>{action(s)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

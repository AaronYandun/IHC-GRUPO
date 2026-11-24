import { useEffect, useState } from "react";

type ApiState = "checking" | "ok" | "degraded" | "down";

interface Health {
  status: string;
  database: string;
}

/** Consulta el estado de la API. Devuelve "down" si no hay respuesta. */
export async function fetchApiState(fetcher: typeof fetch = fetch): Promise<ApiState> {
  try {
    const res = await fetcher("/api/health");
    const body = (await res.json()) as Health;
    if (res.ok && body.status === "ok") return "ok";
    return "degraded";
  } catch {
    return "down";
  }
}

// Texto + icono + color: el estado nunca depende solo del color
const MESSAGES: Record<ApiState, { icon: string; text: string }> = {
  checking: { icon: "…", text: "Comprobando conexión con el servidor" },
  ok: { icon: "✔", text: "Servidor y base de datos funcionando" },
  degraded: { icon: "!", text: "El servidor responde, pero la base de datos no está disponible" },
  down: { icon: "✖", text: "No hay conexión con el servidor" },
};

export function App() {
  const [state, setState] = useState<ApiState>("checking");

  useEffect(() => {
    let active = true;
    fetchApiState().then((s) => active && setState(s));
    return () => {
      active = false;
    };
  }, []);

  const { icon, text } = MESSAGES[state];

  return (
    <main className="app">
      <h1>QR Eventos</h1>
      <p className="subtitle">Generación y validación de códigos QR para eventos</p>
      <div className={`status status--${state}`} role="status" aria-live="polite">
        <span className="status__icon" aria-hidden="true">
          {icon}
        </span>
        <span className="status__text">{text}</span>
      </div>
    </main>
  );
}

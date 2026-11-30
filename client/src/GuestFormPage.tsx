import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type EventItem, type GuestItem } from "./api";
import { useErrorHandler } from "./hooks";

interface Props {
  onSessionExpired: () => void;
}

/** Agregar (/invitados/nuevo) o editar (/invitados/:guestId/editar) un invitado (HU-07). */
export function GuestFormPage({ onSessionExpired }: Props) {
  const { id, guestId } = useParams();
  const editing = guestId !== undefined;
  const navigate = useNavigate();
  const handle = useErrorHandler(onSessionExpired);
  const listPath = `/eventos/${id}/invitados`;

  const [event, setEvent] = useState<EventItem | null>(null);
  const [guest, setGuest] = useState<GuestItem | null>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [passes, setPasses] = useState("1");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ event: EventItem }>(`/events/${id}`),
      editing ? api<{ guest: GuestItem }>(`/guests/${guestId}`) : Promise.resolve(null),
    ])
      .then(([e, g]) => {
        if (!active) return;
        // El invitado debe pertenecer a este evento
        if (g && g.guest.eventId !== e.event.id) {
          setLoadError("Este invitado no pertenece a este evento.");
          return;
        }
        setEvent(e.event);
        if (g) {
          setGuest(g.guest);
          setFirstName(g.guest.firstName);
          setLastName(g.guest.lastName);
          setEmail(g.guest.email ?? "");
          setPhone(g.guest.phone ?? "");
          setPasses(String(g.guest.totalPasses));
        }
      })
      .catch((err) => active && setLoadError(handle(err) || null));
    return () => {
      active = false;
    };
  }, [id, guestId, editing, handle]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!/^\d+$/.test(passes.trim())) {
      setError("Ingresa el número de pases como un número entero (ejemplo: 1, 2, 3).");
      return;
    }
    setBusy(true);
    const body = { firstName, lastName, email, phone, passes: Number(passes) };
    try {
      if (editing) {
        await api(`/guests/${guestId}`, { method: "PATCH", body });
        navigate(listPath, { state: { notice: "Cambios guardados." } });
      } else {
        const { guest } = await api<{ guest: GuestItem }>(`/events/${id}/guests`, { method: "POST", body });
        navigate(listPath, {
          state: { notice: `Se agregó a ${guest.firstName} ${guest.lastName}. Su código es ${guest.code}. Genera su QR en «Códigos y QR».` },
        });
      }
    } catch (err) {
      setError(handle(err) || null);
      setBusy(false);
    }
  }

  const title = editing ? "Editar invitado" : "Agregar invitado";
  const back = (
    <Link to={listPath} className="btn btn--secondary">
      Volver a invitados
    </Link>
  );

  if (loadError) {
    return (
      <>
        <h1>{title}</h1>
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {loadError}
        </p>
        {back}
      </>
    );
  }
  if (!event || (editing && !guest)) return <p>Cargando…</p>;

  if (event.status === "ARCHIVED") {
    return (
      <>
        <h1>{title}</h1>
        <p className="alert alert--warn" role="status">
          <span aria-hidden="true">!</span> Este evento está archivado. Restáuralo para modificar sus invitados.
        </p>
        {back}
      </>
    );
  }

  const used = guest ? guest.totalPasses - guest.remainingPasses : 0;

  return (
    <>
      <h1>{title}</h1>
      <p className="subtitle">Evento: {event.name}</p>
      {guest?.code && (
        <p>
          Código: <span className="code">{guest.code}</span> <span className="muted">(no cambia)</span>
        </p>
      )}

      <form onSubmit={submit} className="form" noValidate>
        <label htmlFor="guest-first">Nombres</label>
        <input id="guest-first" type="text" value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={80} autoComplete="off" />

        <label htmlFor="guest-last">Apellidos</label>
        <input id="guest-last" type="text" value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={80} autoComplete="off" />

        <label htmlFor="guest-email">Correo (opcional)</label>
        <input id="guest-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="off" />

        <label htmlFor="guest-phone">Teléfono (opcional)</label>
        <input id="guest-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} autoComplete="off" />

        <label htmlFor="guest-passes">Número de pases</label>
        <input
          id="guest-passes"
          type="text"
          inputMode="numeric"
          value={passes}
          onChange={(e) => setPasses(e.target.value)}
          maxLength={3}
          aria-describedby="guest-passes-help"
        />
        <small id="guest-passes-help">
          Cuántas personas pueden ingresar con este código (1 a 100).
          {used > 0 && ` Ya usó ${used}: el total no puede ser menor.`}
        </small>

        {error && (
          <p className="alert alert--error" role="alert">
            <span aria-hidden="true">✖</span> {error}
          </p>
        )}

        <div className="form__actions">
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? "Guardando…" : editing ? "Guardar cambios" : "Agregar invitado"}
          </button>
          <Link to={listPath} className="btn btn--secondary">
            Cancelar
          </Link>
        </div>
      </form>
    </>
  );
}

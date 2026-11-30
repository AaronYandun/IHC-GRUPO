import { configure } from "@testing-library/react";
import { beforeEach } from "vitest";

// El aviso de bienvenida del tutorial no debe aparecer en las demás pruebas
beforeEach(() => localStorage.setItem("qr.tour.seen", "1"));

// Las búsquedas asíncronas (findBy, waitFor) esperan hasta 10 s en vez de 1 s:
// en un equipo ocupado o lento 1 s no alcanza.
// Solo cambia cuánto se espera si algo tarda; si todo va bien, no añade tiempo.
configure({ asyncUtilTimeout: 10_000 });

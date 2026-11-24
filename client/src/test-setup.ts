import { configure } from "@testing-library/react";

// Las búsquedas asíncronas (findBy, waitFor) esperan hasta 4 s en vez de 1 s:
// en un equipo ocupado (por ejemplo, mientras corren otras pruebas) 1 s no alcanza.
// Solo cambia cuánto se espera si algo tarda; si todo va bien, no añade tiempo.
configure({ asyncUtilTimeout: 4000 });

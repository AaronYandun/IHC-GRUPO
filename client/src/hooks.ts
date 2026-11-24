import { useCallback } from "react";
import { ApiError } from "./api";

/**
 * Convierte un error de la API en un mensaje para el usuario.
 * Si es 401 (sesión vencida) avisa a la app y devuelve "" para no mostrar otro mensaje.
 */
export function useErrorHandler(onSessionExpired: () => void) {
  return useCallback(
    (err: unknown): string => {
      if (err instanceof ApiError && err.status === 401) {
        onSessionExpired();
        return "";
      }
      return err instanceof ApiError ? err.message : "Ocurrió un error inesperado. Intenta de nuevo.";
    },
    [onSessionExpired],
  );
}

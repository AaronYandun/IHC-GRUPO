import { createContext, useContext } from "react";

export interface TourApi {
  /** Abre el tutorial donde se quedó. */
  open: () => void;
}

export const TourContext = createContext<TourApi | null>(null);
export const useTour = () => useContext(TourContext);

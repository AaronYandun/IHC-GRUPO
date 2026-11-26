import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";
import { useEffect, useId, useRef } from "react";

export type CameraErrorKind = "denied" | "notfound" | "busy" | "insecure" | "other";

interface Props {
  /** Se llama con el texto de cada QR leído (puede repetirse mientras el QR siga frente a la cámara). */
  onCode: (text: string) => void;
  onError: (kind: CameraErrorKind) => void;
}

/** Traduce el error del navegador al motivo que se le explica a la persona. */
export function classifyCameraError(err: unknown): CameraErrorKind {
  const text = `${(err as { name?: string })?.name ?? ""} ${(err as { message?: string })?.message ?? err}`;
  if (/NotAllowed|PermissionDenied|Permission denied/i.test(text)) return "denied";
  if (/NotFound|DevicesNotFound|Requested device not found/i.test(text)) return "notfound";
  if (/NotReadable|TrackStart|could not start video source/i.test(text)) return "busy";
  return "other";
}

/** Cámara que lee códigos QR (html5-qrcode). Pide permiso al montarse y se apaga al desmontarse. */
export function QrScanner({ onCode, onError }: Props) {
  const elementId = `qr-reader-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  // Se guardan en referencias para no reiniciar la cámara cada vez que cambian
  const onCodeRef = useRef(onCode);
  const onErrorRef = useRef(onError);
  onCodeRef.current = onCode;
  onErrorRef.current = onError;

  useEffect(() => {
    // Los navegadores solo dan la cámara en HTTPS o en localhost
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      onErrorRef.current("insecure");
      return;
    }

    let cancelled = false;
    const scanner = new Html5Qrcode(elementId, {
      formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
      useBarCodeDetectorIfSupported: true, // detector nativo: más rápido donde existe
      verbose: false,
    });

    const starting = scanner
      .start(
        { facingMode: "environment" }, // cámara trasera
        {
          fps: 10,
          qrbox: (width, height) => {
            const side = Math.floor(Math.min(width, height) * 0.75);
            return { width: side, height: side };
          },
        },
        (text) => onCodeRef.current(text),
        () => {
          /* cada cuadro sin QR llega aquí: se ignora */
        },
      )
      .catch((err: unknown) => {
        if (!cancelled) onErrorRef.current(classifyCameraError(err));
        throw err;
      });

    starting.catch(() => {}); // el error ya se informó arriba; así no queda "sin atender"

    return () => {
      cancelled = true;
      // Se espera a que termine de arrancar antes de apagarla (evita errores al desmontar rápido)
      starting
        .then(() => (scanner.isScanning ? scanner.stop() : undefined))
        .then(() => scanner.clear())
        .catch(() => {});
    };
  }, [elementId]);

  return <div id={elementId} className="camera" aria-label="Vista de la cámara" />;
}

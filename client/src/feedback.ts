export type Tone = "ok" | "warn" | "bad";

// Patrones de vibración en milisegundos (vibra, pausa, vibra...)
const VIBRATION: Record<Tone, number[]> = { ok: [120], warn: [150, 80, 150], bad: [350, 120, 350] };

// Tonos: frecuencia, duración (s) y forma de onda por cada pitido
const BEEPS: Record<Tone, { freq: number; seconds: number; wave: OscillatorType }[]> = {
  ok: [{ freq: 880, seconds: 0.15, wave: "sine" }],
  warn: [
    { freq: 520, seconds: 0.12, wave: "square" },
    { freq: 520, seconds: 0.12, wave: "square" },
  ],
  bad: [{ freq: 200, seconds: 0.45, wave: "sawtooth" }],
};

let audio: AudioContext | null = null;

function beep(tone: Tone) {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  audio ??= new Ctx();
  let start = audio.currentTime;
  for (const b of BEEPS[tone]) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = b.wave;
    osc.frequency.value = b.freq;
    gain.gain.value = 0.2;
    osc.connect(gain).connect(audio.destination);
    osc.start(start);
    osc.stop(start + b.seconds);
    start += b.seconds + 0.08;
  }
}

/**
 * Sonido y vibración opcionales al mostrar un resultado (HU-17).
 * Es un refuerzo: el resultado siempre se muestra también con color, icono y texto.
 */
export function signal(tone: Tone, enabled: boolean): void {
  if (!enabled) return;
  try {
    navigator.vibrate?.(VIBRATION[tone]); // no existe en iPhone; se ignora
  } catch {
    /* sin vibración */
  }
  try {
    beep(tone);
  } catch {
    /* el navegador puede bloquear el audio hasta que el usuario toque la pantalla */
  }
}

/** Lee una preferencia guardada en el dispositivo; tolera que el almacenamiento no esté disponible. */
export function loadPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePref(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* sin almacenamiento */
  }
}

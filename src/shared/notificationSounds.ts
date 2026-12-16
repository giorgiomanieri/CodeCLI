import { readUserPreference, writeUserPreference } from '@/shared/userSettings';
import { isNotificationSoundEnabled } from '@/shared/utils';

// The sounds of the notifications and their player. Apart from utils.ts, which cannot
// import the user preferences without an import cycle.

/** One note: its pitch in Hz, when it starts and how long it lasts in seconds, and its loudest point. */
type Note = { frequency: number; at: number; duration: number; volume: number; wave?: OscillatorType };

/**
 * The sounds to choose from, in the order of the settings. Synthesized, so they need no files.
 * Sharper waves sound louder: their volumes are lower to match.
 */
const NOTIFICATION_SOUNDS = {
  chime: [
    { frequency: 740, at: 0, duration: 0.12, volume: 0.075 },
    { frequency: 988, at: 0.11, duration: 0.16, volume: 0.06 },
  ],
  bell: [
    { frequency: 880, at: 0, duration: 0.9, volume: 0.07 },
    { frequency: 1760, at: 0, duration: 0.5, volume: 0.025 },
    { frequency: 2640, at: 0, duration: 0.25, volume: 0.012 },
  ],
  marimba: [
    { frequency: 523, at: 0, duration: 0.18, volume: 0.09, wave: 'triangle' },
    { frequency: 659, at: 0.12, duration: 0.18, volume: 0.09, wave: 'triangle' },
    { frequency: 784, at: 0.24, duration: 0.28, volume: 0.09, wave: 'triangle' },
  ],
  crystal: [
    { frequency: 1568, at: 0, duration: 0.3, volume: 0.04 },
    { frequency: 2093, at: 0.08, duration: 0.35, volume: 0.035 },
    { frequency: 2637, at: 0.16, duration: 0.45, volume: 0.03 },
  ],
  drop: [
    { frequency: 1175, at: 0, duration: 0.07, volume: 0.08 },
    { frequency: 587, at: 0.06, duration: 0.14, volume: 0.08 },
  ],
  digital: [
    { frequency: 1046, at: 0, duration: 0.07, volume: 0.025, wave: 'square' },
    { frequency: 1046, at: 0.13, duration: 0.07, volume: 0.025, wave: 'square' },
  ],
  fanfare: [
    { frequency: 523, at: 0, duration: 0.12, volume: 0.06, wave: 'triangle' },
    { frequency: 523, at: 0.13, duration: 0.1, volume: 0.06, wave: 'triangle' },
    { frequency: 784, at: 0.25, duration: 0.14, volume: 0.07, wave: 'triangle' },
    { frequency: 1046, at: 0.4, duration: 0.4, volume: 0.07, wave: 'triangle' },
  ],
  soft: [
    { frequency: 392, at: 0, duration: 0.5, volume: 0.08 },
    { frequency: 494, at: 0.2, duration: 0.6, volume: 0.06 },
  ],
} satisfies Record<string, Note[]>;

export type NotificationSound = keyof typeof NOTIFICATION_SOUNDS;

/** The names of the sounds; the notification settings list them. */
export const NOTIFICATION_SOUND_IDS = Object.keys(NOTIFICATION_SOUNDS) as NotificationSound[];

/** The sound the user chose, on any of their devices; the two-tone chime until then. */
export const readNotificationSound = (): NotificationSound => {
  const stored = readUserPreference<unknown>('notificationSound', null);
  return NOTIFICATION_SOUND_IDS.find((id) => id === stored) ?? 'chime';
};

/** Stores the choice made in the notification settings. */
export const writeNotificationSound = (sound: NotificationSound): void => writeUserPreference('notificationSound', sound);

/** How long the chosen sound lasts, for a spoken name to follow it instead of overlapping it. */
export const getNotificationSoundDurationMs = (): number =>
  Math.max(...NOTIFICATION_SOUNDS[readNotificationSound()].map(({ at, duration }) => at + duration)) * 1000;

/** The browser's AudioContext constructor, including the webkit-prefixed fallback; undefined outside a browser. */
const AudioContextConstructor =
  typeof window !== 'undefined'
    ? window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    : undefined;

/** Lazily created and reused, because browsers cap how many AudioContexts a page may open. */
let audioContext: AudioContext | null = null;

/** Returns the shared AudioContext, creating it on first use. Private to the sound helpers. */
const getAudioContext = (): AudioContext | null => {
  if (!AudioContextConstructor) {
    return null;
  }

  if (!audioContext) {
    audioContext = new AudioContextConstructor();
  }

  return audioContext;
};

/** Schedules one synthesized note on the shared context. Private to `playNotificationSound`. */
const playTone = (
  context: AudioContext,
  { frequency, at, duration, volume, wave = 'sine' }: Note,
  now: number,
): void => {
  const startsAt = now + at;
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  oscillator.type = wave;
  oscillator.frequency.setValueAtTime(frequency, startsAt);

  // Shape the volume so the synthesized tone starts and stops cleanly.
  gain.gain.setValueAtTime(0.0001, startsAt);
  gain.gain.exponentialRampToValueAtTime(volume, startsAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + duration);

  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startsAt);
  oscillator.stop(startsAt + duration + 0.02);
};

/**
 * Plays the sound the user chose, honouring the user's preference unless `force`
 * is set (settings previews pass `force` so the user can hear the sound while it is off).
 */
export const playNotificationSound = async ({ force = false } = {}): Promise<void> => {
  if (!force && !isNotificationSoundEnabled()) {
    return;
  }

  const context = getAudioContext();
  if (!context) {
    return;
  }

  try {
    if (context.state === 'suspended') {
      await context.resume();
    }

    const now = context.currentTime;
    for (const note of NOTIFICATION_SOUNDS[readNotificationSound()]) {
      playTone(context, note, now);
    }
  } catch (error) {
    // Browsers may block audio until the page receives a user gesture.
    console.warn('Unable to play notification sound:', error);
  }
};

/** Plays the sound for a finished assistant turn; named for the chat call site it serves. */
export const playChatCompletionSound = (options = {}): Promise<void> => playNotificationSound(options);

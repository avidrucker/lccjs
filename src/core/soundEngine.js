'use strict';

// soundEngine.js — shared sound subsystem for LCC+ and (gated) core LCC.
//
// Extracted from src/plus/interpreterplus.js (#1503, per ADR
// docs/research/1502-sounds-in-core-lcc.md §Q4) so both interpreters consume one
// slot table + player set instead of copy-pasting it. Behavior-preserving: the
// table, the player probe order, the env/dotenv resolution, and the SYNCHRONOUS
// spawnSync playback are byte-for-byte the originals. Playback is synchronous —
// no async loop is required to use this from core LCC (ADR §Q2).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const BUNDLED_SOUND_DIR = path.resolve(__dirname, '../../assets/sounds/lccplus');

// Sound slot table — index = sound code used by the `sound` trap.
// Each slot's LCCPLUS_SOUND_* env var (absolute path to a .wav/.oga/.ogg file)
// and its osDefaults are tried, in that order, only when SOUND_FILES_FROM_SYSTEM
// is on; otherwise only the bundled WAV is used. (The docs say the env var always
// wins: issue #1735.) See docs/lccplus-isa.md § Sounds.
const SOUND_SLOTS = [
  {
    name: 'ding',
    envVar: 'LCCPLUS_SOUND_DING',
    bundled: path.join(BUNDLED_SOUND_DIR, 'ding.wav'),
    osDefaults: ['/usr/share/sounds/freedesktop/stereo/complete.oga'],
  },
  {
    name: 'doink',
    envVar: 'LCCPLUS_SOUND_DOINK',
    bundled: path.join(BUNDLED_SOUND_DIR, 'doink.wav'),
    osDefaults: ['/usr/share/sounds/freedesktop/stereo/bell.oga'],
  },
  {
    name: 'beep',
    envVar: 'LCCPLUS_SOUND_BEEP',
    bundled: path.join(BUNDLED_SOUND_DIR, 'beep.wav'),
    osDefaults: ['/usr/share/sounds/freedesktop/stereo/phone-outgoing-calling.oga'],
  },
  {
    name: 'ping',
    envVar: 'LCCPLUS_SOUND_PING',
    bundled: path.join(BUNDLED_SOUND_DIR, 'ping.wav'),
    osDefaults: ['/usr/share/sounds/LinuxMint/stereo/system-ready.ogg'],
  },
  {
    name: 'popsound',
    envVar: 'LCCPLUS_SOUND_POPSOUND',
    bundled: path.join(BUNDLED_SOUND_DIR, 'popsound.wav'),
    osDefaults: ['/usr/share/sounds/freedesktop/stereo/dialog-information.oga'],
  },
  {
    name: 'softbeep',
    envVar: 'LCCPLUS_SOUND_SOFTBEEP',
    bundled: path.join(BUNDLED_SOUND_DIR, 'softbeep.wav'),
    osDefaults: ['/usr/share/sounds/freedesktop/stereo/dialog-warning.oga'],
  },
  {
    name: 'bop',
    envVar: 'LCCPLUS_SOUND_BOP',
    bundled: path.join(BUNDLED_SOUND_DIR, 'bop.wav'),
    osDefaults: ['/usr/share/sounds/freedesktop/stereo/message.oga'],
  },
];

const SOUND_PLAYERS = [
  { command: 'paplay', args: (filePath) => [filePath] },
  { command: 'canberra-gtk-play', args: (filePath) => ['--file', filePath] },
  { command: 'ffplay', args: (filePath) => ['-nodisp', '-autoexit', '-loglevel', 'quiet', filePath] },
  { command: 'aplay', args: (filePath) => [filePath] },
];

let dotenvLoaded = false;
const TRUE_ENV_VALUES = new Set(['1', 'true', 'yes', 'on']);

/**
 * Loads `.env` from the working directory into `process.env`, once per process.
 * Silently does nothing when `dotenv` isn't installed or the file is missing.
 * @returns {void}
 */
function loadDotenvOnce() {
  if (dotenvLoaded) return;
  dotenvLoaded = true;
  try {
    require('dotenv').config({ path: path.resolve(process.cwd(), '.env'), quiet: true });
  } catch (_) {
    // dotenv is a local convenience; sound fallbacks still work without it.
  }
}

/**
 * True when `SOUND_FILES_FROM_SYSTEM` is `1`, `true`, `yes` or `on` (any case,
 * spaces trimmed).
 * @returns {boolean}
 */
function soundFilesFromSystem() {
  const value = process.env.SOUND_FILES_FROM_SYSTEM;
  if (value == null) return false;
  return TRUE_ENV_VALUES.has(String(value).trim().toLowerCase());
}

/**
 * The first sound file that exists for a slot. With `SOUND_FILES_FROM_SYSTEM` on,
 * tries the slot's env var, then its OS defaults, then the bundled WAV; with it
 * off, only the bundled WAV (issue #1735).
 * @param {{envVar: string, bundled: string, osDefaults?: string[]}} slot
 * @returns {string|undefined} undefined when none exists.
 */
function firstExistingSoundPath(slot) {
  const envPath = process.env[slot.envVar];
  const candidates = (soundFilesFromSystem()
    ? [envPath, ...(slot.osDefaults || []), slot.bundled]
    : [slot.bundled]).filter(Boolean);
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch (_) {
      return false;
    }
  });
}

/**
 * Plays a file with the first audio player that works, trying `paplay`,
 * `canberra-gtk-play`, `ffplay`, then `aplay`. Synchronous: waits up to 5 s
 * per player.
 * @param {string} filePath
 * @returns {boolean} True when a player exited with status 0.
 */
function playSoundFile(filePath) {
  for (const player of SOUND_PLAYERS) {
    const result = spawnSync(player.command, player.args(filePath), {
      stdio: 'ignore',
      timeout: 5000,
    });
    if (!result.error && result.status === 0) {
      return true;
    }
    if (result.error && result.error.code !== 'ENOENT') {
      continue;
    }
  }
  return false;
}

/**
 * Plays a slot's sound, or writes ASCII BEL (`\x07`) to stdout when the slot is
 * unknown, it has no file, or no player works. The one play-or-BEL decision for
 * both core LCC (`--sounds-on`, #1504) and LCC+ (ADR 1502 §Q4). Synchronous (§Q2).
 * @param {number} slotIndex 0–6.
 * @param {(filePath: string) => boolean} [playFn=playSoundFile] Injectable so
 *   `InterpreterPlus` can route through its stubbable method (#1503 test seam).
 * @returns {{played: boolean}}
 */
function playSlot(slotIndex, playFn = playSoundFile) {
  const slot = SOUND_SLOTS[slotIndex];
  if (!slot) {
    process.stdout.write('\x07');
    return { played: false };
  }
  const filePath = firstExistingSoundPath(slot);
  if (filePath && playFn(filePath)) {
    return { played: true };
  }
  process.stdout.write('\x07');
  return { played: false };
}

module.exports = {
  BUNDLED_SOUND_DIR,
  SOUND_SLOTS,
  SOUND_PLAYERS,
  loadDotenvOnce,
  soundFilesFromSystem,
  firstExistingSoundPath,
  playSoundFile,
  playSlot,
};

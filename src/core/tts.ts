export interface VoiceOption {
  name: string;
  lang: string;
  localService: boolean;
}

let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesWarmed = false;

function normalizeLang(lang: string): string {
  return lang.toLowerCase().replace(/_/g, '-');
}

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function getAvailableVoices(): SpeechSynthesisVoice[] {
  if (!isTtsSupported()) return [];
  const synth = window.speechSynthesis;
  if (!voicesWarmed && typeof synth.addEventListener === 'function') {
    voicesWarmed = true;
    synth.addEventListener('voiceschanged', () => {
      cachedVoices = synth.getVoices();
    });
  }
  const latest = synth.getVoices();
  if (latest.length > 0) {
    cachedVoices = latest;
  }
  return cachedVoices;
}

export function listEnglishVoices(): VoiceOption[] {
  const voices = getAvailableVoices();
  return voices
    .filter((v) => normalizeLang(v.lang).startsWith('en'))
    .sort((a, b) => {
      // Prefer en-US voices first
      const aUs = normalizeLang(a.lang).startsWith('en-us') ? 0 : 1;
      const bUs = normalizeLang(b.lang).startsWith('en-us') ? 0 : 1;
      if (aUs !== bUs) return aUs - bUs;
      return a.name.localeCompare(b.name);
    })
    .map((v) => ({ name: v.name, lang: v.lang, localService: v.localService }));
}

export function speakEnglishWord(text: string, opts?: { rate?: number; voiceName?: string }): void {
  if (!isTtsSupported() || !text.trim()) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.lang = 'en-US';
    utterance.rate = opts?.rate ?? 0.95;

    const voices = getAvailableVoices();
    const exact = opts?.voiceName ? voices.find((v) => v.name === opts.voiceName) : undefined;
    if (exact) {
      utterance.voice = exact;
    } else {
      const preferred =
        voices.find(
          (v) =>
            normalizeLang(v.lang).startsWith('en-us') &&
            /Samantha|Alex|Ava|Allison|Google US English/i.test(v.name)
        ) ||
        voices.find((v) => normalizeLang(v.lang).startsWith('en-us')) ||
        voices.find((v) => normalizeLang(v.lang).startsWith('en'));
      if (preferred) utterance.voice = preferred;
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // Gracefully ignore browser audio autoplay blocks
  }
}

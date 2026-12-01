export interface VoiceOption {
  name: string;
  lang: string;
  localService: boolean;
}

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function listEnglishVoices(): VoiceOption[] {
  if (!isTtsSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  return voices
    .filter((v) => v.lang.toLowerCase().startsWith('en'))
    .sort((a, b) => {
      // Prefer en-US voices first
      const aUs = a.lang.toLowerCase().startsWith('en-us') ? 0 : 1;
      const bUs = b.lang.toLowerCase().startsWith('en-us') ? 0 : 1;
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

    const voices = window.speechSynthesis.getVoices();
    if (opts?.voiceName) {
      const exact = voices.find((v) => v.name === opts.voiceName);
      if (exact) utterance.voice = exact;
    } else {
      const preferred =
        voices.find((v) => v.lang === 'en-US' && /Samantha|Alex|Ava|Allison|Google US English/i.test(v.name)) ||
        voices.find((v) => v.lang === 'en-US') ||
        voices.find((v) => v.lang.startsWith('en'));
      if (preferred) utterance.voice = preferred;
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // Gracefully ignore browser audio autoplay blocks
  }
}

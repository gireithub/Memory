import { afterEach, describe, expect, it, vi } from 'vitest';
import { listEnglishVoices, speakEnglishWord } from './tts';

describe('tts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes en_US locale tags and falls back to preferred en-US voice when synced voiceName is missing', () => {
    const speakMock = vi.fn();
    const cancelMock = vi.fn();
    const fakeVoices = [
      { name: 'Ting-Ting', lang: 'zh_CN', localService: true },
      { name: 'Daniel', lang: 'en-GB', localService: true },
      { name: 'Samantha', lang: 'en_US', localService: true },
    ] as unknown as SpeechSynthesisVoice[];

    vi.stubGlobal('window', {
      speechSynthesis: {
        getVoices: () => fakeVoices,
        speak: speakMock,
        cancel: cancelMock,
        addEventListener: vi.fn(),
      },
    });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        text: string;
        lang = '';
        rate = 1;
        voice: SpeechSynthesisVoice | null = null;
        constructor(text: string) {
          this.text = text;
        }
      }
    );

    const voices = listEnglishVoices();
    expect(voices.map((v) => v.name)).toEqual(['Samantha', 'Daniel']);

    speakEnglishWord('saw', { voiceName: 'NonExistentMacVoice', rate: 1.1 });
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledTimes(1);
    const spoken = speakMock.mock.calls[0][0] as { voice?: SpeechSynthesisVoice; rate: number };
    expect(spoken.voice?.name).toBe('Samantha');
    expect(spoken.rate).toBe(1.1);
  });
});

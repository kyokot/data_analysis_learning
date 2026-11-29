/**
 * 読み上げ（ブラウザの音声合成）。使えない環境では何もしない。
 * 読み上げは利用者の操作（ボタン）から始める必要がある。
 */

export function speechAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  } catch {
    return false;
  }
}

function japaneseVoice(): SpeechSynthesisVoice | undefined {
  try {
    return window.speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('ja'));
  } catch {
    return undefined;
  }
}

/** 文を読み上げ、読み終わったら解決する。終わりの通知が来ない環境のために、長さに応じた上限時間を置く */
export function speak(text: string, rate = 1): Promise<void> {
  return new Promise((resolve) => {
    if (!speechAvailable() || !text.trim()) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      u.rate = rate;
      const v = japaneseVoice();
      if (v) u.voice = v;
      u.onend = finish;
      u.onerror = finish;
      window.speechSynthesis.speak(u);
      // 日本語はおよそ 1 秒に 7 文字。余裕を持って打ち切る
      window.setTimeout(finish, Math.max(3000, (text.length / 6 / rate) * 1000 + 2500));
    } catch {
      finish();
    }
  });
}

export function stopSpeaking(): void {
  try {
    if (speechAvailable()) window.speechSynthesis.cancel();
  } catch {
    // 無視
  }
}

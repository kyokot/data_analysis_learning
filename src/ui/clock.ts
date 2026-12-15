/** 残り時間（ミリ秒）を mm:ss で書く。模試の時計に使う（0 より小さくはしない。端数は切り上げ） */
export const clock = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

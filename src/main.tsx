import 'katex/dist/katex.min.css';
import './styles/app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Root } from './App.tsx';
import { initPersistence } from './store/persistence.ts';
import { boot } from './store/session.ts';
import { applyPreviewParam } from './store/storage.ts';

initPersistence();
// 公開前の資格を確かめるための印（?preview=1 で付け、?preview=0 で消す）。開く資格を決める前に読む
applyPreviewParam(window.location.search);
// 教材の読み込みを先に始めてから、画面を描く（読み込みが終わるまで、Root は教材を読む画面を描かない）
void boot();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);

// オフライン対応: 公開した本番ビルドでだけサービスワーカーを登録する（使えない環境では何もしない）
if (import.meta.env.PROD && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // 埋め込み表示など、登録できない環境ではオンラインのまま動く
    });
  });
}

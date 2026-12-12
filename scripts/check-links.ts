/**
 * 外部教材リンクの生存確認。すべての資格の content/<資格>/resources.json と exam-guide.json の URL を取得し、
 * HTTP ステータスとページの <title> を一覧にする。
 *
 *   npm run check:links                              すべて確認（失敗があれば終了コード 1）
 *   npm run check:links -- --json                    結果を JSON で出力
 *   npm run check:links -- --qualification toukei    1 つの資格だけ確認
 *
 * リンク切れは必ず起こるので、CI で定期的に実行して早く気づけるようにする。
 * ステータスだけでなく title も出すのは、URL が生きていても中身が入れ替わることがあるため。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contentDir, qualificationIds } from './lib/load-content.ts';

interface Target {
  id: string;
  title: string;
  url: string;
}
interface Result extends Target {
  ok: boolean;
  status: number | string;
  pageTitle: string;
  finalUrl: string;
}

const UA = 'Mozilla/5.0 (compatible; link-check; +https://github.com/)';

/** 確認する資格（--qualification <id> があればその 1 つ、無ければすべて） */
function selectedQualifications(): string[] {
  const known = qualificationIds();
  const i = process.argv.indexOf('--qualification');
  const id = i >= 0 ? process.argv[i + 1] : undefined;
  if (id === undefined) return known;
  if (!known.includes(id)) {
    console.error(`資格が見つかりません: ${id}（あるのは ${known.join(', ')}）`);
    process.exit(2);
  }
  return [id];
}

function readJson<T>(path: string, fallback: T): T {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : fallback;
}

function targets(): Target[] {
  const all: Target[] = [];
  // id の先頭に資格の id を付ける（例: toukei/provider:estat）
  for (const q of selectedQualifications()) {
    const res = readJson<{ providers: { id: string; name: string; url: string }[]; links: { id: string; title: string; url: string }[] }>(
      join(contentDir(q), 'resources.json'),
      { providers: [], links: [] },
    );
    const guide = readJson<{ links: { title: string; url: string }[] }>(join(contentDir(q), 'exam-guide.json'), { links: [] });
    all.push(
      ...res.providers.map((p) => ({ id: `${q}/provider:${p.id}`, title: p.name, url: p.url })),
      ...res.links.map((l) => ({ id: `${q}/${l.id}`, title: l.title, url: l.url })),
      ...guide.links.map((l, i) => ({ id: `${q}/guide:${i + 1}`, title: l.title, url: l.url })),
    );
  }
  const seen = new Set<string>();
  return all.filter((t) => {
    const key = t.url.split('#')[0]!;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** YouTube の動画の URL なら、その動画の id を返す（watch?v=、youtu.be、shorts、live、embed の形） */
function youtubeVideoId(url: string): string | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  const host = u.hostname.replace(/^(www|m)\./, '');
  let id = '';
  if (host === 'youtu.be') id = u.pathname.slice(1);
  else if (host === 'youtube.com') id = u.pathname === '/watch' ? (u.searchParams.get('v') ?? '') : (/^\/(?:shorts|live|embed)\/([\w-]{11})$/.exec(u.pathname)?.[1] ?? '');
  return /^[\w-]{11}$/.test(id) ? id : undefined;
}

/**
 * YouTube の動画は、削除・非公開になってもページ自体は 200 を返す。
 * 動画があるかどうかは oEmbed（動画の題名と投稿者を返す公開の窓口）で確かめる。
 * 削除された動画・無い id は 404（または 400）、非公開の動画は 403 になる。どちらも失敗として出す。
 * メンバーシップ限定の動画にも 200 を返すので、「だれでも見られること」までは確かめられない。
 */
async function checkYoutube(t: Target): Promise<Result> {
  const base = { ...t, pageTitle: '', finalUrl: t.url };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const watchUrl = `https://www.youtube.com/watch?v=${youtubeVideoId(t.url)}`;
      const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`, {
        headers: { 'user-agent': UA, 'accept-language': 'ja,en;q=0.8' },
        signal: AbortSignal.timeout(25_000),
      });
      let pageTitle = '';
      if (r.ok) {
        const d = (await r.json()) as { title?: string; author_name?: string };
        pageTitle = `${d.title ?? ''}（${d.author_name ?? '投稿者不明'}）`.replace(/\s+/g, ' ').trim().slice(0, 120);
      }
      // 401 は、埋め込みを断っているだけで動画はあることが多い。429 は問い合わせの回数の制限。どちらも失敗ではなく要目視とする
      const ok = r.ok || r.status === 401 || r.status === 429;
      if (ok || attempt === 1) return { ...base, ok, status: r.status, pageTitle };
    } catch (e) {
      if (attempt === 1) return { ...base, ok: false, status: (e as Error).name || 'error' };
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
  return { ...base, ok: false, status: 'error' };
}

async function check(t: Target): Promise<Result> {
  if (youtubeVideoId(t.url)) return checkYoutube(t);
  const base = { ...t, pageTitle: '', finalUrl: t.url };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(t.url.split('#')[0]!, {
        redirect: 'follow',
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8', 'accept-language': 'ja,en;q=0.8' },
        signal: AbortSignal.timeout(25_000),
      });
      let pageTitle = '';
      if ((r.headers.get('content-type') ?? '').includes('html')) {
        // 公的機関のサイトには Shift_JIS のページがある。文字コードを見てから読む
        const bytes = new Uint8Array(await r.arrayBuffer()).slice(0, 200_000);
        const head = new TextDecoder('latin1').decode(bytes.slice(0, 4000));
        const charset = (/charset=["']?([\w-]+)/i.exec(r.headers.get('content-type') ?? '') ?? /charset=["']?([\w-]+)/i.exec(head))?.[1] ?? 'utf-8';
        let html: string;
        try {
          html = new TextDecoder(charset).decode(bytes);
        } catch {
          html = new TextDecoder('utf-8').decode(bytes);
        }
        pageTitle = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      }
      // 403 / 429 は、自動アクセスを断っているだけでページは存在することが多い。失敗ではなく要目視とする
      const ok = r.ok || r.status === 403 || r.status === 429;
      if (ok || attempt === 1) return { ...base, ok, status: r.status, pageTitle, finalUrl: r.url };
    } catch (e) {
      if (attempt === 1) return { ...base, ok: false, status: (e as Error).name || 'error' };
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
  return { ...base, ok: false, status: 'error' };
}

async function main() {
  const list = targets();
  const results: Result[] = [];
  const queue = [...list];
  // 同じサイトに集中しないよう、同時接続は 4 本まで
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let t = queue.shift(); t; t = queue.shift()) results.push(await check(t));
    }),
  );
  results.sort((a, b) => a.id.localeCompare(b.id));
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(results, null, 1));
  } else {
    for (const r of results) {
      console.log(`${r.ok ? (r.status === 200 ? 'ok  ' : 'warn') : 'FAIL'} ${String(r.status).padEnd(5)} ${r.id.padEnd(32)} ${r.url}`);
      console.log(`       登録名: ${r.title}`);
      console.log(`       title : ${r.pageTitle || '（取得できず）'}${r.finalUrl !== r.url.split('#')[0] ? `  → ${r.finalUrl}` : ''}`);
    }
  }
  const failed = results.filter((r) => !r.ok);
  console.error(`\n${results.length} 件中 失敗 ${failed.length} 件 / 要目視 ${results.filter((r) => r.ok && r.status !== 200).length} 件`);
  process.exit(failed.length ? 1 : 0);
}

main();

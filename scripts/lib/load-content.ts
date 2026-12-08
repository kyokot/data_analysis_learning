import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ContentBundle, Issue } from '../../src/content/validate.ts';

/** content/ フォルダ。資格ごとの教材は、この下の content/<資格の id>/ に置く */
export const contentRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'content');

/** 資格の id の一覧（content/ の下で、qualification.json か curriculum.json を持つフォルダ。名前順） */
export function qualificationIds(): string[] {
  return readdirSync(contentRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && ['qualification.json', 'curriculum.json'].some((f) => existsSync(join(contentRoot, d.name, f))))
    .map((d) => d.name)
    .sort();
}

/** 資格の教材フォルダ（content/<id>） */
export function contentDir(id: string): string {
  return join(contentRoot, id);
}

/** JSON を読む。読めなければ issues に積んで null を返す（where は資格のフォルダからの相対パス） */
function readJson(dir: string, rel: string, issues: Issue[]): unknown {
  try {
    return JSON.parse(readFileSync(join(dir, rel), 'utf8'));
  } catch (e) {
    issues.push({ level: 'error', where: rel, message: `JSON として読めません: ${(e as Error).message}` });
    return null;
  }
}

function readFolder(dir: string, folder: string, issues: Issue[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const full = join(dir, folder);
  for (const f of existsSync(full) ? readdirSync(full).sort() : []) {
    if (!f.endsWith('.json')) continue;
    const data = readJson(dir, `${folder}/${f}`, issues);
    if (data !== null) out[f.replace(/\.json$/, '')] = data;
  }
  return out;
}

/** 資格 1 つ分の教材（content/<id>/ 以下）を読み込む。JSON として壊れているファイルは issues に積む。 */
export function loadBundle(id: string, issues: Issue[] = []): ContentBundle {
  const dir = contentDir(id);
  return {
    id,
    qualification: readJson(dir, 'qualification.json', issues),
    cards: readFolder(dir, 'cards', issues),
    curriculum: readJson(dir, 'curriculum.json', issues),
    ...(existsSync(join(dir, 'exam-guide.json')) ? { examGuide: readJson(dir, 'exam-guide.json', issues) } : {}),
    resources: existsSync(join(dir, 'resources.json')) ? readJson(dir, 'resources.json', issues) : { providers: [], links: [] },
    units: readFolder(dir, 'units', issues),
  };
}

/** 資格のカリキュラム（curriculum.json）だけを読む。読めなければ null（壊れたファイルは、検証が報告する） */
export function loadCurriculum(id: string): unknown {
  try {
    return JSON.parse(readFileSync(join(contentDir(id), 'curriculum.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 単元 id から、その単元を持つ資格を探す（単元 id は資格をまたいで重ならない）。
 * カリキュラムに載っている資格を優先し、無ければ units/<単元id>.json を持つ資格を返す。
 */
export function findUnit(unitId: string, ids: string[] = qualificationIds()): { qualification: string; dir: string; file: string } | undefined {
  const found = (id: string) => ({ qualification: id, dir: contentDir(id), file: join(contentDir(id), 'units', `${unitId}.json`) });
  for (const id of ids) {
    const c = loadCurriculum(id) as { units?: unknown } | null;
    if (Array.isArray(c?.units) && c.units.some((u) => (u as { id?: unknown } | null)?.id === unitId)) return found(id);
  }
  for (const id of ids) {
    if (/^[a-z0-9-]+$/.test(unitId) && existsSync(found(id).file)) return found(id);
  }
  return undefined;
}

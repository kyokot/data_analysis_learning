/**
 * サイト全体の設定。
 * APP_NAME は、資格を選ぶ前の画面に出すサイトの名前。資格を開いている間は、その資格の appName
 * （content/<資格>/qualification.json。例: 統計みちしるべ）を出す。
 */
export const APP_NAME = 'みちしるべ';
export const APP_TAGLINE = '資格の独学ナビ';
/** 誤りの報告先（GitHub の Issue） */
export const REPO_URL = 'https://github.com/kyokot/data_analysis_learning';

export function reportUrl(kind: '問題' | 'リンク' | 'その他', id: string): string {
  const title = encodeURIComponent(`[${kind}の誤り] ${id}`);
  const body = encodeURIComponent(`対象: ${id}\n\n気づいた点:\n\n正しいと思う内容・根拠:\n`);
  return `${REPO_URL}/issues/new?title=${title}&body=${body}`;
}

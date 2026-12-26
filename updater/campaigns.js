/**
 * Descoberta de campanhas de domiciliação de ordenado nas páginas dos bancos.
 * Funções puras, sem rede: recebem HTML e devolvem dados.
 */
import * as cheerio from 'cheerio';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MONTH = MONTHS.join('|');
const DATE = String.raw`(\d{1,2})(?:[\/\-.](\d{1,2})|\s+de\s+(${MONTH}))(?:(?:[\/\-.]|\s+de\s+)(20\d{2}|\d{2})(?!\d))?(?![\/\-.]?\d)`;

const SALARY = /ordenado|sal[aá]rio|vencimento/i;
const OFFER_TOPIC = /ordenado|domicili/i;
const REWARD = /\d\s*€|campanha|receba|recebe\b|ganhe|oferta|oferecemos|pr[eé]mio|b[oó]nus/i;

export const toNumber = s => Number(s.replace(/[\s.]/g, '').replace(',', '.'));

export function readPage(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, nav, footer').remove();
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  // Separa os blocos por espaços para que o texto de elementos vizinhos não se junte
  $('body *').after(' ');
  const title = clean($('title').first().text());
  const meta = clean($('meta[name="description"]').attr('content'));
  const h1 = clean($('h1').map((_, el) => $(el).text()).get().join(' '));
  return { title, headline: clean(`${title} . ${meta} . ${h1}`), text: clean(`${title} . ${meta} . ${$('body').text()}`) };
}

function toISO([day, numMonth, nameMonth, year], today) {
  const d = Number(day);
  const m = numMonth ? Number(numMonth) : MONTHS.indexOf(nameMonth.toLowerCase()) + 1;
  if (d < 1 || d > 31 || m < 1 || m > 12) return null;
  const build = y => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (year) return build(year.length === 2 ? `20${year}` : year);
  // Sem ano ("Até 30/12"): é o ano corrente, exceto na viragem do ano
  const thisYear = Number(today.slice(0, 4));
  const iso = build(thisYear);
  return iso < today && today.slice(5, 7) >= '10' && m <= 3 ? build(thisYear + 1) : iso;
}

/** Último dia para aderir (AAAA-MM-DD), ou null se a página não indicar um prazo em vigor. */
export function findEndDate(text, today) {
  const ranges = text.matchAll(new RegExp(String.raw`(?:entre|de|desde)\s+(?:o\s+dia\s+)?${DATE}\s*(?:e|a|at[eé])\s+(?:o\s+dia\s+)?${DATE}`, 'gi'));
  for (const m of ranges) {
    const end = toISO(m.slice(5, 9), today);
    // O ano pode aparecer só no fim: "entre 1 de setembro e 31 de dezembro de 2026"
    const start = toISO([...m.slice(1, 4), m[4] || end?.slice(0, 4)], today);
    if (start && end && start <= today && today <= end) return end;
  }
  const ends = [...text.matchAll(new RegExp(String.raw`at[eé]\s+(?:a\s+|ao\s+dia\s+)?${DATE}`, 'gi'))]
    .map(m => toISO(m.slice(1, 5), today))
    .filter(d => d && d >= today);
  return ends.sort()[0] || null;
}

/** Valores em euros anunciados como prémio (exclui os salários mínimos exigidos). */
export function findAmounts(headline) {
  const out = new Set();
  for (const m of headline.matchAll(/(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,\d{2})?\s*€/g)) {
    const before = headline.slice(Math.max(0, m.index - 25), m.index);
    if (/(≥|>=?|m[ií]nimo(?: de)?|a partir de|superior(?:es)? a|pelo menos|acima de|desde)\s*$/i.test(before)) continue;
    const value = toNumber(m[1]);
    if (value >= 20 && value <= 5000) out.add(value);
  }
  return [...out].sort((a, b) => a - b);
}

export function detectCampaign({ html, url, today }) {
  const { title, headline, text } = readPage(html);
  if (!OFFER_TOPIC.test(headline) || !REWARD.test(headline)) return null;
  const endDate = findEndDate(text, today);
  if (!endDate) return null;
  return { url, title, amounts: findAmounts(headline), endDate, text };
}

export function findCampaignLinks(html, baseUrl) {
  const $ = cheerio.load(html);
  const host = new URL(baseUrl).host;
  const links = new Set();
  $('a[href]').each((_, el) => {
    let url;
    try { url = new URL($(el).attr('href'), baseUrl); } catch { return; }
    if (url.protocol !== 'https:' || url.host !== host || /\.(pdf|docx?|xlsx?|zip)$/i.test(url.pathname)) return;
    if (!SALARY.test(url.pathname) && !SALARY.test($(el).text())) return;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^(ad_|utm_)/.test(key)) url.searchParams.delete(key);
    links.add(url.href);
  });
  return [...links];
}

export const campaignKey = c => `${c.bankId}|${c.endDate}|${c.amounts.join(',')}`;

function rankedAmounts(bank) {
  const p = bank.calcParams || {};
  return [p.voucherAmount, p.maxNet, ...(p.tiers || []).map(t => t.amount)].filter(Boolean);
}

/** A campanha encontrada já está representada no ranking? */
export function isKnownCampaign(entries, campaign) {
  return entries.some(b => {
    if (b.status !== 'active' || b.expiryDate !== campaign.endDate) return false;
    const known = rankedAmounts(b);
    return campaign.amounts.length === 0 || campaign.amounts.some(a => known.includes(a));
  });
}

/** Junta as campanhas de hoje às anteriores. `loadedUrls` são as páginas que abriram nesta execução. */
export function mergeDetected(previous, found, loadedUrls, today) {
  const byKey = new Map();
  for (const c of previous) {
    if (c.endDate >= today && !loadedUrls.has(c.url)) byKey.set(campaignKey(c), c);
  }
  for (const c of found) {
    const key = campaignKey(c);
    const old = previous.find(p => campaignKey(p) === key);
    if (byKey.has(key) && !old) continue;
    byKey.set(key, { ...c, firstSeen: old?.firstSeen || today, ...(old?.reviewed && { reviewed: old.reviewed }) });
  }
  return [...byKey.values()];
}

export function expireByDate(bank, today) {
  if (bank.status !== 'active' || !bank.expiryDate || bank.expiryDate >= today) return false;
  bank.status = 'expired';
  bank.statusLabel = `Expirado em ${bank.expiryDate.split('-').reverse().join('/')}`;
  return true;
}

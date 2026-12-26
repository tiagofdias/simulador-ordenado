/**
 * Simulador de Domiciliação de Ordenado — Auto-Updater
 * 
 * Este script corre diariamente via GitHub Actions e:
 * 0. Valida os URLs de todos os bancos — corrige automaticamente links partidos
 * 1. Consulta a taxa dos Certificados de Aforro no IGCP
 * 2. Procura campanhas de ordenado em cada banco (ver campaigns.js) e, com
 *    ANTHROPIC_API_KEY, lê as condições e põe-nas no ranking (ver extract.js)
 * 3. Atualiza o ficheiro data/banks.json
 * 4. Gera um log de cada execução
 *
 * Com --dry-run não escreve nada: só mostra o que encontrou.
 * 
 * A abordagem é "best-effort": tenta extrair dados automaticamente,
 * mas se falhar (ex: site mudou de estrutura), mantém os dados anteriores
 * e regista o erro no log para revisão manual.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import * as cheerio from 'cheerio';
import Anthropic from '@anthropic-ai/sdk';
import { campaignKey, detectCampaign, expireByDate, findCampaignLinks, isKnownCampaign, mergeDetected } from './campaigns.js';
import { applyOffer, extractOffer, validateOffer } from './extract.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, '..');
const DATA_PATH = join(ROOT, 'data', 'banks.json');
const CONFIG_PATH = join(__dirname, 'config.json');
const LOGS_DIR = join(__dirname, 'logs');
const DRY_RUN = process.argv.includes('--dry-run');
const MAX_PAGES_PER_BANK = 8;

// ─── Ensure logs directory exists ───
if (!existsSync(LOGS_DIR)) mkdirSync(LOGS_DIR, { recursive: true });

// ─── Log helper ───
const logLines = [];
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  logLines.push(line);
}

// ─── HTTP fetch with retry ───
async function fetchWithRetry(url, config, retries = 2) {
  const timeout = config.settings?.requestTimeoutMs || 15000;
  const userAgent = config.settings?.userAgent || 'SimuladorOrdenado/1.0';

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);

      const resp = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
          'Accept-Language': 'pt-PT,pt;q=0.9,en-US;q=0.8,en;q=0.7',
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache',
          'Sec-Ch-Ua': '"Chromium";v="128", "Not;A=Brand";v="24", "Google Chrome";v="128"',
          'Sec-Ch-Ua-Mobile': '?0',
          'Sec-Ch-Ua-Platform': '"Windows"',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
          'Sec-Fetch-User': '?1',
          'Upgrade-Insecure-Requests': '1'
        }
      });

      clearTimeout(timer);

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }

      return await resp.text();
    } catch (err) {
      if (attempt < retries) {
        log(`  ⚠ Tentativa ${attempt + 1} falhou para ${url}: ${err.message}. A tentar novamente...`);
        await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
      } else {
        throw err;
      }
    }
  }
}

// ─── Lightweight URL health check (HEAD request) ───
async function checkUrlHealth(url, config) {
  const timeout = config.settings?.requestTimeoutMs || 15000;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    const resp = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-PT,pt;q=0.9,en-US;q=0.8,en;q=0.7'
      }
    });

    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HEAD ${resp.status}`);
    return { ok: resp.ok, status: resp.status, redirected: resp.redirected, finalUrl: resp.url };
  } catch (err) {
    // Some servers reject HEAD — retry with GET
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);

      const resp = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pt-PT,pt;q=0.9,en-US;q=0.8,en;q=0.7'
        }
      });

      clearTimeout(timer);
      // Consume body to avoid leak
      await resp.text();
      return { ok: resp.ok, status: resp.status, redirected: resp.redirected, finalUrl: resp.url };
    } catch (getErr) {
      return { ok: false, status: 0, error: getErr.message };
    }
  }
}

// ─── Validate all bank URLs and auto-fix broken ones ───
async function validateBankUrls(data, config) {
  log('');
  log('🔗 A validar URLs de todos os bancos...');
  log('───────────────────────────────────────────');

  const urlChanges = [];

  for (const bank of data.banks) {
    const source = config.sources[bank.id];
    const currentUrl = bank.url;

    if (!currentUrl) {
      log(`  ⏭ ${bank.name}: sem URL definido`);
      continue;
    }

    const health = await checkUrlHealth(currentUrl, config);

    if (health.ok) {
      log(`  ✅ ${bank.name}: URL OK (${health.status})`);
    } else {
      log(`  ❌ ${bank.name}: URL BROKEN (${health.status || health.error}) — ${currentUrl}`);

      // Try the config source URL if different from current
      if (source?.url && source.url !== currentUrl) {
        const sourceHealth = await checkUrlHealth(source.url, config);
        if (sourceHealth.ok) {
          log(`  🔄 ${bank.name}: URL do config funciona — a atualizar para ${source.url}`);
          bank.url = source.url;
          urlChanges.push(`${bank.name}: URL corrigido → ${source.url}`);
          continue;
        }
      }

      // Try the fallback URL from config
      if (source?.fallbackUrl) {
        const fallbackHealth = await checkUrlHealth(source.fallbackUrl, config);
        if (fallbackHealth.ok) {
          log(`  🔄 ${bank.name}: a usar URL de fallback — ${source.fallbackUrl}`);
          bank.url = source.fallbackUrl;
          urlChanges.push(`${bank.name}: URL corrigido (fallback) → ${source.fallbackUrl}`);
          continue;
        }
      }

      // Last resort: try the bank's homepage (extract domain from current URL)
      try {
        const domain = new URL(currentUrl).origin;
        const domainHealth = await checkUrlHealth(domain, config);
        if (domainHealth.ok) {
          log(`  🔄 ${bank.name}: a usar homepage do banco — ${domain}`);
          bank.url = domain;
          urlChanges.push(`${bank.name}: URL corrigido (homepage) → ${domain}`);
          continue;
        }
      } catch { /* ignore URL parse errors */ }

      log(`  ⚠️ ${bank.name}: NENHUM URL alternativo funciona — mantendo URL atual`);
      urlChanges.push(`${bank.name}: URL PARTIDO e sem alternativa funcional — requer correção manual!`);
    }

    // Small delay between checks
    await new Promise(r => setTimeout(r, 500));
  }

  log('───────────────────────────────────────────');
  if (urlChanges.length === 0) {
    log('✅ Todos os URLs estão funcionais.');
  } else {
    log(`⚠️ ${urlChanges.length} URL(s) corrigido(s) automaticamente.`);
  }

  return urlChanges;
}

// ─── Check if a campaign page is still active ───
function checkPageForCampaign(html, bankId) {
  const $ = cheerio.load(html);
  const text = $('body').text().toLowerCase();

  // Common indicators that a campaign is expired
  const expiredIndicators = [
    'campanha terminada',
    'campanha encerrada',
    'promoção terminada',
    'promoção expirada',
    'já não está disponível',
    'esta campanha já terminou',
    'campanha finalizada',
    'oferta terminada',
    'período de adesão terminou',
    'adesão encerrada'
  ];

  // Common indicators that a campaign is active
  const activeIndicators = [
    'aderir agora',
    'abrir conta',
    'subscrever',
    'aproveita já',
    'domiciliar ordenado',
    'domiciliação de ordenado',
    'quero aderir',
    'abra já a sua conta'
  ];

  const hasExpiredSignal = expiredIndicators.some(indicator => text.includes(indicator));
  const hasActiveSignal = activeIndicators.some(indicator => text.includes(indicator));

  // Try to extract dates from the page
  const datePattern = /(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})/g;
  const dates = [];
  let match;
  while ((match = datePattern.exec(text)) !== null) {
    const d = new Date(`${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`);
    if (!isNaN(d.getTime())) dates.push(d);
  }

  // Also try "até DD de MES de YYYY" pattern
  const monthNames = {
    'janeiro': '01', 'fevereiro': '02', 'março': '03', 'abril': '04',
    'maio': '05', 'junho': '06', 'julho': '07', 'agosto': '08',
    'setembro': '09', 'outubro': '10', 'novembro': '11', 'dezembro': '12'
  };
  const ptDatePattern = /até\s+(\d{1,2})\s+de\s+(janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(20\d{2})/gi;
  while ((match = ptDatePattern.exec(text)) !== null) {
    const month = monthNames[match[2].toLowerCase()];
    if (month) {
      const d = new Date(`${match[3]}-${month}-${match[1].padStart(2, '0')}`);
      if (!isNaN(d.getTime())) dates.push(d);
    }
  }

  // Try to find salary values
  const salaryPattern = /(?:ordenado|salário|reforma).*?(?:mínimo|mín\.?|superior|igual).*?(\d[\d\s.]*)\s*€/gi;
  const salaryValues = [];
  while ((match = salaryPattern.exec(text)) !== null) {
    const val = parseInt(match[1].replace(/[\s.]/g, ''));
    if (val >= 500 && val <= 10000) salaryValues.push(val);
  }

  // Try to find bonus amounts
  const bonusPattern = /(\d[\d\s.]*)\s*€\s*(?:brutos|líquidos|em\s+(?:cartão|voucher|vale))/gi;
  const bonusValues = [];
  while ((match = bonusPattern.exec(text)) !== null) {
    const val = parseInt(match[1].replace(/[\s.]/g, ''));
    if (val >= 50 && val <= 5000) bonusValues.push(val);
  }

  // Try to find interest rates
  const ratePattern = /(\d+(?:[,.]\d+)?)\s*%\s*(?:TANB|brut|líquid)/gi;
  const rates = [];
  while ((match = ratePattern.exec(text)) !== null) {
    const val = parseFloat(match[1].replace(',', '.'));
    if (val > 0 && val < 20) rates.push(val);
  }

  return {
    hasExpiredSignal,
    hasActiveSignal,
    dates: dates.sort((a, b) => b - a),
    salaryValues,
    bonusValues,
    rates,
    pageTitle: $('title').text().trim(),
    status: hasExpiredSignal ? 'likely_expired' : (hasActiveSignal ? 'likely_active' : 'uncertain')
  };
}

// ─── Try to fetch CA rate from IGCP ───
async function fetchCARate(config) {
  log('📊 A verificar taxa dos Certificados de Aforro...');

  try {
    const html = await fetchWithRetry(config.sources.igcp_ca.url, config);
    const $ = cheerio.load(html);

    // Look for the rate in tables or text
    const text = $('body').text();

    // Pattern: look for percentage values near "Série F" or "taxa base"
    const patterns = [
      /[Ss]érie\s*F[^]*?(\d+[,.]\d+)\s*%/,
      /taxa\s+base[^]*?(\d+[,.]\d+)\s*%/,
      /(\d+[,.]\d+)\s*%\s*[^]*?[Ss]érie\s*F/
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) {
        const rate = parseFloat(match[1].replace(',', '.')) / 100;
        if (rate > 0 && rate < 0.1) {
          log(`  ✅ Taxa CA encontrada: ${(rate * 100).toFixed(3)}%`);
          return rate;
        }
      }
    }

    log('  ⚠ Não foi possível extrair a taxa CA automaticamente');
    return null;
  } catch (err) {
    log(`  ❌ Erro ao consultar IGCP: ${err.message}`);
    return null;
  }
}

// ─── Look for salary campaigns on a bank's site ───
async function scanBank(bank, source, config, today) {
  log(`🏦 A verificar ${bank.name}...`);
  const homepage = new URL(source.url).origin + '/';
  const queue = [...new Set([source.url, ...(source.campaignPages || []), homepage])];
  const loaded = new Map();
  const campaigns = [];

  for (let i = 0; i < queue.length && i < MAX_PAGES_PER_BANK; i++) {
    const url = queue[i];
    try {
      const html = await fetchWithRetry(url, config, 1);
      loaded.set(url, html);
      for (const link of findCampaignLinks(html, url)) if (!queue.includes(link)) queue.push(link);
      const campaign = detectCampaign({ html, url, today });
      if (campaign) {
        campaigns.push({ bankId: bank.id, bankName: bank.name, ...campaign });
        log(`  🎯 Campanha em ${url}: "${campaign.title}" · até ${campaign.endDate} · prémio ${campaign.amounts.join('/') || '?'} €`);
      } else {
        log(`  📄 Sem campanha de ordenado com prazo: ${url} (${cheerio.load(html)('title').first().text().trim().slice(0, 60)})`);
      }
    } catch (err) {
      log(`  ❌ ${url}: ${err.message}${err.cause ? ` (${err.cause.code || err.cause.message})` : ''}`);
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  return { loaded, campaigns };
}

// ─── Main update logic ───
async function main() {
  log('═══════════════════════════════════════════');
  log('🚀 Início da atualização automática');
  log('═══════════════════════════════════════════');

  // Load current data and config
  const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf-8'));
  const data = JSON.parse(readFileSync(DATA_PATH, 'utf-8'));

  let hasChanges = false;
  const changes = [];

  // 0. Validate all bank URLs — auto-fix any broken links
  const urlChanges = await validateBankUrls(data, config);
  if (urlChanges.length > 0) {
    hasChanges = true;
    urlChanges.forEach(c => changes.push(c));
  }

  // 1. Check CA rate
  const newCARate = await fetchCARate(config);
  if (newCARate !== null && data.caRate?.serieF) {
    const oldRate = data.caRate.serieF.baseRate;
    if (Math.abs(newCARate - oldRate) > 0.0001) {
      log(`  📝 Taxa CA alterada: ${(oldRate * 100).toFixed(3)}% → ${(newCARate * 100).toFixed(3)}%`);

      data.caRate.serieF.baseRate = newCARate;
      data.caRate.serieF.displayRate = (newCARate * 100).toFixed(3).replace('.', ',') + '%';
      data.caRate.serieF.month = new Date().toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
      data.caRate.serieF.label = `Taxa base CA Série F — ${data.caRate.serieF.month}`;

      // Recalculate net approximations
      const netRate = 1 - 0.28;
      const netYr1 = (Math.pow(1 + newCARate * netRate / 4, 4) - 1) * 100;
      const netYr2 = (Math.pow(1 + (newCARate + 0.0025) * netRate / 4, 4) - 1) * 100;
      data.caRate.serieF.netYear1Approx = netYr1.toFixed(2).replace('.', ',') + '%';
      data.caRate.serieF.netYear2Approx = netYr2.toFixed(2).replace('.', ',') + '%';

      hasChanges = true;
      changes.push(`Taxa CA: ${(oldRate * 100).toFixed(3)}% → ${(newCARate * 100).toFixed(3)}%`);
    } else {
      log('  ✅ Taxa CA sem alterações');
    }
  }

  // 2. Look for campaigns in each bank
  const today = new Date().toISOString().split('T')[0];
  for (const bank of data.banks) {
    if (expireByDate(bank, today)) {
      hasChanges = true;
      changes.push(`${bank.name}: campanha terminada em ${bank.expiryDate}`);
    }
  }

  const found = [];
  const loadedUrls = new Set();
  const unverified = [];
  // Sites diferentes em paralelo; dentro de cada site, uma página de cada vez
  const scan = async (bank, source) => {
    const result = await scanBank(bank, source, config, today);
    // Só damos o banco como verificado se alguma página de contas ou de campanha abriu
    const verified = [source.url, ...(source.campaignPages || [])].some(url => result.loaded.has(url));
    return { bank, source, verified, ...result };
  };
  const scans = await Promise.all(Object.entries(config.sources)
    .filter(([id]) => id !== 'igcp_ca')
    .map(([id, source]) => scan(data.banks.find(b => b.id === id) || { id, name: source.name }, source)));

  // Falhas passageiras (DNS, ligação): uma segunda volta, um banco de cada vez
  for (const [i, { bank, source, verified }] of scans.entries()) {
    if (!verified) scans[i] = await scan(bank, source);
  }

  for (const { bank, source, verified, loaded, campaigns } of scans) {
    for (const url of loaded.keys()) loadedUrls.add(url);

    if (!verified) unverified.push(bank.name);

    const mainHtml = loaded.get(source.url);
    if (mainHtml && bank.status === 'active' && campaigns.length === 0 &&
        checkPageForCampaign(mainHtml, bank.id).status === 'likely_expired') {
      bank.status = 'expired';
      bank.statusLabel = `Expirado (detetado automaticamente em ${today})`;
      hasChanges = true;
      changes.push(`${bank.name}: marcado como expirado`);
    }

    const entries = data.banks.filter(b => b.id === bank.id || b.id.startsWith(`${bank.id}-campanha`));
    found.push(...campaigns.filter(c => !isKnownCampaign(entries, c)));
  }

  const previousKeys = new Set((data.detectedCampaigns || []).map(campaignKey));
  const detected = mergeDetected(data.detectedCampaigns || [], found, loadedUrls, today);
  for (const c of detected) {
    if (!previousKeys.has(campaignKey(c))) {
      hasChanges = true;
      changes.push(`${c.bankName}: campanha nova até ${c.endDate} — ${c.url}`);
    }
  }

  // Lê as condições das campanhas novas; as que passam a validação entram no ranking
  const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
  if (!client && detected.length > 0) log('ℹ️ Sem ANTHROPIC_API_KEY: as campanhas novas aparecem no site, mas fora do ranking.');
  const pending = [];
  for (const c of detected) {
    if (client && c.text && !c.reviewed) {
      try {
        const offer = await extractOffer(client, c.bankName, c, c.text);
        const problems = validateOffer(offer, c.text);
        if (problems.length === 0) {
          applyOffer(data.banks, c, offer);
          hasChanges = true;
          changes.push(`${c.bankName}: campanha nova no ranking`);
          continue;
        }
        c.reviewed = problems.join('; ');
        log(`  ℹ️ ${c.bankName}: fica fora do ranking (${c.reviewed})`);
      } catch (err) {
        log(`  ❌ ${c.bankName}: não foi possível ler as condições (${err.message})`);
      }
    }
    const { text, ...stored } = c;
    pending.push(stored);
  }
  data.detectedCampaigns = pending;
  data.unverifiedBanks = unverified;
  data.monitoredBanks = scans.length;
  log(`🔎 Bancos consultados: ${scans.length - unverified.length} de ${scans.length}`);
  if (unverified.length > 0) log(`⚠️ Sem acesso às páginas de: ${unverified.join(', ')}`);

  // 3. Always update lastUpdated to reflect the last verification date
  data.lastUpdated = today;
  if (hasChanges) {
    data.dataVersion = (data.dataVersion || 1) + 1;
  }

  if (DRY_RUN) {
    log('🧪 Simulação: nada foi gravado.');
    changes.forEach(c => log(`  • ${c}`));
    console.log(JSON.stringify({ detectedCampaigns: data.detectedCampaigns, unverifiedBanks: data.unverifiedBanks, monitoredBanks: data.monitoredBanks }, null, 2));
    return;
  }

  // 4. Write updated data (always, so lastUpdated is persisted)
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2), 'utf-8');

  log('');
  log('═══════════════════════════════════════════');
  if (hasChanges) {
    log('✅ Dados atualizados com sucesso!');
    log('Alterações:');
    changes.forEach(c => log(`  • ${c}`));
  } else {
    log('✅ Sem alterações — dados já estão atualizados.');
    if (changes.length > 0) {
      log('ℹ️ Notas (não resultaram em alterações automáticas):');
      changes.forEach(c => log(`  • ${c}`));
    }
  }

  log('═══════════════════════════════════════════');

  // 5. Save log
  const logDate = today;
  const logPath = join(LOGS_DIR, `update-${logDate}.log`);
  writeFileSync(logPath, logLines.join('\n'), 'utf-8');
  log(`📝 Log guardado em: ${logPath}`);
}

main().catch(err => {
  log(`❌ ERRO FATAL: ${err.message}`);
  log(err.stack);
  process.exit(1);
});

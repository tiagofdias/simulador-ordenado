/**
 * Lê as condições de uma campanha no texto da página do banco, com regras simples.
 * Se faltar um dado ou houver valores contraditórios devolve offer = null, e a
 * campanha fica na lista à parte em vez de entrar no ranking com um valor errado.
 */
import { isKnownCampaign } from './campaigns.js';

const EUR = String.raw`(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?\s*€`;
const num = (int, dec) => Number(`${int.replace(/\./g, '')}.${dec || 0}`);

// "igual ou superior a 1.000€", "≥ 900€", "a partir de 1.200€", "entre 850€ e 999€"
const THRESHOLD = String.raw`(?:≥|superior(?:es)? a|a partir de|pelo menos,?|m[ií]nimo de|entre(?: os)?)\s*${EUR}`;
const SALARY = /ordenad|sal[aá]rio|pens[ãõ]|reforma|vencimento/i;

const FORMS = [
  { form: 'pontos', re: /^\s*em pontos( [A-ZÀ-Ý]\w+(?: [A-ZÀ-Ý]\w+)?)?/ },
  { form: 'cartao', re: /^\s*em ((?:Cart[ãa]o|Vale|Voucher)(?: Oferta)?(?: [A-ZÀ-Ý][\w.]+)?)/i },
  { form: 'dinheiro', re: /^(?:\s*\(\d\))?\s*(?:na (?:sua |tua )?conta|em dinheiro|creditad|para (?:ordenados|valores)|:\s*para (?:ordenados|valores))/i }
];

function findPrizes(text) {
  const prizes = [];
  const re = new RegExp(String.raw`(?:(?:receb|ganh)\w*\s+(?:os\s+)?|,\s*ou\s+)${EUR}`, 'gi');
  for (const m of text.matchAll(re)) {
    const end = m.index + m[0].length;
    const after = text.slice(end, end + 160);
    const match = FORMS.map(f => ({ ...f, m: after.match(f.re) })).find(f => f.m);
    if (!match || /^.{0,20}por cada amigo/i.test(after)) continue;

    // O ordenado exigido está na mesma frase: a seguir ("para ordenados...") ou antes
    const next = after.split(/[.!?;]\s|\s(?:ou|e) \d/)[0];
    const before = text.slice(Math.max(0, m.index - 160), m.index).split(/[.!?;]\s/).at(-1);
    const forward = next.match(new RegExp(THRESHOLD, 'i'));
    const backward = [...before.matchAll(new RegExp(THRESHOLD, 'gi'))].at(-1);
    const found = forward && SALARY.test(m[0] + next + before) ? forward : backward && SALARY.test(before) ? backward : null;
    if (!found) continue;
    const label = match.form === 'pontos' ? `Pontos${match.m[1] || ''}` : match.form === 'cartao' ? match.m[1] : 'Crédito na conta';
    prizes.push({ form: match.form, label, amount: num(m[1], m[2]), minSalary: num(found[1], found[2]) });
  }
  return prizes.filter(p => p.amount >= 20 && p.amount <= 2000 && p.minSalary >= 300 && p.minSalary <= 5000);
}

function toTiers(prizes) {
  const bySalary = new Map();
  for (const { minSalary, amount } of prizes) {
    if (bySalary.has(minSalary) && bySalary.get(minSalary) !== amount) return null;
    bySalary.set(minSalary, amount);
  }
  const tiers = [...bySalary].map(([minSalary, amount]) => ({ minSalary, amount })).sort((a, b) => b.minSalary - a.minSalary);
  // Um ordenado maior nunca pode dar um prémio menor
  return tiers.some((t, i) => i > 0 && t.amount >= tiers[i - 1].amount) ? null : tiers;
}

function findCashback(text) {
  const m = text.match(new RegExp(String.raw`(\d{1,2})% do valor das compras[^.]{0,120}?m[áa]ximo de ${EUR}\s*\/\s*m[êe]s[^.]{0,20}?durante (\d{1,2}) meses`, 'i'));
  if (!m) return null;
  const initial = text.match(new RegExp(String.raw`(?:receber|saldo inicial de)\s+${EUR}(?=\s+(?:em saldo|com o))`, 'i'));
  const salary = text.match(new RegExp(String.raw`(?:ordenado|reforma)[^.€]{0,60}${THRESHOLD}`, 'i'))
    || text.match(new RegExp(String.raw`(?:1\.º )?ordenado.{0,80}?${THRESHOLD}`, 'i'));
  if (!salary) return null;
  return {
    cashback: { initial: initial ? num(initial[1], initial[2]) : 0, rate: Number(m[1]) / 100, monthlyCap: num(m[2], m[3]), months: Number(m[4]) },
    minSalary: num(salary[1], salary[2]),
    label: (text.match(/em saldo na App ([A-ZÀ-Ý]\w*(?: [A-ZÀ-Ý]\w*)*)/) || [])[1] || 'saldo em compras'
  };
}

/** Comissão mensal com Imposto do Selo, ou null se a página não a indicar. */
function findMonthlyFee(text) {
  const yearly = text.match(new RegExp(String.raw`manuten[çc][ãa]o de conta anual de ${EUR}`, 'i'));
  if (yearly) return Number((num(yearly[1], yearly[2]) / 12).toFixed(2));
  for (const m of text.matchAll(new RegExp(String.raw`${EUR}\s*(?:\/\s*m[êe]s|por m[êe]s|mensais)(.{0,45})`, 'gi'))) {
    const around = text.slice(Math.max(0, m.index - 110), m.index + m[0].length);
    const value = num(m[1], m[2]);
    if (!/manuten[çc][ãa]o/i.test(around) || value === 0 || value > 30) continue;
    const plusTax = /^\s*(?:\([^)]*\))?,?\s*(?:\+\s*(?:IS\b|I\.S|imposto do selo)|acrescid[oa] d[eo] imposto)/i.test(m[3]);
    return Number((value * (plusTax ? 1.04 : 1)).toFixed(2));
  }
  if (/(?:sem|isen\w+ de|0\s*€ (?:de )?)\s*comiss(?:ão|ões) de manuten[çc][ãa]o(?! de conta pacote nos primeiros)(?![^.]{0,60}(?:primeir|1\.º))/i.test(text)) return 0;
  return null;
}

function findFreeMonths(text) {
  for (const m of text.matchAll(/primeiros (\d{1,2}) meses|1\.º ano|primeiro ano/gi)) {
    const around = text.slice(Math.max(0, m.index - 90), m.index + 60);
    if (/(?:isen|\b0\s*€|sem comiss)/i.test(around) && /manuten/i.test(around)) return m[1] ? Number(m[1]) : 12;
  }
  return 0;
}

export function readConditions(text) {
  const problems = [];
  const prizes = findPrizes(text);
  let form, tiers, rewardLabel, cashback;
  for (const f of ['dinheiro', 'cartao', 'pontos']) {
    const matching = prizes.filter(p => p.form === f);
    if (matching.length === 0) continue;
    form = f;
    rewardLabel = matching[0].label;
    tiers = toTiers(matching);
    if (!tiers) problems.push('prémios contraditórios na página');
    break;
  }
  if (!form) {
    const c = findCashback(text);
    if (c) {
      form = 'cashback';
      cashback = c.cashback;
      rewardLabel = `Saldo ${c.label}`;
      tiers = [{ minSalary: c.minSalary, amount: c.cashback.initial + c.cashback.monthlyCap * c.cashback.months }];
    } else problems.push('não encontrei o prémio associado a um ordenado mínimo');
  }
  const monthlyFee = findMonthlyFee(text);
  if (monthlyFee === null) problems.push('não encontrei a comissão de manutenção');
  const loyalty = text.match(/(?:fideliza[çc][ãa]o|perman[êe]ncia|domicilia[çc][ãa]o)[^.\d]{0,40}(\d{1,2})\s*meses/i);
  if (!loyalty) problems.push('não encontrei a fidelização');
  if (problems.length) return { offer: null, problems };

  return {
    problems,
    offer: {
      form, rewardLabel, tiers, cashback, monthlyFee,
      freeMonths: findFreeMonths(text),
      loyaltyMonths: Number(loyalty[1]),
      taxed: form === 'dinheiro' && /sujeit[oa]s?(?: a reten[çc][ãa]o)?[^.]{0,30}(?:\bIRS\b|imposto sobre o rendimento)|reten[çc][ãa]o na fonte/i.test(text),
      directDebit: /(?:ativ\w+|mais|pelo menos,?)[^.]{0,20}\b(?:1|um) d[ée]bito direto/i.test(text)
    }
  };
}

const sameOffer = (a, b) => a.status === 'active' && a.expiryDate === b.expiryDate
  && JSON.stringify([a.calcParams.tiers, a.calcParams.rate, a.calcParams.initial]) === JSON.stringify([b.calcParams.tiers, b.calcParams.rate, b.calcParams.initial]);

/** Põe a oferta no ranking: ocupa o lugar da campanha terminada do banco ou acrescenta uma entrada. Devolve false se já lá estava. */
export function applyOffer(banks, campaign, offer) {
  const base = banks.find(b => b.id === campaign.bankId) || { id: campaign.bankId, name: campaign.bankName };
  const forCurrentClients = /clientes[ -]atuais|j[áa] (?:é|sou|és) cliente/i.test(`${campaign.title} ${campaign.url}`);
  const eur = n => `${String(n).replace(/\B(?=(\d{3})+$)/g, ' ')} €`;
  const c = offer.cashback;

  const bonusNote = c
    ? `${eur(c.initial)} iniciais + ${Math.round(c.rate * 100)}% das compras, máx. ${eur(c.monthlyCap)}/mês durante ${c.months} meses`
    : offer.tiers.map(t => `${eur(t.amount)} (ordenado ≥ ${eur(t.minSalary)})`).join(' ou ')
      + (offer.form === 'dinheiro' && !offer.taxed ? '; a página do banco não refere retenção de IRS' : '');
  const money = n => n.toFixed(2).replace('.', ',');
  const fee = offer.monthlyFee === 0 ? 'Sem comissão de manutenção.'
    : `Comissão considerada: ${money(offer.monthlyFee)} €/mês com imposto${offer.freeMonths ? `, grátis nos primeiros ${offer.freeMonths} meses` : ''}.`;
  const entry = {
    id: base.id,
    name: campaign.bankName + (forCurrentClients ? ' (já clientes)' : ''),
    expiryDate: campaign.endDate,
    url: campaign.url,
    status: 'active',
    statusLabel: `Ativo até ${campaign.endDate.split('-').reverse().join('/')}`,
    minSalary: offer.tiers.at(-1).minSalary,
    bonusType: offer.form === 'dinheiro' ? 'dinheiro' : 'voucher',
    bonusLabel: offer.rewardLabel,
    bonusNote,
    conditionNote: `Fidelização de ${offer.loyaltyMonths} meses.${offer.directDebit ? ' Pode exigir um débito direto.' : ''} ${fee} Condições lidas automaticamente: confirma no site do banco.`,
    newClientNote: forCurrentClients ? 'Para quem já é cliente do banco.' : 'Campanha para novos clientes. Confirma a definição no site do banco.',
    calcParams: c ? { type: 'cashback', ...c, merchant: offer.rewardLabel.replace('Saldo ', '') }
      : offer.taxed ? { type: 'fixed_tiered_net', bankPaysIRS: false, tiers: offer.tiers }
      : { type: 'fixed_tiered', tiers: offer.tiers },
    fees: { monthly: offer.monthlyFee, hasIS: false, freeMonths: offer.freeMonths },
    youngDiscount: null,
    taxed: offer.taxed,
    auto: true
  };

  const ours = banks.filter(b => b.id === base.id || b.id.startsWith(`${base.id}-campanha`));
  if (ours.some(b => sameOffer(b, entry))) return false;
  const replaced = ours.find(b => b.auto && b.url === campaign.url) || ours.find(b => b.status === 'expired');
  if (replaced) {
    banks[banks.indexOf(replaced)] = { ...entry, id: replaced.id };
    return true;
  }
  if (ours.length > 0) {
    let id = `${base.id}-campanha`;
    for (let n = 2; banks.some(b => b.id === id); n++) id = `${base.id}-campanha-${n}`;
    entry.id = id;
  }
  banks.push(entry);
  return true;
}

/**
 * Atualiza o ranking com as campanhas de hoje (cada uma com o `text` da sua página).
 * `loadedUrls` são as páginas que abriram: se uma página abriu e já não mostra a oferta, ela sai.
 * Devolve em `pending` as campanhas cujas condições não foi possível ler.
 */
export function rankCampaigns(banks, campaigns, loadedUrls, today) {
  const changes = [];
  const pending = [];
  const read = campaigns.map(({ text, ...campaign }) => ({ campaign, ...readConditions(text) }));

  for (const bank of banks) {
    if (!bank.auto || bank.status !== 'active' || !loadedUrls.has(bank.url)) continue;
    if (read.some(r => r.offer && r.campaign.url === bank.url)) continue;
    bank.status = 'expired';
    bank.statusLabel = `Retirado em ${today.split('-').reverse().join('/')}`;
    changes.push(`${bank.name}: a página já não mostra a oferta`);
  }
  for (const { campaign, offer, problems } of read) {
    const manual = banks.filter(b => b.id === campaign.bankId && !b.auto);
    if (isKnownCampaign(manual, campaign)) continue;
    if (!offer) {
      pending.push({ ...campaign, problems });
    } else if (applyOffer(banks, campaign, offer)) {
      changes.push(`${campaign.bankName}: campanha no ranking até ${campaign.endDate} (${campaign.url})`);
    }
  }
  return { pending, changes };
}

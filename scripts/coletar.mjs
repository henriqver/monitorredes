// Coletor do Monitor Paulistão
// Busca, para cada clube de clubes.json:
//   1. os posts recentes do Instagram (API do Instagram, recurso Business Discovery)
//   2. as notícias recentes (RSS de busca do Google Notícias)
// e grava tudo em dados/monitor.json, que a página index.html lê.
//
// Requer Node 20+ (usa fetch nativo). Sem dependências.
// Variáveis de ambiente (configuradas como "Secrets" no GitHub):
//   IG_USER_ID       ID da conta profissional do Instagram da FPF que faz as consultas
//   IG_ACCESS_TOKEN  token de acesso com permissão de leitura dessa conta
// Sem essas variáveis, o coletor busca só as notícias.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = path.join(RAIZ, 'dados', 'monitor.json');
const API_VERSAO = process.env.IG_API_VERSION || 'v27.0';
const POSTS_POR_CLUBE = 12;
const NOTICIAS_POR_CLUBE = 15;

// ---------- Instagram (Business Discovery) ----------
async function buscarInstagram(usuario) {
  const { IG_USER_ID, IG_ACCESS_TOKEN } = process.env;
  if (!IG_USER_ID || !IG_ACCESS_TOKEN) return { status: 'sem_token', posts: [] };

  const campos = `business_discovery.username(${usuario}){username,name,profile_picture_url,` +
    `media.limit(${POSTS_POR_CLUBE}){id,caption,media_type,media_url,thumbnail_url,permalink,timestamp}}`;
  const url = `https://graph.facebook.com/${API_VERSAO}/${IG_USER_ID}?fields=${encodeURIComponent(campos)}&access_token=${encodeURIComponent(IG_ACCESS_TOKEN)}`;

  try {
    const r = await fetch(url);
    const j = await r.json();
    if (j.error) return { status: 'erro', erro: `${j.error.code}: ${j.error.message}`, posts: [] };
    const bd = j.business_discovery || {};
    const posts = (bd.media?.data || []).map(m => ({
      id: m.id,
      tipo: m.media_type,                                   // IMAGE, VIDEO ou CAROUSEL_ALBUM
      legenda: m.caption || '',
      imagem: m.media_type === 'VIDEO' ? (m.thumbnail_url || null) : (m.media_url || m.thumbnail_url || null),
      link: m.permalink,
      data: m.timestamp
    }));
    return { status: 'ok', nome: bd.name || null, foto: bd.profile_picture_url || null, posts };
  } catch (e) {
    return { status: 'erro', erro: String(e.message || e), posts: [] };
  }
}

// ---------- Notícias (Google Notícias RSS) ----------
const entidades = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
function limpar(txt) {
  return String(txt || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return entidades[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ').trim();
}
const tag = (bloco, nome) => {
  const m = bloco.match(new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`, 'i'));
  return m ? limpar(m[1]) : '';
};

export function lerRSS(xml) {
  const itens = [];
  for (const [, bloco] of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    let titulo = tag(bloco, 'title');
    const fonte = tag(bloco, 'source');
    // O Google Notícias coloca " - Nome do veículo" no fim do título
    if (fonte && titulo.endsWith(` - ${fonte}`)) titulo = titulo.slice(0, -(fonte.length + 3));
    const data = new Date(tag(bloco, 'pubDate'));
    itens.push({ titulo, fonte: fonte || 'Google Notícias', link: tag(bloco, 'link'), data: isNaN(data) ? null : data.toISOString() });
  }
  return itens;
}

const chaveTitulo = t => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);

async function buscarNoticias(cfg) {
  const janela = cfg.janela || '2d';
  const todas = [];
  const erros = [];
  for (const busca of cfg.buscas) {
    const url = 'https://news.google.com/rss/search?q=' + encodeURIComponent(`${busca} when:${janela}`) + '&hl=pt-BR&gl=BR&ceid=BR:pt-419';
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (MonitorPaulistao)' } });
      if (!r.ok) { erros.push(`HTTP ${r.status}`); continue; }
      todas.push(...lerRSS(await r.text()));
    } catch (e) { erros.push(String(e.message || e)); }
  }
  const vistos = new Set();
  const noticias = todas
    .filter(n => n.titulo && n.data)
    .sort((a, b) => b.data.localeCompare(a.data))
    .filter(n => { const k = chaveTitulo(n.titulo); if (vistos.has(k)) return false; vistos.add(k); return true; })
    .slice(0, NOTICIAS_POR_CLUBE);
  return { status: erros.length && !noticias.length ? 'erro' : 'ok', erro: erros.join('; ') || undefined, noticias };
}

// ---------- Execução ----------
const espera = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const clubes = JSON.parse(await readFile(path.join(RAIZ, 'clubes.json'), 'utf8'));
  const saida = { atualizadoEm: new Date().toISOString(), clubes: [] };

  for (const c of clubes) {
    const [ig, news] = await Promise.all([buscarInstagram(c.instagram), buscarNoticias(c.noticias)]);
    saida.clubes.push({ nome: c.nome, sigla: c.sigla, instagram: c.instagram, pote: c.pote, g7: c.g7, ig, noticias: news.noticias, noticiasStatus: news.status, noticiasErro: news.erro });
    console.log(`${c.sigla.padEnd(4)} instagram: ${ig.status}${ig.erro ? ` (${ig.erro})` : ''} · ${ig.posts.length} posts | notícias: ${news.noticias.length}${news.erro ? ` (${news.erro})` : ''}`);
    await espera(400); // espaça as consultas para não sobrecarregar as fontes
  }

  await mkdir(path.dirname(SAIDA), { recursive: true });
  await writeFile(SAIDA, JSON.stringify(saida, null, 1));
  console.log(`\nGravado em ${path.relative(RAIZ, SAIDA)}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error(e); process.exit(1); });
}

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

// TESTE: busca extra no Google Notícias por posts do Instagram do clube.
// O Google indexa só alguns posts, com atraso e legenda cortada; para desligar, troque para false.
const TESTE_INSTAGRAM_GOOGLE = true;

async function buscarNoticias(cfg, instagram) {
  const janela = cfg.janela || '2d';
  const buscas = [...cfg.buscas.map(b => ({ q: b, janela })),
    ...(TESTE_INSTAGRAM_GOOGLE ? [{ q: `site:instagram.com ${instagram}`, janela: '2d' }] : [])];
  const todas = [];
  const erros = [];
  for (const { q, janela: j } of buscas) {
    const url = 'https://news.google.com/rss/search?q=' + encodeURIComponent(`${q} when:${j}`) + '&hl=pt-BR&gl=BR&ceid=BR:pt-419';
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA } });
      if (!r.ok) { erros.push(`HTTP ${r.status}`); continue; }
      todas.push(...lerRSS(await r.text()));
    } catch (e) { erros.push(String(e.message || e)); }
  }
  const vistos = new Set();
  const itens = todas
    .filter(n => n.titulo && n.data)
    .sort((a, b) => b.data.localeCompare(a.data))
    .filter(n => { const k = chaveTitulo(n.titulo); if (vistos.has(k)) return false; vistos.add(k); return true; });
  const ehInstagram = n => /^instagram$/i.test(n.fonte);
  return {
    status: erros.length && !itens.length ? 'erro' : 'ok', erro: erros.join('; ') || undefined,
    noticias: itens.filter(n => !ehInstagram(n)).slice(0, NOTICIAS_POR_CLUBE),
    instagramGoogle: TESTE_INSTAGRAM_GOOGLE ? itens.filter(ehInstagram).slice(0, 10) : []
  };
}

// ---------- Foto das notícias ----------
// O link do Google Notícias é um redirecionamento. Para achar a foto, o coletor:
//   1. descobre o endereço real da matéria (decodificação do link do Google);
//   2. abre a matéria e lê a imagem de destaque (og:image / twitter:image).
// O resultado fica guardado em dados/cache-links.json, então cada link é resolvido uma vez só.
// Se a decodificação falhar (o Google muda esse formato de tempos em tempos), a notícia aparece sem foto.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const CACHE = path.join(RAIZ, 'dados', 'cache-links.json');

async function comTempo(promessa, ms = 10000) {
  let t; const limite = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('tempo esgotado')), ms); });
  try { return await Promise.race([promessa, limite]); } finally { clearTimeout(t); }
}

export function idDoLink(link) {
  const m = String(link).match(/news\.google\.com\/(?:rss\/)?articles\/([^?/#]+)/);
  return m ? m[1] : null;
}

// Links antigos trazem o endereço dentro do próprio código (base64)
export function urlNoCodigo(id) {
  try {
    const bin = Buffer.from(id.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1');
    const m = bin.match(/https?:\/\/[\x21-\x7e]+/);
    return m && !m[0].startsWith('https://news.google.com') ? m[0].replace(/[\x00-\x20]+$/, '') : null;
  } catch { return null; }
}

async function urlReal(link) {
  const id = idDoLink(link);
  if (!id) return link;
  const direto = urlNoCodigo(id);
  if (direto && !direto.includes('AU_yqL')) return direto;
  // Links novos: pede ao próprio Google a tradução (assinatura + horário que vêm na página do artigo)
  const pag = await comTempo(fetch(`https://news.google.com/rss/articles/${id}`, { headers: { 'User-Agent': UA } })).then(r => r.text());
  const sig = pag.match(/data-n-a-sg="([^"]+)"/)?.[1];
  const ts = pag.match(/data-n-a-ts="([^"]+)"/)?.[1];
  if (!sig || !ts) return null;
  const req = ['Fbv4je', `["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],"${id}",${ts},"${sig}"]`];
  const r = await comTempo(fetch('https://news.google.com/_/DotsSplashUi/data/batchexecute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'User-Agent': UA },
    body: 'f.req=' + encodeURIComponent(JSON.stringify([[req]]))
  }));
  const txt = await r.text();
  const bloco = JSON.parse(txt.split('\n\n')[1]);
  return JSON.parse(bloco[0][2])[1] || null;
}

export function imagemDaPagina(html, base) {
  const metas = [...html.slice(0, 300000).matchAll(/<meta\s[^>]*>/gi)].map(m => m[0]);
  for (const nome of ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']) {
    for (const tagMeta of metas) {
      const prop = tagMeta.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
      const cont = tagMeta.match(/content\s*=\s*["']([^"']+)["']/i)?.[1];
      if (prop === nome && cont) {
        try { const u = new URL(limpar(cont), base).href; if (u.startsWith('https://')) return u; } catch {}
      }
    }
  }
  return null;
}

async function resolverItem(item, cache) {
  if (cache[item.link]) { const { url, imagem } = cache[item.link]; return Object.assign(item, { url, imagem }); }
  const res = { url: null, imagem: null };
  try {
    res.url = await urlReal(item.link);
    if (res.url) {
      const r = await comTempo(fetch(res.url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' }, redirect: 'follow' }));
      if (r.ok && /html/i.test(r.headers.get('content-type') || '')) res.imagem = imagemDaPagina(await r.text(), r.url || res.url);
    }
  } catch { /* fica sem foto */ }
  cache[item.link] = { ...res, visto: new Date().toISOString() };
  return Object.assign(item, res);
}

async function emLotes(itens, tamanho, fn) {
  for (let i = 0; i < itens.length; i += tamanho) await Promise.all(itens.slice(i, i + tamanho).map(fn));
}

// ---------- Execução ----------
const espera = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const clubes = JSON.parse(await readFile(path.join(RAIZ, 'clubes.json'), 'utf8'));
  const saida = { atualizadoEm: new Date().toISOString(), clubes: [] };
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, 'utf8')); } catch {}

  for (const c of clubes) {
    const [ig, news] = await Promise.all([buscarInstagram(c.instagram), buscarNoticias(c.noticias, c.instagram)]);
    await emLotes([...news.noticias, ...news.instagramGoogle], 4, it => resolverItem(it, cache));
    saida.clubes.push({ nome: c.nome, sigla: c.sigla, instagram: c.instagram, pote: c.pote, g7: c.g7, ig,
      noticias: news.noticias, instagramGoogle: news.instagramGoogle, noticiasStatus: news.status, noticiasErro: news.erro });
    const fotos = news.noticias.filter(n => n.imagem).length;
    console.log(`${c.sigla.padEnd(4)} instagram: ${ig.status}${ig.erro ? ` (${ig.erro})` : ''} · ${ig.posts.length} posts | notícias: ${news.noticias.length} (${fotos} com foto)${news.erro ? ` (${news.erro})` : ''} | instagram via Google (teste): ${news.instagramGoogle.length}`);
    await espera(400); // espaça as consultas para não sobrecarregar as fontes
  }

  // mantém no cache só os links dos últimos 10 dias
  const corte = Date.now() - 10 * 864e5;
  for (const [k, v] of Object.entries(cache)) if (!v.visto || new Date(v.visto).getTime() < corte) delete cache[k];

  await mkdir(path.dirname(SAIDA), { recursive: true });
  await writeFile(SAIDA, JSON.stringify(saida, null, 1));
  await writeFile(CACHE, JSON.stringify(cache));
  console.log(`\nGravado em ${path.relative(RAIZ, SAIDA)}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error(e); process.exit(1); });
}

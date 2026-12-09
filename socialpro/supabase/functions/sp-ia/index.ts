// IA do SocialPro: textos (Claude), imagens e vídeo (Google Gemini/Veo), marca a partir do site.
// As chaves são da plataforma (secrets ANTHROPIC_API_KEY e GEMINI_API_KEY); o cliente paga em créditos.
import { db, json, env, servir, utilizador, papel, empresa, gastar, devolver, Erro } from "./_comum.ts";

const CUSTO: Record<string, number> = { legenda: 1, carrossel: 1, reel_textos: 1, editar_imagem: 2, criar_imagem: 2, animar: 25, marca: 0, animar_estado: 0 };

function contexto(e: any) {
  const lingua = e.idioma === "pt-PT" || !e.idioma ? "Português de Portugal (nunca do Brasil)" : e.idioma;
  return `Escreves as publicações de redes sociais da empresa "${e.nome}"${e.localidade ? ` (${e.localidade})` : ""}${e.site ? `, site ${e.site}` : ""}.
${e.descricao ? `O que faz: ${e.descricao}\n` : ""}${e.servicos ? `Serviços/produtos: ${e.servicos}\n` : ""}${e.publico ? `Clientes: ${e.publico}\n` : ""}${e.lema ? `Lema: "${e.lema}"\n` : ""}Tom: ${e.tom || "direto e profissional"}.
Regras:
- Escreve em ${lingua}.
- Nunca inventes medidas, materiais, preços, clientes ou prazos que não estejam nas notas ou visíveis nas fotos.
- Sem exageros; no máximo 2 emojis.
- Termina com uma chamada à ação curta (contactar por mensagem${e.site ? ` ou em ${e.site}` : ""}).
- 5 a 8 hashtags relevantes na última linha${e.hashtags ? ` (usa algumas destas: ${e.hashtags})` : ""}.`;
}

async function claude(content: unknown[], system: string, max = 1500) {
  const key = env("ANTHROPIC_API_KEY");
  if (!key) throw new Erro("A IA de textos ainda não está ativa na plataforma.", 503);
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: env("CLAUDE_MODEL") || "claude-sonnet-5-5", max_tokens: max, system, messages: [{ role: "user", content }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Erro("IA: " + (j.error?.message ?? r.status), 502);
  return (j.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join("").trim();
}
const fotos = (urls: string[] = [], n = 6) => urls.slice(0, n).map((url) => ({ type: "image", source: { type: "url", url } }));
function jsonDe(txt: string) {
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) throw new Erro("A IA não respondeu no formato certo. Tenta outra vez.", 502);
  return JSON.parse(m[0]);
}

servir(async (req) => {
  const u = await utilizador(req);
  const b = await req.json().catch(() => ({}));
  const acao = String(b.acao ?? "");
  if (!(acao in CUSTO)) throw new Erro("Ação desconhecida");
  await papel(u.id, b.empresa_id);
  const e = await empresa(b.empresa_id);
  const n = CUSTO[acao];
  if (n) await gastar(e.id, u.id, acao, n);
  try {
    const r = await executar(acao, b, e);
    const { data: f } = await db.from("sp_empresas").select("creditos").eq("id", e.id).single();
    return json({ ...r, creditos: f?.creditos });
  } catch (err) {
    if (n) await devolver(e.id, u.id, acao, n);
    throw err;
  }
});

async function executar(acao: string, b: any, e: any): Promise<Record<string, unknown>> {
  const sys = contexto(e);
  if (acao === "legenda") {
    const c: unknown[] = fotos(b.imagens);
    c.push({ type: "text", text: `Escreve a legenda de uma publicação para Facebook e Instagram.
Notas: ${b.notas || "(sem notas, usa o que se vê nas imagens)"}
${b.atual ? `Legenda atual, para melhorar: ${b.atual}\n` : ""}Devolve só a legenda, pronta a publicar.` });
    return { legenda: await claude(c, sys) };
  }
  if (acao === "carrossel") {
    return jsonDe(await claude([{ type: "text", text: `Cria um carrossel (5 a 7 diapositivos) para Instagram/Facebook.
Tema: ${b.tema}
Notas: ${b.notas || "(nenhuma)"}
Estrutura: 1.º = capa (título forte, máx. 8 palavras, e subtítulo curto); do meio = um ponto por diapositivo (título máx. 7 palavras, texto máx. 28 palavras); último = chamada à ação.
Responde APENAS com JSON: {"slides":[{"tipo":"capa","titulo":"...","texto":"..."},{"tipo":"ponto","titulo":"...","texto":"..."},{"tipo":"final","titulo":"...","texto":"..."}],"legenda":"..."}` }], sys, 2500));
  }
  if (acao === "reel_textos") {
    const c: unknown[] = fotos(b.imagens, 8);
    c.push({ type: "text", text: `Vou montar um Reel vertical com estas ${(b.imagens ?? []).length} fotos, por esta ordem, ~2,5 s cada.
Notas: ${b.notas || "(nenhuma)"}
Escreve um texto curto por foto (máx. 7 palavras, uma pequena história: problema → processo → resultado) e a legenda.
Responde APENAS com JSON: {"textos":["..."],"legenda":"..."}` });
    return jsonDe(await claude(c, sys));
  }
  if (acao === "marca") return await marcaDoSite(b.site, e);
  return await gemini(acao, b);
}

/* ---------- Preencher a marca a partir do site ---------- */
async function marcaDoSite(site: string, e: any) {
  if (!site) throw new Erro("Escreve o endereço do site.");
  const url = /^https?:\/\//.test(site) ? site : "https://" + site;
  let html = "";
  try { const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 SocialPro" }, redirect: "follow" }); html = await r.text(); }
  catch (_) { throw new Erro("Não consegui abrir o site. Confirma o endereço."); }
  const meta = (p: RegExp) => (html.match(p)?.[1] ?? "").trim();
  const abs = (h: string) => { try { return h ? new URL(h, url).href : ""; } catch { return ""; } };
  const logo = abs(meta(/<link[^>]+rel=["'](?:apple-touch-icon|icon)["'][^>]*href=["']([^"']+)/i) || meta(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["'](?:apple-touch-icon|icon)/i));
  const og = abs(meta(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)/i));
  const texto = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 12000);
  const r = jsonDe(await claude([{ type: "text", text: `Este é o texto do site da empresa "${e.nome}" (${url}):
"""${texto}"""
Extrai, em Português de Portugal, a informação para criar publicações de redes sociais. Responde APENAS com JSON:
{"descricao":"o que a empresa faz, 1-2 frases","servicos":"lista curta separada por vírgulas","publico":"tipo de clientes","localidade":"cidade/região se aparecer","lema":"slogan se existir, senão vazio","hashtags":"6-8 hashtags sem acentos","tom":"tom de comunicação adequado em 3-5 palavras","cor_destaque":"cor principal da marca em #hex se der para perceber, senão vazio"}` }], "És um assistente que analisa sites de empresas. Nunca inventes; se não souberes, deixa vazio.", 1200));
  // copia o logótipo para o nosso armazenamento (para poder ser usado nos desenhos)
  let logoUrl = "";
  for (const src of [logo, og].filter(Boolean)) {
    try {
      const lr = await fetch(src);
      const tipo = lr.headers.get("content-type") || "";
      if (!lr.ok || !tipo.startsWith("image/") || /svg|x-icon|vnd.microsoft/.test(tipo)) continue;
      const bytes = new Uint8Array(await lr.arrayBuffer());
      if (bytes.length < 400 || bytes.length > 3e6) continue;
      logoUrl = await guardar(e.id, bytes, tipo.split("/")[1].split(";")[0].replace("jpeg", "jpg"), tipo);
      break;
    } catch (_) { /* tenta o seguinte */ }
  }
  return { ...r, logo_url: logoUrl };
}

/* ---------- Google Gemini / Veo ---------- */
const GB = "https://generativelanguage.googleapis.com/v1beta";
const REGRA = "MUITO IMPORTANTE: é uma fotografia real de um trabalho ou produto da empresa. Não alteres o objeto principal (forma, medidas, pormenores, texturas, marcas). Mantém a perspetiva; só mexe no que for pedido (fundo, luz, cor, enquadramento). Sem texto nem marcas de água.";

async function modelos(key: string) {
  const { data } = await db.from("sp_config").select("value").eq("key", "gemini_modelos").maybeSingle();
  if (data?.value) { const m = JSON.parse(data.value); if (Date.now() - m.t < 7 * 864e5) return m; }
  const r = await fetch(`${GB}/models?pageSize=1000&key=${key}`);
  const j = await r.json();
  if (!r.ok) throw new Erro("Google: " + (j.error?.message ?? r.status), 502);
  const ms = (j.models ?? []) as any[], nome = (m: any) => String(m.name).replace("models/", "");
  const ver = (n: string) => parseFloat(n.match(/(\d+(?:\.\d+)?)/)?.[1] ?? "0");
  const sI = (n: string) => ver(n) * 10 + (/flash/.test(n) ? 3 : 0) - (/lite/.test(n) ? 2 : 0) - (/exp/.test(n) ? 5 : 0);
  const sV = (n: string) => ver(n) * 10 + (/fast/.test(n) ? 3 : 0) - (/lite/.test(n) ? 1 : 0);
  const img = ms.filter((m) => /gemini.*image/.test(m.name) && (m.supportedGenerationMethods ?? []).includes("generateContent")).map(nome).sort((a, b) => sI(b) - sI(a));
  const veo = ms.filter((m) => /veo/.test(m.name) && (m.supportedGenerationMethods ?? []).includes("predictLongRunning")).map(nome).sort((a, b) => sV(b) - sV(a));
  const out = { imagem: img[0] ?? "gemini-2.5-flash-image", video: veo[0] ?? "veo-3.1-fast-generate-preview", t: Date.now() };
  await db.from("sp_config").upsert({ key: "gemini_modelos", value: JSON.stringify(out) });
  return out;
}
async function b64(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Erro("Não consegui abrir a imagem.");
  const buf = new Uint8Array(await r.arrayBuffer());
  let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { data: btoa(s), mime: r.headers.get("content-type") || "image/jpeg" };
}
async function guardar(empresaId: string, bytes: Uint8Array, ext: string, mime: string) {
  const d = new Date();
  const path = `${empresaId}/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}/ia-${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from("sp").upload(path, bytes, { contentType: mime });
  if (error) throw new Erro(error.message, 500);
  return db.storage.from("sp").getPublicUrl(path).data.publicUrl;
}

async function gemini(acao: string, b: any) {
  const key = env("GEMINI_API_KEY");
  if (!key) throw new Erro("A IA de imagens ainda não está ativa na plataforma.", 503);
  const md = await modelos(key);
  if (acao === "editar_imagem" || acao === "criar_imagem") {
    const parts: unknown[] = [];
    if (acao === "editar_imagem") {
      const im = await b64(b.url);
      parts.push({ inline_data: { mime_type: im.mime, data: im.data } }, { text: `${b.instrucao}\n\n${REGRA}` });
    } else parts.push({ text: `${b.instrucao}\n\nImagem fotográfica realista para redes sociais de uma empresa. Sem texto, sem logótipos, sem pessoas reconhecíveis.` });
    const r = await fetch(`${GB}/models/${md.imagem}:generateContent?key=${key}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: b.formato || "4:5" } } }),
    });
    const j = await r.json();
    if (!r.ok) throw new Erro("Google: " + (j.error?.message ?? r.status), 502);
    const p = (j.candidates?.[0]?.content?.parts ?? []).find((x: any) => x.inlineData || x.inline_data);
    if (!p) throw new Erro("A IA não devolveu imagem (pode ter recusado). Descreve de outra forma.", 502);
    const d = p.inlineData ?? p.inline_data;
    return { url: await guardar(b.empresa_id, Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0)), "png", d.mimeType ?? d.mime_type ?? "image/png") };
  }
  if (acao === "animar") {
    const im = await b64(b.url);
    const r = await fetch(`${GB}/models/${md.video}:predictLongRunning?key=${key}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        instances: [{ prompt: `${b.instrucao || "Movimento de câmara lento e suave, luz natural."} Mantém o objeto exatamente igual à foto. Sem texto.`, image: { bytesBase64Encoded: im.data, mimeType: im.mime } }],
        parameters: { aspectRatio: "9:16" },
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Erro("Google: " + (j.error?.message ?? r.status), 502);
    return { operacao: j.name };
  }
  if (acao === "animar_estado") {
    if (!/^models\/[\w.-]+\/operations\/[\w-]+$/.test(String(b.operacao))) throw new Erro("Operação inválida");
    const r = await fetch(`${GB}/${b.operacao}?key=${key}`);
    const j = await r.json();
    if (!r.ok) throw new Erro("Google: " + (j.error?.message ?? r.status), 502);
    if (!j.done) return { pronto: false };
    if (j.error) throw new Erro("Google: " + j.error.message, 502);
    const s = j.response?.generateVideoResponse?.generatedSamples?.[0]?.video ?? j.response?.generatedVideos?.[0]?.video;
    if (!s?.uri) throw new Erro("O vídeo não foi gerado (pode ter sido bloqueado).", 502);
    const v = await fetch(s.uri + (s.uri.includes("?") ? "&" : "?") + "key=" + key);
    if (!v.ok) throw new Erro("Não consegui descarregar o vídeo.", 502);
    return { pronto: true, url: await guardar(b.empresa_id, new Uint8Array(await v.arrayBuffer()), "mp4", "video/mp4") };
  }
  throw new Erro("Ação desconhecida");
}

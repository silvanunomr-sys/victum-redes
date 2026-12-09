// Escreve legendas e textos de carrosséis para a Victum com o Claude.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (b: unknown, s = 200) => Response.json(b, { status: s, headers: cors });

const VICTUM = `Escreves para as redes sociais da Victum, uma oficina de metalomecânica e manutenção industrial em Vila Verde, Braga (Portugal), site victum.pt.
A Victum trabalha com torno mecânico, fresadora, retificadora e mortisadora: fabrico, reconstrução e retificação de peças, talhe de engrenagens, estriados interiores, roscas, reparação de cilindros hidráulicos e manutenção industrial.
Clientes: marmoristas, movimentação de terras e de cargas, indústria agrícola e alimentar, empresas industriais da região.
Lema: "O seu problema, o nosso propósito."
Regras:
- Português de Portugal (nunca do Brasil). Tom direto, técnico mas fácil de ler por um encarregado de manutenção ou dono de empresa.
- Nunca inventes medidas, materiais, clientes ou prazos que não estejam nas notas ou visíveis nas fotos. Se não sabes, não digas.
- Nada de exageros nem emojis em excesso (no máximo 2).
- Termina com uma chamada à ação curta (pedir orçamento por mensagem ou em victum.pt).
- Hashtags: 5 a 8, relevantes, na última linha (ex.: #metalomecanica #manutencaoindustrial #torneiro #vilaverde #braga).`;

async function claude(key: string, content: unknown[], system: string, max = 1200) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: max, system, messages: [{ role: "user", content }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message ?? `Erro ${r.status}`);
  return (j.content ?? []).filter((x: any) => x.type === "text").map((x: any) => x.text).join("").trim();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const t = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(t);
  const email = u.user?.email?.toLowerCase();
  const { data: a } = email ? await db.from("redes_admins").select("email").eq("email", email).maybeSingle() : { data: null };
  if (!a) return json({ erro: "Sem acesso" }, 401);

  const b = await req.json().catch(() => ({}));
  const { data: cr } = await db.from("redes_config").select("key,value");
  const c = Object.fromEntries((cr ?? []).map((r) => [r.key, r.value ?? ""])) as Record<string, string>;

  try {
    if (["editar_imagem", "criar_imagem", "animar", "animar_estado"].includes(b.acao)) {
      if (!c.gemini_key) return json({ erro: "Falta a chave do Google Gemini (Definições)" }, 400);
      return json(await gemini(b, c));
    }
    const k = { value: c.anthropic_key };
    if (!k.value) return json({ erro: "Falta a chave do Claude (Definições)" }, 400);
    if (b.acao === "reel_textos") {
      const content: unknown[] = (b.imagens ?? []).slice(0, 8).map((url: string) => ({ type: "image", source: { type: "url", url } }));
      content.push({ type: "text", text: `Vou montar um Reel vertical com estas ${(b.imagens ?? []).length} fotos, por esta ordem, cerca de 2,5 segundos cada.
Notas do Nuno: ${b.notas || "(nenhuma)"}
Escreve um texto curto para aparecer por cima de cada foto (máx. 7 palavras cada, conta uma pequena história do trabalho: problema → processo → resultado) e a legenda da publicação.
Responde APENAS com JSON válido: {"textos":["...","..."],"legenda":"..."}` });
      const txt = await claude(k.value, content, VICTUM, 1500);
      const m = txt.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("A IA não devolveu os textos. Tenta outra vez.");
      return json(JSON.parse(m[0]));
    }
    if (b.acao === "legenda") {
      const content: unknown[] = (b.imagens ?? []).slice(0, 6).map((url: string) => ({ type: "image", source: { type: "url", url } }));
      content.push({
        type: "text",
        text: `Escreve a legenda de uma publicação para Facebook e Instagram sobre este trabalho.
Notas do Nuno (dono da oficina): ${b.notas || "(sem notas, usa só o que se vê nas fotos)"}
${b.atual ? `Legenda atual, para melhorar: ${b.atual}\n` : ""}Devolve só a legenda, pronta a publicar.`,
      });
      return json({ legenda: await claude(k.value, content, VICTUM) });
    }
    if (b.acao === "carrossel") {
      const txt = await claude(k.value, [{
        type: "text",
        text: `Cria um carrossel técnico (5 a 7 diapositivos) para Instagram/Facebook.
Tema: ${b.tema}
Notas do Nuno: ${b.notas || "(nenhuma)"}
Estrutura: 1.º diapositivo = capa (título forte, máx. 8 palavras, e subtítulo curto); do meio = um ponto por diapositivo (título máx. 7 palavras, texto máx. 28 palavras); último = chamada à ação (título e texto curto a convidar a contactar a Victum).
Responde APENAS com JSON válido, sem markdown:
{"slides":[{"tipo":"capa","titulo":"...","texto":"..."},{"tipo":"ponto","titulo":"...","texto":"..."},{"tipo":"final","titulo":"...","texto":"..."}],"legenda":"legenda completa com hashtags"}`,
      }], VICTUM, 2500);
      const m = txt.match(/\{[\s\S]*\}/);
      if (!m) throw new Error("A IA não devolveu o carrossel no formato certo. Tenta outra vez.");
      return json(JSON.parse(m[0]));
    }
    return json({ erro: "Ação desconhecida" }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
});

/* ---------------- Google Gemini: imagens e vídeo ---------------- */
const GB = "https://generativelanguage.googleapis.com/v1beta";

async function modelos(c: Record<string, string>) {
  if (c.gemini_modelos) return JSON.parse(c.gemini_modelos);
  const r = await fetch(`${GB}/models?pageSize=1000&key=${c.gemini_key}`);
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message ?? "Google: erro a listar modelos");
  const ms = (j.models ?? []) as any[];
  const nome = (m: any) => String(m.name).replace("models/", "");
  const img = ms.filter((m) => /image/.test(m.name) && /gemini/.test(m.name) && (m.supportedGenerationMethods ?? []).includes("generateContent"));
  img.sort((a, b) => score(nome(b)) - score(nome(a)));
  const veo = ms.filter((m) => /veo/.test(m.name) && (m.supportedGenerationMethods ?? []).includes("predictLongRunning"));
  veo.sort((a, b) => scoreV(nome(b)) - scoreV(nome(a)));
  const out = { imagem: img[0] ? nome(img[0]) : "gemini-2.5-flash-image", video: veo[0] ? nome(veo[0]) : "veo-3.1-fast-generate-preview" };
  await db.from("redes_config").upsert({ key: "gemini_modelos", value: JSON.stringify(out) });
  return out;
}
function versao(n: string) { const m = n.match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; }
function score(n: string) { return versao(n) * 10 + (/flash/.test(n) ? 3 : 0) - (/lite/.test(n) ? 2 : 0) - (/pro/.test(n) ? 1 : 0) - (/exp/.test(n) ? 5 : 0); }
function scoreV(n: string) { return versao(n) * 10 + (/fast/.test(n) ? 3 : 0) - (/lite/.test(n) ? 1 : 0); }

async function b64(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("Não consegui abrir a imagem");
  const buf = new Uint8Array(await r.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { data: btoa(s), mime: r.headers.get("content-type") || "image/jpeg" };
}
async function guardar(bytes: Uint8Array, ext: string, mime: string) {
  const d = new Date();
  const path = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}/ia-${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from("redes").upload(path, bytes, { contentType: mime });
  if (error) throw new Error(error.message);
  return db.storage.from("redes").getPublicUrl(path).data.publicUrl;
}
function de64(s: string) { return Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)); }

const REGRA_PECA = "MUITO IMPORTANTE: é uma fotografia real de um trabalho de metalomecânica. Não alteres a peça, a máquina, as medidas, as roscas, as soldaduras, os furos nem as superfícies maquinadas. Mantém a mesma perspetiva e a mesma peça, só mexe no que for pedido (fundo, luz, cor, enquadramento). Sem texto nem marcas de água.";

async function gemini(b: any, c: Record<string, string>) {
  const md = await modelos(c);
  const key = c.gemini_key;
  if (b.acao === "editar_imagem" || b.acao === "criar_imagem") {
    const parts: unknown[] = [];
    if (b.acao === "editar_imagem") {
      const im = await b64(b.url);
      parts.push({ inline_data: { mime_type: im.mime, data: im.data } });
      parts.push({ text: `${b.instrucao}\n\n${REGRA_PECA}` });
    } else {
      parts.push({ text: `${b.instrucao}\n\nImagem fotográfica realista para as redes sociais de uma oficina industrial de metalomecânica em Portugal. Estilo sóbrio, luz natural, tons escuros com apontamentos cor de cobre. Sem texto, sem logótipos, sem pessoas reconhecíveis.` });
    }
    const r = await fetch(`${GB}/models/${md.imagem}:generateContent?key=${key}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: b.formato || "4:5" } } }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error("Google: " + (j.error?.message ?? r.status));
    const p = (j.candidates?.[0]?.content?.parts ?? []).find((x: any) => x.inlineData || x.inline_data);
    if (!p) throw new Error("A IA não devolveu imagem (pode ter recusado o pedido). Tenta descrever de outra forma.");
    const d = p.inlineData ?? p.inline_data;
    return { url: await guardar(de64(d.data), "png", d.mimeType ?? d.mime_type ?? "image/png") };
  }
  if (b.acao === "animar") {
    const im = await b64(b.url);
    const r = await fetch(`${GB}/models/${md.video}:predictLongRunning?key=${key}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        instances: [{ prompt: `${b.instrucao || "Movimento de câmara lento e suave à volta da peça, luz de oficina."} Mantém a peça exatamente igual à foto. Sem texto.`, image: { bytesBase64Encoded: im.data, mimeType: im.mime } }],
        parameters: { aspectRatio: "9:16" },
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error("Google: " + (j.error?.message ?? r.status));
    return { operacao: j.name };
  }
  if (b.acao === "animar_estado") {
    const r = await fetch(`${GB}/${b.operacao}?key=${key}`);
    const j = await r.json();
    if (!r.ok) throw new Error("Google: " + (j.error?.message ?? r.status));
    if (!j.done) return { pronto: false };
    if (j.error) throw new Error("Google: " + j.error.message);
    const s = j.response?.generateVideoResponse?.generatedSamples?.[0]?.video ?? j.response?.generatedVideos?.[0]?.video;
    if (!s?.uri) throw new Error("O vídeo não foi gerado (pode ter sido bloqueado). Tenta outra foto ou descrição.");
    const v = await fetch(s.uri + (s.uri.includes("?") ? "&" : "?") + "key=" + key);
    if (!v.ok) throw new Error("Não consegui descarregar o vídeo do Google");
    return { pronto: true, url: await guardar(new Uint8Array(await v.arrayBuffer()), "mp4", "video/mp4") };
  }
  throw new Error("Ação desconhecida");
}

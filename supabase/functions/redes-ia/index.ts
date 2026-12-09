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

  const { data: k } = await db.from("redes_config").select("value").eq("key", "anthropic_key").maybeSingle();
  if (!k?.value) return json({ erro: "Falta a chave do Claude (Definições)" }, 400);
  const b = await req.json().catch(() => ({}));

  try {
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

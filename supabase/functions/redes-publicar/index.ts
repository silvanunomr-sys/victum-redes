// Publica no Facebook e Instagram as publicações agendadas da Victum.
// Chamado pelo cron (cabeçalho x-cron-key) a cada 5 minutos, ou pela app ("Publicar agora").
import { createClient } from "npm:@supabase/supabase-js@2";

const G = "https://graph.facebook.com/v24.0";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

async function cfg(): Promise<Record<string, string>> {
  const { data } = await db.from("redes_config").select("key,value");
  return Object.fromEntries((data ?? []).map((r) => [r.key, r.value ?? ""]));
}

async function isAdmin(req: Request): Promise<boolean> {
  const t = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!t) return false;
  const { data } = await db.auth.getUser(t);
  const email = data.user?.email?.toLowerCase();
  if (!email) return false;
  const { data: a } = await db.from("redes_admins").select("email").eq("email", email).maybeSingle();
  return !!a;
}

async function gpost(path: string, params: Record<string, unknown>, token: string) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    body.set(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  body.set("access_token", token);
  const r = await fetch(`${G}/${path}`, { method: "POST", body });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(`${path}: ${j.error?.message ?? r.status}`);
  return j;
}
async function gget(path: string, token: string) {
  const r = await fetch(`${G}/${path}${path.includes("?") ? "&" : "?"}access_token=${token}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(`${path}: ${j.error?.message ?? r.status}`);
  return j;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function publicarFacebook(p: any, c: Record<string, string>) {
  const page = c.fb_page_id, tok = c.meta_page_token;
  if (!p.imagens.length) return (await gpost(`${page}/feed`, { message: p.legenda }, tok)).id;
  if (p.imagens.length === 1) {
    const j = await gpost(`${page}/photos`, { url: p.imagens[0], message: p.legenda, published: "true" }, tok);
    return j.post_id ?? j.id;
  }
  const ids: string[] = [];
  for (const url of p.imagens) {
    const j = await gpost(`${page}/photos`, { url, published: "false" }, tok);
    ids.push(j.id);
  }
  const j = await gpost(`${page}/feed`, {
    message: p.legenda,
    attached_media: ids.map((id) => ({ media_fbid: id })),
  }, tok);
  return j.id;
}

async function esperarContentor(id: string, tok: string) {
  for (let i = 0; i < 20; i++) {
    const s = await gget(`${id}?fields=status_code`, tok);
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`Instagram recusou a imagem (${s.status_code})`);
    await sleep(3000);
  }
  throw new Error("Instagram demorou demasiado a processar as imagens");
}

async function publicarInstagram(p: any, c: Record<string, string>) {
  const ig = c.ig_user_id, tok = c.meta_page_token;
  if (!p.imagens.length) throw new Error("O Instagram precisa de pelo menos uma imagem");
  let creation: string;
  if (p.imagens.length === 1) {
    creation = (await gpost(`${ig}/media`, { image_url: p.imagens[0], caption: p.legenda }, tok)).id;
  } else {
    const kids: string[] = [];
    for (const url of p.imagens.slice(0, 10)) {
      const k = (await gpost(`${ig}/media`, { image_url: url, is_carousel_item: "true" }, tok)).id;
      kids.push(k);
    }
    for (const k of kids) await esperarContentor(k, tok);
    creation = (await gpost(`${ig}/media`, { media_type: "CAROUSEL", children: kids.join(","), caption: p.legenda }, tok)).id;
  }
  await esperarContentor(creation, tok);
  return (await gpost(`${ig}/media_publish`, { creation_id: creation }, tok)).id;
}

async function publicar(p: any, c: Record<string, string>) {
  const erros: string[] = [];
  let fb = p.fb_post_id, ig = p.ig_media_id;
  if (p.redes.includes("facebook") && !fb) {
    try { fb = await publicarFacebook(p, c); } catch (e) { erros.push("Facebook: " + (e as Error).message); }
  }
  if (p.redes.includes("instagram") && !ig) {
    try { ig = await publicarInstagram(p, c); } catch (e) { erros.push("Instagram: " + (e as Error).message); }
  }
  const upd = {
    fb_post_id: fb, ig_media_id: ig,
    estado: erros.length ? "erro" : "publicado",
    erro: erros.join(" | ") || null,
    publicado_em: erros.length ? null : new Date().toISOString(),
  };
  await db.from("redes_posts").update(upd).eq("id", p.id);
  return { id: p.id, ...upd };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const c = await cfg();
  const viaCron = !!c.cron_key && req.headers.get("x-cron-key") === c.cron_key;
  if (!viaCron && !(await isAdmin(req))) return new Response("Sem acesso", { status: 401, headers: cors });
  if (!c.meta_page_token) {
    return Response.json({ erro: "Facebook/Instagram ainda não ligados (Definições)" }, { status: 400, headers: cors });
  }
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  let q = db.from("redes_posts").update({ estado: "a_publicar", erro: null });
  if (body.id && !viaCron) q = q.eq("id", body.id).in("estado", ["rascunho", "agendado", "erro"]);
  else q = q.eq("estado", "agendado").lte("agendado_para", new Date().toISOString());
  const { data: posts, error } = await q.select();
  if (error) return Response.json({ erro: error.message }, { status: 500, headers: cors });
  const res = [];
  for (const p of posts ?? []) res.push(await publicar(p, c));
  return Response.json({ publicados: res }, { headers: cors });
});

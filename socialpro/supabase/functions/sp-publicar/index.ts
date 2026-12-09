// Publica no Facebook e Instagram de cada empresa. Chamado pelo cron a cada 5 min ou por "Publicar agora".
import { db, json, servir, utilizador, papel, G, Erro } from "./_comum.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function gpost(path: string, params: Record<string, unknown>, token: string) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null) body.set(k, typeof v === "string" ? v : JSON.stringify(v));
  body.set("access_token", token);
  const r = await fetch(`${G}/${path}`, { method: "POST", body });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.error_user_msg || j.error?.message || String(r.status));
  return j;
}
async function gget(path: string, token: string) {
  const r = await fetch(`${G}/${path}${path.includes("?") ? "&" : "?"}access_token=${token}`);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message ?? String(r.status));
  return j;
}

type Conta = { externo_id: string; token: string };

async function facebook(p: any, c: Conta) {
  if (p.video) return (await gpost(`${c.externo_id}/videos`, { file_url: p.video, description: p.legenda }, c.token)).id;
  if (!p.imagens.length) return (await gpost(`${c.externo_id}/feed`, { message: p.legenda }, c.token)).id;
  if (p.imagens.length === 1) { const j = await gpost(`${c.externo_id}/photos`, { url: p.imagens[0], message: p.legenda }, c.token); return j.post_id ?? j.id; }
  const ids: string[] = [];
  for (const url of p.imagens) ids.push((await gpost(`${c.externo_id}/photos`, { url, published: "false" }, c.token)).id);
  return (await gpost(`${c.externo_id}/feed`, { message: p.legenda, attached_media: ids.map((id) => ({ media_fbid: id })) }, c.token)).id;
}

async function pronto(id: string, tok: string) {
  const s = await gget(`${id}?fields=status_code,status`, tok);
  if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`o Instagram recusou o ficheiro (${s.status ?? s.status_code})`);
  return s.status_code === "FINISHED";
}
async function esperar(id: string, tok: string, n = 20, ms = 3000) {
  for (let i = 0; i < n; i++) { if (await pronto(id, tok)) return true; await sleep(ms); }
  return false;
}

async function instagram(p: any, c: Conta) {
  const ig = c.externo_id, tok = c.token;
  if (p.video) {
    let cont = p.ig_container;
    if (!cont) {
      cont = (await gpost(`${ig}/media`, { media_type: "REELS", video_url: p.video, caption: p.legenda, share_to_feed: "true" }, tok)).id;
      await db.from("sp_posts").update({ ig_container: cont }).eq("id", p.id);
    }
    if (!(await esperar(cont, tok, 10, 5000))) return null; // continua no próximo ciclo
    return (await gpost(`${ig}/media_publish`, { creation_id: cont }, tok)).id;
  }
  if (!p.imagens.length) throw new Error("o Instagram precisa de imagem");
  let cont: string;
  if (p.imagens.length === 1) cont = (await gpost(`${ig}/media`, { image_url: p.imagens[0], caption: p.legenda }, tok)).id;
  else {
    const kids: string[] = [];
    for (const url of p.imagens.slice(0, 10)) kids.push((await gpost(`${ig}/media`, { image_url: url, is_carousel_item: "true" }, tok)).id);
    for (const k of kids) if (!(await esperar(k, tok))) throw new Error("o Instagram demorou demasiado");
    cont = (await gpost(`${ig}/media`, { media_type: "CAROUSEL", children: kids.join(","), caption: p.legenda }, tok)).id;
  }
  if (!(await esperar(cont, tok))) throw new Error("o Instagram demorou demasiado");
  return (await gpost(`${ig}/media_publish`, { creation_id: cont }, tok)).id;
}

async function publicar(p: any) {
  const { data: cs } = await db.from("sp_contas").select("rede,externo_id,token").eq("empresa_id", p.empresa_id);
  const conta = (r: string) => (cs ?? []).find((c) => c.rede === r) as Conta | undefined;
  const erros: string[] = [];
  let fb = p.fb_post_id, ig = p.ig_media_id, pendente = false;
  if (p.redes.includes("facebook") && !fb) {
    const c = conta("facebook");
    if (!c) erros.push("Facebook não está ligado");
    else try { fb = await facebook(p, c); } catch (e) { erros.push("Facebook: " + (e as Error).message); }
  }
  if (p.redes.includes("instagram") && !ig) {
    const c = conta("instagram");
    if (!c) erros.push("Instagram não está ligado");
    else try { ig = await instagram(p, c); if (!ig) pendente = true; } catch (e) { erros.push("Instagram: " + (e as Error).message); }
  }
  if (pendente && !erros.length) {
    await db.from("sp_posts").update({ fb_post_id: fb }).eq("id", p.id);
    return { id: p.id, estado: "a_publicar", nota: "O Instagram ainda está a processar o vídeo; sai nos próximos minutos." };
  }
  const upd: Record<string, unknown> = {
    fb_post_id: fb, ig_media_id: ig, estado: erros.length ? "erro" : "publicado",
    erro: erros.join(" | ") || null, publicado_em: erros.length ? null : new Date().toISOString(),
  };
  if (erros.length) upd.ig_container = null;
  await db.from("sp_posts").update(upd).eq("id", p.id);
  return { id: p.id, ...upd };
}

servir(async (req) => {
  const b = await req.json().catch(() => ({}));
  const { data: k } = await db.from("sp_config").select("value").eq("key", "cron_key").single();
  const viaCron = req.headers.get("x-cron-key") === k?.value;
  let posts: any[] = [];
  if (viaCron) {
    const { data } = await db.from("sp_posts").update({ estado: "a_publicar", erro: null })
      .eq("estado", "agendado").lte("agendado_para", new Date().toISOString()).select();
    const { data: pend } = await db.from("sp_posts").select("*").eq("estado", "a_publicar").not("ig_container", "is", null);
    posts = (data ?? []).concat((pend ?? []).filter((x) => !(data ?? []).some((d) => d.id === x.id)));
  } else {
    const u = await utilizador(req);
    const { data: p0 } = await db.from("sp_posts").select("empresa_id").eq("id", b.id).maybeSingle();
    if (!p0) throw new Erro("Publicação não encontrada", 404);
    await papel(u.id, p0.empresa_id);
    const { data } = await db.from("sp_posts").update({ estado: "a_publicar", erro: null })
      .eq("id", b.id).in("estado", ["rascunho", "agendado", "erro"]).select();
    posts = data ?? [];
  }
  const res = [];
  for (const p of posts) res.push(await publicar(p));
  return json({ publicados: res });
});

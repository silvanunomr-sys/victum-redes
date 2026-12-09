// "Ligar Facebook e Instagram" com um botão (Facebook Login).
// Usa a app Meta da plataforma (secrets META_APP_ID, META_APP_SECRET e, opcional, META_CONFIG_ID).
import { db, json, env, servir, utilizador, papel, APP_URL, G, Erro } from "./_comum.ts";

const SCOPES = "pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish,business_management";

async function g(path: string) {
  const r = await fetch(`${G}/${path}`);
  const j = await r.json();
  if (j.error) throw new Erro("Facebook: " + j.error.message, 400);
  return j;
}

servir(async (req) => {
  const u = await utilizador(req);
  const b = await req.json().catch(() => ({}));
  const appId = env("META_APP_ID"), secret = env("META_APP_SECRET");
  const redirect = APP_URL() + "/";

  if (b.acao === "inicio") {
    if ((await papel(u.id, b.empresa_id)) !== "dono") throw new Erro("Só o dono da empresa pode ligar as redes.", 403);
    if (!appId) throw new Erro("A ligação ao Facebook ainda não está ativa na plataforma.", 503);
    const estado = crypto.randomUUID().replace(/-/g, "");
    await db.from("sp_oauth").delete().lt("criado_em", new Date(Date.now() - 3600e3).toISOString());
    await db.from("sp_oauth").insert({ estado, empresa_id: b.empresa_id, user_id: u.id });
    const q = new URLSearchParams({ client_id: appId, redirect_uri: redirect, state: "meta_" + estado, response_type: "code" });
    if (env("META_CONFIG_ID")) q.set("config_id", env("META_CONFIG_ID")); else q.set("scope", SCOPES);
    return json({ url: `https://www.facebook.com/v24.0/dialog/oauth?${q}` });
  }

  if (b.acao === "trocar") {
    const estado = String(b.estado ?? "").replace(/^meta_/, "");
    const { data: o } = await db.from("sp_oauth").select("*").eq("estado", estado).maybeSingle();
    if (!o || o.user_id !== u.id) throw new Erro("Ligação expirada. Carrega outra vez em “Ligar Facebook e Instagram”.");
    const t = await g(`oauth/access_token?client_id=${appId}&client_secret=${secret}&redirect_uri=${encodeURIComponent(redirect)}&code=${encodeURIComponent(b.code)}`);
    const ll = await g(`oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}&client_secret=${secret}&fb_exchange_token=${t.access_token}`);
    const acc = await g(`me/accounts?fields=id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}&limit=100&access_token=${ll.access_token}`);
    const paginas = (acc.data ?? []).map((p: any) => ({
      id: p.id, nome: p.name, token: p.access_token, foto: p.picture?.data?.url ?? null,
      ig: p.instagram_business_account ? { id: p.instagram_business_account.id, nome: p.instagram_business_account.username, foto: p.instagram_business_account.profile_picture_url ?? null } : null,
    }));
    await db.from("sp_oauth").update({ token_utilizador: ll.access_token, paginas }).eq("estado", estado);
    if (!paginas.length) throw new Erro("Não encontrei páginas de Facebook nesta conta. Confirma que és administrador da página e que a escolheste ao dar permissões.");
    return json({ empresa_id: o.empresa_id, paginas: paginas.map(({ token: _t, ...p }: any) => p) });
  }

  if (b.acao === "escolher") {
    const estado = String(b.estado ?? "").replace(/^meta_/, "");
    const { data: o } = await db.from("sp_oauth").select("*").eq("estado", estado).maybeSingle();
    if (!o || o.user_id !== u.id) throw new Erro("Ligação expirada. Tenta outra vez.");
    const p = (o.paginas ?? []).find((x: any) => x.id === b.pagina_id);
    if (!p) throw new Erro("Página inválida.");
    await db.from("sp_contas").upsert({ empresa_id: o.empresa_id, rede: "facebook", externo_id: p.id, nome: p.nome, foto_url: p.foto, token: p.token, ligado_em: new Date().toISOString() }, { onConflict: "empresa_id,rede" });
    if (p.ig) await db.from("sp_contas").upsert({ empresa_id: o.empresa_id, rede: "instagram", externo_id: p.ig.id, nome: p.ig.nome, foto_url: p.ig.foto, token: p.token, ligado_em: new Date().toISOString() }, { onConflict: "empresa_id,rede" });
    else await db.from("sp_contas").delete().eq("empresa_id", o.empresa_id).eq("rede", "instagram");
    await db.from("sp_oauth").delete().eq("estado", estado);
    return json({ ok: true, facebook: p.nome, instagram: p.ig?.nome ?? null });
  }

  if (b.acao === "verificar") {
    await papel(u.id, b.empresa_id);
    const { data: cs } = await db.from("sp_contas").select("rede,externo_id,token").eq("empresa_id", b.empresa_id);
    const out: Record<string, string> = {};
    for (const c of cs ?? []) {
      try { await g(`${c.externo_id}?fields=id&access_token=${c.token}`); out[c.rede] = "ok"; }
      catch (e) { out[c.rede] = (e as Error).message; }
    }
    return json(out);
  }
  throw new Erro("Ação desconhecida");
});

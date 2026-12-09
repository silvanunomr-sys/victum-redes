// Definições da app de redes sociais da Victum: ligação ao Facebook/Instagram e chaves de IA.
// As chaves ficam só no servidor; a app só vê se estão definidas.
import { createClient } from "npm:@supabase/supabase-js@2";

const G = "https://graph.facebook.com/v24.0";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (b: unknown, s = 200) => Response.json(b, { status: s, headers: cors });

async function isAdmin(req: Request) {
  const t = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data } = await db.auth.getUser(t);
  const email = data.user?.email?.toLowerCase();
  if (!email) return false;
  const { data: a } = await db.from("redes_admins").select("email").eq("email", email).maybeSingle();
  return !!a;
}
async function cfg() {
  const { data } = await db.from("redes_config").select("key,value");
  return Object.fromEntries((data ?? []).map((r) => [r.key, r.value ?? ""])) as Record<string, string>;
}
async function set(key: string, value: string) {
  await db.from("redes_config").upsert({ key, value, updated_at: new Date().toISOString() });
}
async function g(path: string) {
  const r = await fetch(`${G}/${path}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!(await isAdmin(req))) return json({ erro: "Sem acesso" }, 401);
  const b = await req.json().catch(() => ({}));
  const c = await cfg();
  try {
    if (b.acao === "estado") {
      const out: Record<string, unknown> = { claude: !!c.anthropic_key, gemini: !!c.gemini_key, meta: !!c.meta_page_token };
      if (c.meta_page_token) {
        try {
          const p = await g(`${c.fb_page_id}?fields=name&access_token=${c.meta_page_token}`);
          out.pagina = p.name;
          const i = await g(`${c.ig_user_id}?fields=username&access_token=${c.meta_page_token}`);
          out.instagram = i.username;
        } catch (e) { out.meta_erro = (e as Error).message; }
      }
      return json(out);
    }
    if (b.acao === "claude") {
      const k = String(b.chave ?? "").trim();
      if (!k.startsWith("sk-ant-")) return json({ erro: "A chave do Claude começa por sk-ant-" }, 400);
      await set("anthropic_key", k);
      return json({ ok: true });
    }
    if (b.acao === "gemini") {
      const k = String(b.chave ?? "").trim();
      const t = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=5&key=${k}`);
      if (!t.ok) return json({ erro: "O Google não aceitou esta chave." }, 400);
      await set("gemini_key", k);
      await set("gemini_modelos", "");
      return json({ ok: true });
    }
    if (b.acao === "meta") {
      // Troca o token de utilizador (Graph API Explorer) por um token de página que não expira.
      let user = String(b.token ?? "").trim();
      const appId = String(b.app_id ?? "").trim(), secret = String(b.app_secret ?? "").trim();
      if (!user) return json({ erro: "Falta o token" }, 400);
      if (appId && secret) {
        const ll = await g(`oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}&client_secret=${secret}&fb_exchange_token=${user}`);
        user = ll.access_token;
      }
      let pageToken = "";
      try {
        const acc = await g(`me/accounts?fields=id,name,access_token&limit=100&access_token=${user}`);
        pageToken = (acc.data ?? []).find((p: any) => p.id === c.fb_page_id)?.access_token ?? "";
      } catch (_) { /* pode já ser um token de página */ }
      if (!pageToken) {
        const me = await g(`me?fields=id&access_token=${user}`);
        if (me.id === c.fb_page_id) pageToken = user;
      }
      if (!pageToken) return json({ erro: "Este token não dá acesso à página Victum. Escolhe a página ao gerar o token." }, 400);
      const p = await g(`${c.fb_page_id}?fields=name,instagram_business_account{id,username}&access_token=${pageToken}`);
      await set("meta_page_token", pageToken);
      if (p.instagram_business_account?.id) await set("ig_user_id", p.instagram_business_account.id);
      return json({ ok: true, pagina: p.name, instagram: p.instagram_business_account?.username ?? null });
    }
    return json({ erro: "Ação desconhecida" }, 400);
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
});

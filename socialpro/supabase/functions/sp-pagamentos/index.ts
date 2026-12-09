// Planos e pagamentos (Stripe). Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET.
// Os preços de cada plano ficam em sp_planos.stripe_price.
import { db, json, env, servir, utilizador, papel, empresa, APP_URL, Erro } from "./_comum.ts";

async function stripe(path: string, params: Record<string, string> = {}, method = "POST") {
  const key = env("STRIPE_SECRET_KEY");
  if (!key) throw new Erro("Os pagamentos ainda não estão ativos na plataforma.", 503);
  const r = await fetch(`https://api.stripe.com/v1/${path}${method === "GET" ? "?" + new URLSearchParams(params) : ""}`, {
    method, headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body: method === "GET" ? undefined : new URLSearchParams(params),
  });
  const j = await r.json();
  if (!r.ok) throw new Erro("Stripe: " + (j.error?.message ?? r.status), 502);
  return j;
}

async function assinaturaValida(req: Request, corpo: string) {
  const sig = req.headers.get("stripe-signature") ?? "";
  const parts = Object.fromEntries(sig.split(",").map((s) => s.split("=") as [string, string]));
  const t = parts.t, v1 = sig.split(",").filter((s) => s.startsWith("v1=")).map((s) => s.slice(3));
  if (!t || !v1.length) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 600) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env("STRIPE_WEBHOOK_SECRET")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${t}.${corpo}`)));
  const hex = [...mac].map((x) => x.toString(16).padStart(2, "0")).join("");
  return v1.includes(hex);
}

async function planoDoPreco(price: string) {
  const { data } = await db.from("sp_planos").select("*").eq("stripe_price", price).maybeSingle();
  return data;
}
async function aplicarPlano(empresaId: string, price: string, sub: string | null, renovar: boolean) {
  const p = await planoDoPreco(price);
  if (!p) return;
  const upd: Record<string, unknown> = { plano: p.id };
  if (sub) upd.stripe_subscricao = sub;
  if (renovar) { upd.creditos = p.creditos_mes; upd.creditos_renovam_em = new Date(Date.now() + 31 * 864e5).toISOString(); }
  await db.from("sp_empresas").update(upd).eq("id", empresaId);
}

servir(async (req) => {
  const url = new URL(req.url);
  if (url.searchParams.get("webhook") === "1") {
    const corpo = await req.text();
    if (!(await assinaturaValida(req, corpo))) return new Response("assinatura inválida", { status: 400 });
    const ev = JSON.parse(corpo), o = ev.data.object;
    if (ev.type === "invoice.paid" && o.subscription) {
      const sub = await stripe(`subscriptions/${o.subscription}`, {}, "GET");
      const emp = sub.metadata?.empresa_id;
      if (emp) await aplicarPlano(emp, sub.items.data[0].price.id, sub.id, true);
    }
    if (ev.type === "customer.subscription.updated") {
      const emp = o.metadata?.empresa_id;
      if (emp && o.status === "active") await aplicarPlano(emp, o.items.data[0].price.id, o.id, false);
    }
    if (ev.type === "customer.subscription.deleted") {
      const emp = o.metadata?.empresa_id;
      if (emp) await db.from("sp_empresas").update({ plano: "gratis", stripe_subscricao: null }).eq("id", emp);
    }
    return json({ ok: true });
  }

  const u = await utilizador(req);
  const b = await req.json().catch(() => ({}));
  if ((await papel(u.id, b.empresa_id)) !== "dono") throw new Erro("Só o dono da empresa pode gerir o plano.", 403);
  const e = await empresa(b.empresa_id);
  let cliente = e.stripe_customer;
  if (!cliente) {
    cliente = (await stripe("customers", { email: u.email ?? "", name: e.nome, "metadata[empresa_id]": e.id })).id;
    await db.from("sp_empresas").update({ stripe_customer: cliente }).eq("id", e.id);
  }
  if (b.acao === "checkout") {
    const { data: p } = await db.from("sp_planos").select("*").eq("id", b.plano).single();
    if (!p?.stripe_price) throw new Erro("Este plano ainda não está à venda.");
    if (e.stripe_subscricao) throw new Erro("Já tens uma subscrição. Usa “Gerir pagamento” para mudar de plano.");
    const s = await stripe("checkout/sessions", {
      mode: "subscription", customer: cliente,
      "line_items[0][price]": p.stripe_price, "line_items[0][quantity]": "1",
      "subscription_data[metadata][empresa_id]": e.id, "metadata[empresa_id]": e.id,
      success_url: APP_URL() + "/?pago=1", cancel_url: APP_URL() + "/?pago=0",
      allow_promotion_codes: "true", locale: "pt",
    });
    return json({ url: s.url });
  }
  if (b.acao === "portal") {
    const s = await stripe("billing_portal/sessions", { customer: cliente, return_url: APP_URL() + "/" });
    return json({ url: s.url });
  }
  throw new Erro("Ação desconhecida");
});

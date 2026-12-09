// Código comum às funções do SocialPro (nome provisório).
import { createClient } from "npm:@supabase/supabase-js@2";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key, stripe-signature",
};
export const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
export const json = (b: unknown, s = 200) => Response.json(b, { status: s, headers: cors });
export const env = (k: string) => Deno.env.get(k) ?? "";
export const APP_URL = () => (env("APP_URL") || "https://victum-redes.netlify.app").replace(/\/$/, "");
export const G = "https://graph.facebook.com/v24.0";

export class Erro extends Error { constructor(m: string, public estado = 400) { super(m); } }

export async function utilizador(req: Request) {
  const t = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!t) throw new Erro("Sessão expirada. Entra outra vez.", 401);
  const { data } = await db.auth.getUser(t);
  if (!data.user) throw new Erro("Sessão expirada. Entra outra vez.", 401);
  return data.user;
}

export async function papel(userId: string, empresaId: string) {
  if (!empresaId) throw new Erro("Falta a empresa.");
  const { data } = await db.from("sp_membros").select("papel").eq("empresa_id", empresaId).eq("user_id", userId).maybeSingle();
  if (!data) throw new Erro("Sem acesso a esta empresa.", 403);
  return data.papel as "dono" | "editor";
}

export async function empresa(id: string) {
  const { data, error } = await db.from("sp_empresas").select("*").eq("id", id).single();
  if (error) throw new Erro("Empresa não encontrada.", 404);
  return data;
}

// Créditos: gasta antes de chamar a IA; devolve se a IA falhar.
export async function gastar(empresaId: string, userId: string, acao: string, n: number) {
  const { data, error } = await db.rpc("sp_gastar", { p_empresa: empresaId, p_user: userId, p_acao: acao, p_n: n });
  if (error) throw new Erro(error.message, 500);
  if (data < 0) throw new Erro(`Sem créditos suficientes (precisas de ${n}). Muda de plano em Definições → Plano.`, 402);
  return data as number;
}
export async function devolver(empresaId: string, userId: string, acao: string, n: number) {
  const e = await empresa(empresaId);
  await db.from("sp_empresas").update({ creditos: e.creditos + n }).eq("id", empresaId);
  await db.from("sp_uso").insert({ empresa_id: empresaId, user_id: userId, acao: acao + " (devolvido)", creditos: n });
}

export function servir(fn: (req: Request) => Promise<Response>) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    try { return await fn(req); }
    catch (e) {
      const err = e as Erro;
      return json({ erro: err.message ?? String(e) }, err.estado ?? 500);
    }
  });
}

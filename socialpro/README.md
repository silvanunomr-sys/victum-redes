# SocialPro (nome provisório)

Redes sociais para qualquer empresa: fotos, antes/depois, carrosséis, vídeos e Reels, com IA, agendados e publicados no Facebook e Instagram.

- `web/` — app (PWA) estática. Publicada na Netlify.
- `supabase/migrations/` — base de dados multi-empresa (tabelas `sp_*`, RLS, créditos).
- `supabase/functions/` — `sp-publicar` (cron 5 min), `sp-ia` (Claude + Gemini/Veo, com créditos), `sp-meta` (Ligar Facebook/Instagram), `sp-pagamentos` (Stripe + webhook `?webhook=1`).

## Secrets das funções (Supabase → Edge Functions → Secrets)
`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID` (opcional), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `APP_URL`.

## Planos
Tabela `sp_planos` (grátis 15, base 19 € / 150, pro 39 € / 400 créditos). Preencher `stripe_price` com o ID do preço no Stripe.

# entreno-mcp

Conecta **intervals.icu** y/o **Garmin** a Claude con tu propio servidor MCP en Cloudflare. Es gratis, privado y funciona desde claude.ai, el celular o cualquier cliente MCP remoto.

> *English summary at the bottom.*

Cada persona despliega **su propia copia** en su cuenta de Cloudflare, con sus propias keys. Nadie más ve tus datos, ni siquiera quien escribió este código.

## Módulos

Pones solo las keys de lo que quieres conectar. El servidor activa cada módulo si encuentra su key:

| Módulo | Key | Herramientas |
|---|---|---|
| **intervals.icu** | `INTERVALS_API_KEY` | `intervals_actividades`, `intervals_actividad` (con intervalos), `intervals_bienestar` (CTL, ATL, forma, HRV, sueño…), `intervals_calendario`, `intervals_crear_entreno`, `intervals_borrar_evento` |
| **Garmin** | `GARMIN_PERSONAL_API_KEY` | `garmin_bienestar`: estrés, Body Battery, FC en reposo, SpO2, pasos, sueño (fases, puntaje) y HRV, día por día |

Siempre está `ping`, que te dice con qué cuenta estás conectado y qué módulos están activos.

## Seguridad

- **Solo entras tú.** El login es con GitHub y solo pasan los IDs numéricos de GitHub que pongas en `ALLOWED_GITHUB_IDS`. Si lo dejas vacío, no entra nadie.
- **Tus keys no salen de Cloudflare.** Se guardan como secretos del Worker; nunca llegan a Claude ni al código.
- OAuth 2.1 con PKCE, tokens atados a tu servidor (audiencia), sesión de 1 h que se renueva hasta 14 días.
- Solo se aceptan clientes que vuelven a Claude (`claude.ai`, `claude.com`).
- Límite de 30 llamadas por minuto, para que un bucle no haga que te bloqueen la key.
- Las herramientas que escriben (`intervals_crear_entreno`, `intervals_borrar_evento`) están marcadas para que Claude pida permiso antes de usarlas.

## Instalación (unos 15 minutos)

Necesitas: cuenta de [Cloudflare](https://dash.cloudflare.com/sign-up) (gratis), cuenta de GitHub y [Node.js](https://nodejs.org) 20 o más.

### 1. Descarga e instala

```bash
git clone https://github.com/santiagohll1709/entreno-mcp.git
cd entreno-mcp
npm install
npx wrangler login
```

### 2. Crea tu subdominio de Cloudflare

Entra a [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages**. Con solo abrirlo se crea tu subdominio `<algo>.workers.dev`. Tu servidor quedará en:

```
https://entreno-mcp.<tu-subdominio>.workers.dev
```

### 3. Crea el almacenamiento de sesiones

```bash
npx wrangler kv namespace create OAUTH_KV
```

Copia el `id` que sale y ponlo en `wrangler.jsonc`, en lugar de `<ID-DE-TU-KV>`.

### 4. Configura `wrangler.jsonc`

```jsonc
"MCP_RESOURCE": "https://entreno-mcp.<tu-subdominio>.workers.dev/mcp",
"ALLOWED_GITHUB_IDS": "<tu ID numérico de GitHub>",
```

Tu ID numérico (no el nombre de usuario) sale aquí:

```bash
curl -s https://api.github.com/users/<tu-usuario-de-github> | grep '"id"'
```

### 5. Crea la OAuth App de GitHub

En [github.com/settings/applications/new](https://github.com/settings/applications/new):

| Campo | Valor |
|---|---|
| Application name | `entreno-mcp` |
| Homepage URL | `https://entreno-mcp.<tu-subdominio>.workers.dev` |
| Authorization callback URL | `https://entreno-mcp.<tu-subdominio>.workers.dev/callback` |
| Enable Device Flow | sin marcar |

Dale **Register application**, copia el **Client ID** y genera un **client secret**.

### 6. Guarda los secretos

Cada comando te pide el valor; pégalo y Enter (no se ve mientras lo pegas).

```bash
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
openssl rand -hex 32 | npx wrangler secret put COOKIE_ENCRYPTION_KEY
```

Y los de los módulos que quieras (uno o los dos):

```bash
npx wrangler secret put INTERVALS_API_KEY        # intervals.icu → Settings → Developer Settings → API Key
npx wrangler secret put GARMIN_PERSONAL_API_KEY  # tu API key personal de Garmin
```

**Dónde sacar cada key:**

- **intervals.icu:** [intervals.icu](https://intervals.icu) → Settings → Developer Settings → API Key.
- **Garmin:** [connect.garmin.com/app/settings/subscription](https://connect.garmin.com/app/settings/subscription) → genera tu API key personal. Está en la sección de suscripción de Garmin Connect; si no te aparece, puede que tu cuenta necesite Garmin Connect+.

### 7. Despliega

```bash
npx wrangler deploy
```

### 8. Conéctalo a Claude

En claude.ai: **Settings → Connectors → Add custom connector**.

- **Name:** `entreno-mcp`
- **URL:** `https://entreno-mcp.<tu-subdominio>.workers.dev/mcp`
- Deja vacías las opciones avanzadas.

Dale **Connect**, aprueba y entra con GitHub. En un chat nuevo pídele: *"usa la herramienta ping de entreno-mcp"*.

## Agregar o quitar un módulo después

- Agregar: `npx wrangler secret put <KEY>` y `npx wrangler deploy`.
- Quitar: `npx wrangler secret delete <KEY>` y `npx wrangler deploy`.

En Claude, desconecta y vuelve a conectar el conector para que vea la lista nueva de herramientas.

## Desarrollo local

Copia `.dev.vars.example` a `.dev.vars`, llénalo (con una OAuth App de GitHub cuyo callback sea `http://localhost:8788/callback`) y corre `npm run dev`.

## Avisos

- No es un producto oficial ni está afiliado a Garmin ni a intervals.icu. Usa las APIs con tus propias credenciales y para tus propios datos, respetando sus términos.
- Basado en la plantilla [remote-mcp-github-oauth](https://github.com/cloudflare/ai/tree/main/demos/remote-mcp-github-oauth) de Cloudflare (MIT).
- Licencia: [MIT](LICENSE).

---

## English summary

Self-hosted remote MCP server on Cloudflare Workers (free tier) that connects **intervals.icu** and/or **Garmin** to Claude. Modules turn on by which API keys you store as Worker secrets (`INTERVALS_API_KEY`, `GARMIN_PERSONAL_API_KEY`). GitHub OAuth login restricted to the numeric GitHub IDs in `ALLOWED_GITHUB_IDS`; keys never leave Cloudflare. Follow steps 1–8 above (commands are the same in any language); tool descriptions are in Spanish. Not affiliated with Garmin or intervals.icu. MIT licensed.

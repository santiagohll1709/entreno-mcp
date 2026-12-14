/**
 * Herramientas de Garmin (fase 3), con la API personal de Garmin.
 *
 * Igual que garmin.py en el vault:
 * - La API key personal (secreto GARMIN_PERSONAL_API_KEY) se cambia por un
 *   token que dura 24 h. Se guarda en KV y se pide otro pasadas 20 h.
 * - Solo lectura.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const BASE = "https://personal.connectapi.garmin.com";
const TOKEN_URL = `${BASE}/personalapitoken-service/personal-api/personal-api-key/token`;
const TOKEN_KV = "garmin:token";
const MAX_DIAS = 31;

type Bindings = Env & { GARMIN_PERSONAL_API_KEY?: string };
type Obj = Record<string, any>;

class GarminError extends Error {}

async function token(env: Bindings, renovar = false): Promise<string> {
	if (!renovar) {
		const guardado = await env.OAUTH_KV.get(TOKEN_KV);
		if (guardado) return guardado;
	}
	if (!env.GARMIN_PERSONAL_API_KEY) {
		throw new GarminError("Falta el secreto GARMIN_PERSONAL_API_KEY en Cloudflare.");
	}
	const res = await fetch(TOKEN_URL, {
		method: "POST",
		headers: { Authorization: `ApiKey ${env.GARMIN_PERSONAL_API_KEY}` },
	});
	if (!res.ok) {
		throw new GarminError(`Garmin rechazó la API key (HTTP ${res.status}).`);
	}
	const tok = (await res.text()).trim().replace(/^"|"$/g, "");
	await env.OAUTH_KV.put(TOKEN_KV, tok, { expirationTtl: 20 * 3600 });
	return tok;
}

async function get(env: Bindings, path: string): Promise<any> {
	for (let intento = 0; intento < 3; intento++) {
		const res = await fetch(`${BASE}${path}`, {
			headers: { Authorization: `Bearer ${await token(env, intento > 0)}`, Accept: "application/json" },
		});
		if (res.status === 401 && intento === 0) continue; // token vencido: pedir otro
		if (res.status === 500) return null; // Garmin responde 500 cuando la respuesta es muy grande
		if ((res.status === 429 || res.status >= 502) && intento < 2) {
			await new Promise((r) => setTimeout(r, 2000 * (intento + 1)));
			continue;
		}
		if (!res.ok) {
			throw new GarminError(`Garmin respondió ${res.status}: ${(await res.text()).slice(0, 300)}`);
		}
		const text = await res.text();
		return text ? JSON.parse(text) : null;
	}
	throw new GarminError("Garmin no respondió después de varios intentos.");
}

const g = (o: any, ...ruta: string[]) => ruta.reduce((x, k) => (x && typeof x === "object" ? x[k] : undefined), o);
const min = (ms?: number) => (ms == null ? undefined : Math.round(ms / 60000));
const minS = (s?: number) => (s == null ? undefined : Math.round(s / 60));

function porFecha(items: Obj[] | undefined): Map<string, Obj> {
	const m = new Map<string, Obj>();
	for (const it of items ?? []) if (it?.calendarDate) m.set(it.calendarDate, it);
	return m;
}

function limpiar(o: Obj): Obj {
	return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
}

export function registerGarminTools(server: McpServer, env: Bindings) {
	const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");

	server.registerTool(
		"garmin_bienestar",
		{
			title: "Bienestar diario de Garmin",
			description:
				`Datos diarios de Garmin entre dos fechas (máximo ${MAX_DIAS} días): estrés, Body Battery, ` +
				"FC en reposo, respiración, SpO2, pasos, sueño (horas, fases, puntaje, FC y estrés al dormir) " +
				"y HRV (noche, promedio semanal, estado). Más detallado que el bienestar de intervals.",
			inputSchema: z.object({
				desde: fecha.describe("Fecha inicial, AAAA-MM-DD"),
				hasta: fecha.describe("Fecha final, AAAA-MM-DD"),
			}),
			annotations: { readOnlyHint: true, openWorldHint: true },
		},
		async ({ desde, hasta }) => {
			try {
				const dias = (Date.parse(hasta) - Date.parse(desde)) / 86400000 + 1;
				if (!(dias >= 1 && dias <= MAX_DIAS)) {
					throw new GarminError(`El rango debe ser de 1 a ${MAX_DIAS} días, con desde ≤ hasta.`);
				}
				const [diario, sueno, hrv] = await Promise.all([
					get(env, `/usersummary-service/v2/dailysummaries?startDate=${desde}&endDate=${hasta}`),
					get(env, `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${desde}&endDate=${hasta}`),
					get(env, `/hrv-service/hrv/daily/${desde}/${hasta}`),
				]);
				const D = porFecha(diario?.data);
				const S = porFecha(Array.isArray(sueno) ? sueno : sueno ? [sueno] : []);
				const H = porFecha(hrv?.hrvSummaries);
				const fechas = [...new Set([...D.keys(), ...S.keys(), ...H.keys()])].sort();

				const filas = fechas.map((f) => {
					const d = D.get(f) ?? {}, s = S.get(f) ?? {}, h = H.get(f) ?? {};
					return limpiar({
						fecha: f,
						estres_medio: g(d, "stress", "avgLevel"),
						estres_max: g(d, "stress", "maxLevel"),
						estres_alto_min: min(g(d, "stress", "highStressDurationInMillis")),
						estres_reposo_min: min(g(d, "stress", "restDurationInMillis")),
						bb_max: g(d, "bodyBattery", "maxValue"),
						bb_min: g(d, "bodyBattery", "minValue"),
						bb_cargado: g(d, "bodyBattery", "chargedValue"),
						bb_gastado: g(d, "bodyBattery", "drainedValue"),
						fc_reposo: g(d, "heartRate", "restingValue"),
						resp_media: g(d, "respiration", "avgValue"),
						spo2_media: g(d, "pulseOx", "avgValue"),
						pasos: g(d, "movement", "steps", "value"),
						sueno_h: s.sleepTimeSeconds ? Math.round((s.sleepTimeSeconds / 3600) * 100) / 100 : undefined,
						siesta_min: minS(s.napTimeSeconds),
						profundo_min: minS(s.deepSleepSeconds),
						ligero_min: minS(s.lightSleepSeconds),
						rem_min: minS(s.remSleepSeconds),
						despierto_min: minS(s.awakeSleepSeconds),
						puntaje_sueno: g(s, "sleepScores", "overall", "value"),
						estres_sueno: s.avgSleepStress,
						fc_sueno: s.avgHeartRate,
						resp_sueno: s.averageRespirationValue,
						hrv_noche: h.lastNightAvg,
						hrv_semana: h.weeklyAvg,
						hrv_estado: h.status,
					});
				});
				return { content: [{ type: "text" as const, text: JSON.stringify(filas, null, 1) }] };
			} catch (e) {
				const msg = e instanceof GarminError ? e.message : `Error inesperado: ${String(e)}`;
				return { content: [{ type: "text" as const, text: msg }], isError: true };
			}
		},
	);
}

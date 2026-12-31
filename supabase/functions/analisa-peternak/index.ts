// Analisa AI untuk peternak (aplikasi.html). Satu kali per pengguna per hari (WIB).
// Secret: GEMINI_API_KEY (sama dengan fungsi `analisa`). Tabel: supabase/ai-analisa.sql.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const PERINTAH = `Kamu pendamping peternak puyuh petelur di Indonesia. Kamu menerima angka 7 hari terakhir ("sekarang") dan 7 hari sebelumnya ("sebelumnya") dari satu kandang.
Bicara langsung ke peternak ("Anda") dengan bahasa sehari-hari, maksimal 180 kata, tanpa format markdown, tanpa istilah teknis seperti HDP atau FCR:
1. Kondisi kandang secara singkat.
2. Kemungkinan penyebab kalau ada yang memburuk, sebutkan angka pendukungnya.
3. Maksimal 3 langkah yang bisa dilakukan minggu ini.
Hanya pakai data yang diberikan. Nilai null berarti tidak ada data, jangan ditebak. Jangan menyebut diagnosis penyakit atau dosis obat; kalau kematian tinggi, sarankan bertanya ke dokter hewan atau petugas peternakan.`;

// Hanya angka yang diteruskan, supaya fungsi ini tidak bisa dipakai untuk menitip teks ke AI.
const ANGKA = ["telurKgPerHari", "totalTelurKg", "persenBertelur", "hariTercatat", "puyuhBertelur", "jumlahPuyuh", "belumBertelur", "mati", "afkir", "telurRusakKg", "pakanGramPerEkor", "telurTerjualKg"];
const bersih = (p: any) => Object.fromEntries(ANGKA.map((k) => [k, typeof p?.[k] === "number" && Number.isFinite(p[k]) ? Math.round(p[k] * 100) / 100 : null]));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Metode tidak didukung" }, 405);
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: auth } = await db.auth.getUser(token);
    if (!auth?.user) return json({ error: "Silakan masuk dulu" }, 401);
    const uid = auth.user.id;
    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "Analisa AI belum siap" }, 500);
    const input = await req.json();
    const data = { sekarang: bersih(input?.sekarang), sebelumnya: bersih(input?.sebelumnya) };
    if (!data.sekarang.hariTercatat) return json({ error: "Belum ada catatan panen" }, 400);

    // Ambil jatah hari ini sebelum memanggil AI, supaya klik ganda tidak memakai dua jatah.
    const tanggal = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
    const lama = await db.from("ai_analisa").update({ tanggal }).eq("user_id", uid).lt("tanggal", tanggal).select("user_id");
    if (lama.error) throw lama.error;
    if (!lama.data.length) {
      const baru = await db.from("ai_analisa").insert({ user_id: uid, tanggal });
      if (baru.error?.code === "23505") return json({ error: "Jatah analisa hari ini sudah dipakai. Coba lagi besok." }, 429);
      if (baru.error) throw baru.error;
    }
    // Kalau AI gagal, jatah dikembalikan.
    const gagal = async (error: string, status: number) => {
      await db.from("ai_analisa").update({ tanggal: "2000-01-01" }).eq("user_id", uid);
      return json({ error }, status);
    };
    try {
      const model = Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: PERINTAH }] },
          contents: [{ role: "user", parts: [{ text: JSON.stringify(data) }] }],
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (res.status === 429) return await gagal("Analisa AI sedang penuh, coba lagi nanti", 429);
      const text = (out?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim();
      if (!res.ok || !text) {
        console.error(res.status, out?.error?.message);
        return await gagal("AI gagal menjawab, coba lagi nanti", 502);
      }
      const simpan = await db.from("ai_analisa").update({ hasil: text, updated_at: new Date().toISOString() }).eq("user_id", uid);
      if (simpan.error) console.error(simpan.error);
      return json({ text });
    } catch (e) {
      console.error(e);
      return await gagal("AI gagal menjawab, coba lagi nanti", 502);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "Gagal, coba lagi nanti" }, 500);
  }
});

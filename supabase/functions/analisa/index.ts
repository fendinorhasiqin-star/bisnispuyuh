// Penjelasan AI untuk halaman Analisa (Gemini). Hanya akun di tabel `admins` yang boleh memanggil.
// Secret wajib: GEMINI_API_KEY (buat di https://aistudio.google.com/apikey).
// Opsional: GEMINI_MODEL kalau mau ganti model.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const PERINTAH = `Kamu konsultan peternakan puyuh petelur di Indonesia. Kamu menerima angka dua periode ("sekarang" dan "sebelumnya") serta temuan otomatis.
Jelaskan dalam bahasa Indonesia sederhana, maksimal 200 kata, tanpa format markdown:
1. Kondisi singkat.
2. Kemungkinan penyebab, urut dari yang paling mungkin, sebutkan angka pendukungnya.
3. Maksimal 3 langkah yang perlu dilakukan.
Hanya pakai data yang diberikan. Nilai null berarti tidak ada data, jangan ditebak. Kalau data kurang, katakan terus terang. Jangan menyebut diagnosis penyakit atau dosis obat.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Metode tidak didukung" }, 405);
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: auth } = await db.auth.getUser(token);
    if (!auth?.user) return json({ error: "Belum login" }, 401);
    const { data: admin } = await db.from("admins").select("user_id").eq("user_id", auth.user.id).maybeSingle();
    if (!admin) return json({ error: "Bukan admin" }, 403);

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "GEMINI_API_KEY belum diisi di Supabase" }, 500);
    const data = JSON.stringify((await req.json()).data ?? null);
    if (data === "null" || data.length > 8000) return json({ error: "Data analisa tidak valid" }, 400);

    const model = Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite";
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PERINTAH }] },
        contents: [{ role: "user", parts: [{ text: data }] }],
      }),
    });
    const out = await res.json().catch(() => ({}));
    if (res.status === 429) return json({ error: "Kuota gratis Gemini habis, coba lagi nanti" }, 429);
    if (!res.ok) return json({ error: out?.error?.message || "Gemini gagal menjawab" }, 502);
    const text = (out?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("").trim();
    if (!text) return json({ error: "Gemini tidak memberi jawaban" }, 502);
    return json({ text });
  } catch (e: any) {
    console.error(e);
    return json({ error: e?.message || "Gagal" }, 500);
  }
});

// Kirim notifikasi push PuyuhKu. Hanya akun yang ada di tabel `admins` yang boleh memanggil.
// Secrets yang wajib diisi: VAPID_PRIVATE_KEY (pasangan kunci publik di push.js) dan VAPID_SUBJECT (mailto:email-anda).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const VAPID_PUBLIC_KEY = "BKIHQCgWaQW4X-tI2Z3gozkDNUpkcFENfzK84JqJeBL8ShTWBjSKIR6scUCa7jg3RMf62BkYt8T05hPuJTa_PF8";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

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

    const input = await req.json();
    const title = String(input.title || "").trim().slice(0, 60);
    const body = String(input.body || "").trim().slice(0, 180);
    const userId = input.userId ? String(input.userId) : "";
    if (!title || !body) return json({ error: "Judul dan isi wajib diisi" }, 400);

    const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
    if (!privateKey) return json({ error: "VAPID_PRIVATE_KEY belum diisi" }, 500);
    webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com", VAPID_PUBLIC_KEY, privateKey);

    const subs: { endpoint: string; subscription: any }[] = [];
    for (let from = 0; ; from += 1000) {
      let q = db.from("push_subscriptions").select("endpoint,subscription").order("endpoint").range(from, from + 999);
      if (userId) q = q.eq("user_id", userId);
      const { data, error } = await q;
      if (error) throw error;
      subs.push(...(data || []));
      if (!data || data.length < 1000) break;
    }

    const payload = JSON.stringify({ title, body, url: "/aplikasi.html" });
    let sent = 0, failed = 0;
    const expired: string[] = [];
    for (let i = 0; i < subs.length; i += 50) {
      await Promise.all(subs.slice(i, i + 50).map(async (s) => {
        try {
          await webpush.sendNotification(s.subscription, payload);
          sent++;
        } catch (e: any) {
          failed++;
          if (e?.statusCode === 404 || e?.statusCode === 410) expired.push(s.endpoint);
        }
      }));
    }
    for (let i = 0; i < expired.length; i += 50) {
      await db.from("push_subscriptions").delete().in("endpoint", expired.slice(i, i + 50));
    }
    return json({ total: subs.length, sent, failed });
  } catch (e: any) {
    console.error(e);
    return json({ error: e?.message || "Gagal mengirim" }, 500);
  }
});

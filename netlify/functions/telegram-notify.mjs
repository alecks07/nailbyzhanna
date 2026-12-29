
const ORIGIN = "https://nailbyzhanna.netlify.app";
const SUPABASE_URL = "https://yomqoyxdjpjvuqfaglrd.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_sNFRelNs4fMm8-mlbtuQpQ_gmQIdAM6";

function response(status, body) {
  return new Response(JSON.stringify(body), { status, headers: {
    "Content-Type":"application/json; charset=utf-8",
    "Access-Control-Allow-Origin": ORIGIN,
    "Access-Control-Allow-Methods":"GET, POST, OPTIONS",
    "Access-Control-Allow-Headers":"Content-Type, Authorization",
    "Cache-Control":"no-store", "Vary":"Origin"
  }});
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  }[c]));
}

function time(v) {
  if (!v) return "не указано";
  const d = new Date(v);
  return Number.isNaN(+d) ? "не указано" :
    d.toISOString().slice(0,16).replace("T"," ") + " UTC";
}

function services(v) {
  return Array.isArray(v)
    ? v.map(x => typeof x === "string" ? x : x?.name || "Услуга").join(", ")
    : "не указаны";
}

function headers(key) {
  return {
    apikey:key,
    Authorization:`Bearer ${key}`,
    "Content-Type":"application/json"
  };
}

async function dbGet(table, id, select, column = "id") {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const u = new URL(`${SUPABASE_URL}/rest/v1/${table}`);
  u.searchParams.set(column, `eq.${id}`);
  u.searchParams.set("select", select);
  u.searchParams.set("limit", "1");

  const r = await fetch(u, { headers: headers(key) });
  if (!r.ok) throw Error(`database_lookup_http_${r.status}`);
  return (await r.json())[0] || null;
}

async function verifyOwner(req) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;

  const token = auth.slice(7);
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey:SUPABASE_ANON_KEY,
      Authorization:`Bearer ${token}`
    }
  });

  if (!r.ok) return false;
  const user = await r.json();
  if (!user?.id) return false;

  const own = await dbGet("owner_users", user.id, "user_id", "user_id");
  return !!own;
}

async function claimNewBooking(id) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const u = new URL(`${SUPABASE_URL}/rest/v1/booking_requests`);

  u.searchParams.set("id", `eq.${id}`);
  u.searchParams.set("status", "eq.pending");
  u.searchParams.set("telegram_new_booking_notified_at", "is.null");
  u.searchParams.set(
    "select",
    "id,client_name,client_phone,slot_id,services,estimated_total,status,comment"
  );

  const stamp = new Date().toISOString();
  const r = await fetch(u, {
    method:"PATCH",
    headers: {
      ...headers(key),
      Prefer:"return=representation"
    },
    body:JSON.stringify({
      telegram_new_booking_notified_at:stamp
    })
  });

  if (!r.ok) throw Error(`notification_claim_http_${r.status}`);

  const rows = await r.json();
  return { row:rows[0] || null, stamp };
}

async function releaseNewBookingClaim(id, stamp) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const u = new URL(`${SUPABASE_URL}/rest/v1/booking_requests`);

  u.searchParams.set("id", `eq.${id}`);
  u.searchParams.set(
    "telegram_new_booking_notified_at",
    `eq.${stamp}`
  );

  const r = await fetch(u, {
    method:"PATCH",
    headers:headers(key),
    body:JSON.stringify({
      telegram_new_booking_notified_at:null
    })
  });

  if (!r.ok) {
    console.error("telegram-notify: failed to release claim", r.status);
  }
}

async function sendTelegram(message) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chat) {
    throw Error("telegram_environment_missing");
  }

  const r = await fetch(
    `https://api.telegram.org/bot${token}/sendMessage`,
    {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        chat_id:chat,
        text:message,
        parse_mode:"HTML"
      })
    }
  );

  let result;
  try {
    result = await r.json();
  } catch {
    throw Error(`telegram_invalid_response_http_${r.status}`);
  }

  if (!r.ok || !result.ok) {
    console.error("telegram-notify: Telegram API rejected message", {
      httpStatus:r.status,
      description:result.description || "unknown"
    });
    throw Error(`telegram_api_rejected_http_${r.status}`);
  }
}

export default async req => {
  const origin = req.headers.get("origin") || "";

  if (req.method === "GET") {
    const configured = {
      supabaseServiceRoleKey:!!process.env.SUPABASE_SERVICE_ROLE_KEY,
      telegramBotToken:!!process.env.TELEGRAM_BOT_TOKEN,
      telegramChatId:!!process.env.TELEGRAM_CHAT_ID
    };

    return response(200, {
      ok:true,
      function:"telegram-notify",
      configured,
      ready:Object.values(configured).every(Boolean)
    });
  }

  if (req.method === "OPTIONS") {
    return origin === ORIGIN
      ? new Response(null, {
          status:204,
          headers:{
            "Access-Control-Allow-Origin":ORIGIN,
            "Access-Control-Allow-Methods":"GET, POST, OPTIONS",
            "Access-Control-Allow-Headers":"Content-Type, Authorization",
            "Vary":"Origin"
          }
        })
      : new Response(null, { status:403 });
  }

  if (req.method !== "POST" || origin !== ORIGIN) {
    return response(403, {
      ok:false,
      error:"origin_or_method_rejected"
    });
  }

  let id = null;
  let stamp = null;

  try {
    const raw = await req.text();

    if (raw.length > 2048) {
      return response(413, {
        ok:false,
        error:"request_too_large"
      });
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return response(400, {
        ok:false,
        error:"invalid_json"
      });
    }

    const { type } = body || {};
    id = body?.id;

    if (
      !["new_booking","status_change","manual_booking"].includes(type) ||
      typeof id !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(id)
    ) {
      return response(400, {
        ok:false,
        error:"invalid_type_or_id"
      });
    }

    if (
      !process.env.SUPABASE_SERVICE_ROLE_KEY ||
      !process.env.TELEGRAM_BOT_TOKEN ||
      !process.env.TELEGRAM_CHAT_ID
    ) {
      return response(500, {
        ok:false,
        error:"server_configuration_missing"
      });
    }

    let msg;

    if (type === "new_booking") {
      const claimed = await claimNewBooking(id);
      const r = claimed.row;
      stamp = claimed.stamp;

      if (!r) {
        return response(200, {
          ok:true,
          duplicate:true,
          reason:"not_pending_or_already_claimed"
        });
      }

      const sl = r.slot_id
        ? await dbGet(
            "availability_slots",
            r.slot_id,
            "id,starts_at"
          )
        : null;

      msg =
        `🆕 <b>Новая заявка</b>\n\n` +
        `<b>Клиент:</b> ${esc(r.client_name)}\n` +
        `<b>Контакт:</b> ${esc(r.client_phone)}\n` +
        `<b>Дата:</b> ${esc(time(sl?.starts_at))}\n` +
        `<b>Услуги:</b> ${esc(services(r.services))}\n` +
        `<b>Стоимость:</b> ${esc(r.estimated_total)} ₽` +
        (r.comment
          ? `\n<b>Комментарий:</b> ${esc(r.comment)}`
          : "");

      await sendTelegram(msg);
      return response(200, {ok:true});
    }

    if (!await verifyOwner(req)) {
      return response(401, {
        ok:false,
        error:"owner_auth_required"
      });
    }

    if (type === "manual_booking") {
      const r = await dbGet(
        "appointments",
        id,
        "id,starts_at,services,total,notes"
      );

      if (!r) {
        return response(404, {
          ok:false,
          error:"appointment_not_found"
        });
      }

      const p = String(r.notes || "").split(" · ");

      msg =
        `✍️ <b>Новая запись вручную</b>\n\n` +
        `<b>Клиент:</b> ${esc(p[0] || "не указан")}\n` +
        `<b>Контакт:</b> ${esc(p.slice(1).join(" · ") || "не указан")}\n` +
        `<b>Дата:</b> ${esc(time(r.starts_at))}\n` +
        `<b>Услуги:</b> ${esc(services(r.services))}\n` +
        `<b>Стоимость:</b> ${esc(r.total)} ₽`;
    } else {
      const r = await dbGet(
        "booking_requests",
        id,
        "id,client_name,client_phone,slot_id,services,estimated_total,status,comment"
      );

      if (!r) {
        return response(404, {
          ok:false,
          error:"booking_not_found"
        });
      }

      const sl = r.slot_id
        ? await dbGet(
            "availability_slots",
            r.slot_id,
            "id,starts_at"
          )
        : null;

      msg =
        `🔔 <b>Изменение записи</b>\n\n` +
        `<b>Клиент:</b> ${esc(r.client_name)}\n` +
        `<b>Дата:</b> ${esc(time(sl?.starts_at))}\n` +
        `<b>Статус:</b> ${esc(
          ({
            confirmed:"Подтверждена",
            rejected:"Отклонена",
            completed:"Завершена",
            cancelled:"Отменена"
          })[r.status] || r.status
        )}`;
    }

    await sendTelegram(msg);
    return response(200, {ok:true});

  } catch (e) {
    if (id && stamp) {
      await releaseNewBookingClaim(id, stamp);
    }

    console.error("telegram-notify", e.message);

    return response(500, {
      ok:false,
      error:e.message || "notification_failed"
    });
  }
};

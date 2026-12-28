Nail by Zhanna — Telegram integration (secure revision)

Project structure:
- netlify.toml (repository root)
- public/ (website)
- netlify/functions/telegram-notify.mjs (server-side Telegram sender)

Netlify environment variables, Live app / Production:
- TELEGRAM_BOT_TOKEN (Contains secret values; Functions scope)
- TELEGRAM_CHAT_ID (Functions scope)
- SUPABASE_SERVICE_ROLE_KEY (Contains secret values; Functions scope)

Supabase migration:
Run telegram_notification_migration.sql once in Supabase SQL Editor.
It adds a one-time notification marker to booking_requests. The function uses
an atomic conditional update so a real pending booking can trigger at most one
new-booking notification. The public endpoint cannot send arbitrary text.

Deploy the repository root, not only public/. Netlify must see netlify.toml,
public/, and netlify/functions/ at the repository root.

Security notes:
- Do not put secret keys in public files or GitHub.
- Do not share TELEGRAM_BOT_TOKEN or SUPABASE_SERVICE_ROLE_KEY.
- New booking notifications are limited to one send per booking request.
- Status/manual notifications require a valid Supabase owner session.
- Timestamp display is currently UTC; confirm studio timezone before relying on
  the time shown in Telegram.

The deployment and real Telegram delivery must be tested after publishing.

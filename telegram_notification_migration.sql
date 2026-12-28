-- Выполнить один раз в Supabase → SQL Editor.
-- Нужен для защиты от повторной отправки уведомления о одной заявке.
ALTER TABLE public.booking_requests
ADD COLUMN IF NOT EXISTS telegram_new_booking_notified_at timestamptz;

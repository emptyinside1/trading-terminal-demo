import { isAppError } from '@tt/shared';

export function formatPrice(price: number | null | undefined, digits = 2): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  const d = Math.max(0, Math.min(8, Math.trunc(digits)));
  return price.toFixed(d);
}

export function formatUsd(amount: number | null | undefined, signed = false): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  const abs = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (amount < 0) return `-$${abs}`;
  if (signed && amount > 0) return `+$${abs}`;
  return `$${abs}`;
}

export function formatCentsUsd(cents: number | null | undefined, signed = false): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  return formatUsd(cents / 100, signed);
}

export function formatPercent(value: number | null | undefined, signed = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const formatted = Math.abs(value).toFixed(2);
  if (value < 0) return `-${formatted}%`;
  if (signed && value > 0) return `+${formatted}%`;
  return `${formatted}%`;
}

export function formatDateTime(tsMs: number | null | undefined): string {
  if (tsMs === null || tsMs === undefined || !Number.isFinite(tsMs)) return '—';
  return new Date(tsMs).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatShortTime(tsMs: number | null | undefined): string {
  if (tsMs === null || tsMs === undefined || !Number.isFinite(tsMs)) return '—';
  return new Date(tsMs).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function extractErrorMessage(err: unknown, fallback = 'Произошла ошибка'): string {
  if (isAppError(err)) return err.message;
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err.trim()) return err;
  return fallback;
}

export function formatOrderTypeRu(type: string): string {
  switch (type) {
    case 'market':
      return 'Рыночный';
    case 'buy_limit':
      return 'Buy Limit';
    case 'sell_limit':
      return 'Sell Limit';
    case 'buy_stop':
      return 'Buy Stop';
    case 'sell_stop':
      return 'Sell Stop';
    default:
      return type;
  }
}

export function formatPaymentStatusRu(status: string): string {
  switch (status) {
    case 'pending':
      return 'Ожидает';
    case 'processing':
      return 'Обработка';
    case 'completed':
      return 'Исполнена';
    case 'failed':
      return 'Ошибка';
    case 'cancelled':
      return 'Отменена';
    case 'rejected':
      return 'Отклонена';
    default:
      return status;
  }
}

export function formatPaymentMethodRu(method: string): string {
  switch (method) {
    case 'card_stub':
      return 'Банковская карта';
    case 'bank_transfer_stub':
      return 'Банковский перевод';
    case 'crypto_stub':
      return 'Криптовалюта (USDT)';
    case 'admin_adjustment':
      return 'Корректировка админа';
    default:
      return method;
  }
}

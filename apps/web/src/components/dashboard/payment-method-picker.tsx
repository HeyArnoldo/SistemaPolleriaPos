import { cn } from '@/lib/utils';
import {
  getArrowTargetIndex,
  getPaymentMethodKind,
  getPaymentMethodLabel,
  type PaymentMethodKind,
} from '@/lib/payment-method-display';
import type { PaymentMethod } from '@/types/models';
import { Banknote, CircleDollarSign, CreditCard, Smartphone, type LucideIcon } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import type { KeyboardEvent } from 'react';

const ICONS: Record<PaymentMethodKind, LucideIcon> = {
  cash: Banknote,
  wallet: Smartphone,
  card: CreditCard,
  other: CircleDollarSign,
};

type PaymentMethodPickerProps = {
  methods: PaymentMethod[];
  value: number | undefined;
  onChange: (id: number) => void;
  labelledBy: string;
  disabled?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
};

/** One-tap payment method selector. Arrow keys move the selection, like native radios. */
export function PaymentMethodPicker({
  methods,
  value,
  onChange,
  labelledBy,
  disabled,
  onKeyDown,
}: PaymentMethodPickerProps) {
  return (
    <RadioGroup.Root
      aria-labelledby={labelledBy}
      value={value === undefined ? '' : String(value)}
      onValueChange={(next) => onChange(Number(next))}
      disabled={disabled}
      className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2"
    >
      {methods.map((method, index) => {
        const Icon = ICONS[getPaymentMethodKind(method.name)];
        return (
          <RadioGroup.Item
            key={method.id}
            value={String(method.id)}
            onKeyDown={(event) => {
              // Radix only selects on arrow keys while the key is still held down when focus
              // lands. A fast tap would move focus alone, and Enter would charge another method.
              const target = getArrowTargetIndex(event.key, index, methods.length);
              if (target !== null) onChange(methods[target].id);
              onKeyDown?.(event);
            }}
            className={cn(
              'flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg border bg-white px-2 py-2 text-sm font-medium text-slate-700 transition-colors',
              'hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              'disabled:cursor-not-allowed disabled:opacity-50',
              'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-white',
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words text-left leading-tight">
              {getPaymentMethodLabel(method.name)}
            </span>
          </RadioGroup.Item>
        );
      })}
    </RadioGroup.Root>
  );
}

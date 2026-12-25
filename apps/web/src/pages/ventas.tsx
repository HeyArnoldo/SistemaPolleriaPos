import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Printer, ShoppingCart } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { useCart } from '@/hooks/use-cart';
import { useGetProducts, useGetCategories } from '@/hooks/use-products';
import { useGetPaymentMethods } from '@/hooks/use-payment-methods';
import { useCreateSale } from '@/hooks/use-sales';
import { usePaymentState } from '@/hooks/use-payment-state';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useGetRewards } from '@/hooks/use-rewards';
import { ProductGrid } from '@/components/dashboard/ventas/product-grid';
import { CartItemRow } from '@/components/dashboard/ventas/cart-item-row';
import { PaymentForm } from '@/components/dashboard/ventas/payment-form';
import { CategoryFilters } from '@/components/dashboard/ventas/category-filters';
import { OfflineBanner } from '@/components/dashboard/ventas/offline-banner';
import { TicketPreviewDialog } from '@/components/dashboard/ventas/ticket-preview-dialog';
import { CustomerPanel } from '@/components/dashboard/ventas/customer-panel';
import { RewardsModal } from '@/components/dashboard/ventas/rewards-modal';
import { ConfirmRedemptionModal } from '@/components/dashboard/ventas/confirm-redemption-modal';
import { getErrorMessage } from '@/lib/errors';
import { syncTicketCounterFromSale } from '@/lib/ventas';
import { getSales } from '@/services/sales.api';
import { enqueueSale } from '@/lib/queue-manager';
import { buildLocalSale, isNetworkFailure, isSameSale } from '@/lib/offline-sale';
import { buildTicketHtml } from '@/lib/ticket';
import { getPrintSettings } from '@/lib/print-settings';
import { printTicket } from '@/lib/printing';
import { calcPointsToEarn, calcRedemptionCost, buildRedemptionsPayload } from '@/hooks/use-points';
import type { Sale, CreateSaleDTO } from '@/types/models';
import type { Customer, Reward } from '@app/carbopuntos-contracts';

/** Upper bound for the pre-sale correlativo sync; keeps the register responsive. */
const TICKET_SYNC_TIMEOUT_MS = 4000;
/** How many recent sales to inspect when the server says a number is taken. */
const DUPLICATE_LOOKUP_LIMIT = 50;

export default function VentasPage() {
  const {
    items,
    addItem,
    removeItem,
    updateQuantity,
    clearCart,
    getSaleNumber,
    renewSaleNumber,
    total,
  } = useCart();
  const { data: products = [], isLoading: loadingProducts } = useGetProducts();
  const { data: categories = [] } = useGetCategories();
  const { data: paymentMethods = [] } = useGetPaymentMethods();
  const { mutate: createSale, isPending: isSubmitting } = useCreateSale();
  // Synchronous re-entry guard: blocks a second submit fired before React has a
  // chance to re-render the disabled button (rapid double-click under traffic).
  const submitInFlightRef = useRef(false);
  // Same idea for the ticket-preview "Imprimir" button, so a double-tap does not
  // print the same ticket twice.
  const printInFlightRef = useRef(false);
  // Drives the button spinner while the correlativo is being reconciled with the
  // server (before the mutation starts, so isSubmitting is still false).
  const [isSyncingCounter, setIsSyncingCounter] = useState(false);
  const { isOnline } = useConnectivity();
  const { data: rewards = [] } = useGetRewards(true);

  const [notesInput, setNotesInput] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewSale, setPreviewSale] = useState<Sale | null>(null);
  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null);

  // CarboPuntos state
  const [linkedCustomer, setLinkedCustomer] = useState<Customer | null>(null);
  const [customerBalance, setCustomerBalance] = useState(0);
  const [pendingRewards, setPendingRewards] = useState<Reward[]>([]);
  const [rewardsOpen, setRewardsOpen] = useState(false);
  const [confirmRedemptionOpen, setConfirmRedemptionOpen] = useState(false);

  const {
    paymentMode,
    singleMethodId,
    singleCashReceived,
    singleTransferTime,
    mixedYapeAmount,
    mixedCashAmount,
    mixedTransferTime,
    isMixedEnabled,
    singleGrossAmount,
    singleNetAmount,
    singleCommissionAmount,
    mixedYapeGrossAmount,
    mixedYapeNetAmountValue,
    mixedYapeCommissionAmount,
    mixedCashAmountValue,
    mixedTotalGross,
    paymentSummary,
    canSubmit,
    setPaymentMode,
    setSingleMethodId,
    setSingleCashReceived,
    setSingleTransferTime,
    setMixedYapeAmount,
    setMixedCashAmount,
    setMixedTransferTime,
    resetPayment,
    buildPaymentsPayload,
  } = usePaymentState({ total, paymentMethods });

  const filteredProducts = products.filter((p) => {
    if (!p.isActive) return false;
    if (selectedCategory !== null && p.category?.id !== selectedCategory) return false;
    return true;
  });

  // Solo-canje mode: no cart items but has pending rewards and a linked customer
  const isOnlyRedemption = items.length === 0 && pendingRewards.length > 0 && !!linkedCustomer;

  const canRegister = items.length > 0 || isOnlyRedemption;
  const isBusy = isSubmitting || isSyncingCounter;
  const isSubmitDisabled =
    !canRegister || isBusy || (items.length > 0 && (!canSubmit || total <= 0));

  const pointsToEarn = calcPointsToEarn(items);
  const redemptionCost = calcRedemptionCost(pendingRewards);

  const resetCarbopuntos = () => {
    setLinkedCustomer(null);
    setCustomerBalance(0);
    setPendingRewards([]);
  };

  // Never lets a print failure pass unnoticed: the cashier must know the customer
  // has no ticket, and can print it again with "Reimprimir ticket".
  const sendToPrinter = async (html: string) => {
    try {
      const result = await printTicket(html, getPrintSettings());
      const reason = result.nativeError ?? (result.success ? undefined : result.error);
      if (reason) {
        toast.error(`La impresora no respondió (${reason}). Revísala y reimprime el ticket.`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error desconocido';
      toast.error(`Error al imprimir: ${message}`);
    }
  };

  const handlePrintSale = (sale: Sale) => {
    setLastSale(sale);
    const settings = getPrintSettings();
    const html = buildTicketHtml(sale, settings);

    if (settings.previewBeforePrint) {
      setPreviewHtml(html);
      setPreviewSale(sale);
      setPreviewOpen(true);
    } else {
      void sendToPrinter(html);
    }
  };

  const printOnce = (sale: Sale) => {
    // Re-entry guard: a double-tap on a print button must not print the same
    // ticket twice.
    if (printInFlightRef.current) return;
    printInFlightRef.current = true;
    void sendToPrinter(buildTicketHtml(sale, getPrintSettings())).finally(() => {
      printInFlightRef.current = false;
    });
  };

  const handleConfirmPrint = () => {
    if (!previewSale) return;
    setPreviewOpen(false);
    printOnce(previewSale);
  };

  // Aligns the local correlativo with the server's last sale before generating a
  // number, so a wiped localStorage / fresh install cannot re-issue a number that
  // already exists on the server. Best-effort and online-only — offline keeps
  // using the local counter (offline-first).
  const syncTicketCounterWithServer = async () => {
    if (!isOnline) return;
    try {
      // Bounded timeout: the submit lock is held across this call, so a hung
      // request must never be able to wedge the register. On timeout we simply
      // fall back to the local counter.
      const [lastSale] = await getSales(
        { page: 1, limit: 1 },
        { timeoutMs: TICKET_SYNC_TIMEOUT_MS },
      );
      if (lastSale?.saleNumber) {
        syncTicketCounterFromSale(lastSale.saleNumber, lastSale.createdAt);
      }
    } catch {
      // best-effort — a failed/timed-out sync just falls back to the local counter
    }
  };

  const resetSaleForm = () => {
    clearCart();
    resetPayment();
    setNotesInput('');
    resetCarbopuntos();
  };

  // The server never confirmed this sale: keep it in the local queue and hand the
  // customer a ticket anyway. Re-sending is safe because the sale number is the
  // idempotency key.
  const queueSaleAndPrint = async (payload: CreateSaleDTO) => {
    try {
      await enqueueSale(payload.saleNumber ?? '', payload);
    } catch {
      toast.error('No se pudo guardar la venta en este equipo. Intenta de nuevo.');
      return;
    }
    toast.success('Venta guardada sin conexión — se enviará al reconectarse');
    // A redemption still needs the hub to debit the points, so its ticket is not
    // issued until the server confirms it.
    if (!payload.redemptions?.length) {
      handlePrintSale(
        buildLocalSale({
          payload,
          items,
          paymentMethods,
          customerName: linkedCustomer?.fullName,
          pointsToEarn,
        }),
      );
    }
    resetSaleForm();
  };

  // 409: the number already exists. Usually it is this same sale, stored by an
  // earlier attempt whose response was lost, so its ticket was never printed.
  const recoverDuplicateSale = async (payload: CreateSaleDTO) => {
    let existing: Sale | undefined;
    try {
      const recent = await getSales(
        { page: 1, limit: DUPLICATE_LOOKUP_LIMIT },
        { timeoutMs: TICKET_SYNC_TIMEOUT_MS },
      );
      existing = recent.find((sale) => sale.saleNumber === payload.saleNumber);
    } catch {
      toast.error('No se pudo comprobar la venta. Intenta de nuevo.');
      return;
    }

    if (existing && isSameSale(existing, payload)) {
      toast.info('Esta venta ya estaba registrada — se imprime su ticket.');
      handlePrintSale(existing);
      resetSaleForm();
      return;
    }

    // Another sale owns the number: keep the cart and let the retry use a new one.
    renewSaleNumber();
    toast.error('El número de venta ya estaba en uso. Registra la venta de nuevo.');
  };

  const doRegisterSale = async () => {
    // Ignore re-entry while a submit is already in flight (rapid double-click).
    if (submitInFlightRef.current) return;

    const payments = isOnlyRedemption ? [] : (buildPaymentsPayload() ?? undefined);

    if (!isOnlyRedemption && !payments) {
      // buildPaymentsPayload already shows a specific toast
      return;
    }

    const redemptions =
      pendingRewards.length > 0 ? buildRedemptionsPayload(pendingRewards) : undefined;

    // Lock BEFORE any async work so a second tap during the counter sync is ignored.
    submitInFlightRef.current = true;

    // Reconcile the local counter with the server before generating the number.
    setIsSyncingCounter(true);
    try {
      await syncTicketCounterWithServer();
    } finally {
      setIsSyncingCounter(false);
    }

    // Typed against the Zod contract (CreateSaleDTO) so any shape drift versus
    // server validation is a COMPILE ERROR (customerDni camelCase, redemption
    // shape, etc.).
    // getSaleNumber() returns a STABLE number for this cart: if this sale is
    // submitted twice (double-click / retry), both attempts carry the same
    // sale_number and the server rejects the duplicate instead of creating one.
    const salePayload: CreateSaleDTO = {
      saleNumber: getSaleNumber(),
      items: items.map((i) => ({
        productId: i.product.id,
        quantity: i.quantity,
        unitPrice: i.product.price,
      })),
      payments: payments ?? [],
      ...(notesInput.trim() ? { notes: notesInput.trim() } : {}),
      ...(linkedCustomer ? { customerDni: linkedCustomer.dni } : {}),
      ...(redemptions ? { redemptions } : {}),
    };
    // Queued sales are dated when they were made, not when they reach the server.
    const queuedPayload: CreateSaleDTO = { ...salePayload, createdAt: new Date().toISOString() };

    if (!isOnline) {
      try {
        await queueSaleAndPrint(queuedPayload);
      } finally {
        submitInFlightRef.current = false;
      }
      return;
    }

    createSale(salePayload, {
      onSuccess: (sale) => {
        const isRedeem = isOnlyRedemption;
        if (isRedeem) {
          toast.success(`Canje registrado — −${redemptionCost} pts`);
        } else {
          toast.success(
            `Venta registrada${pointsToEarn > 0 && linkedCustomer ? ` · +${pointsToEarn} pts` : ''}`,
          );
        }
        // The API does not echo the customer name; the web already knows it from
        // the linked customer, so inject it into the ticket's carbopuntos block.
        const saleForTicket: Sale =
          linkedCustomer && sale.carbopuntos
            ? {
                ...sale,
                carbopuntos: { ...sale.carbopuntos, customerName: linkedCustomer.fullName },
              }
            : sale;
        handlePrintSale(saleForTicket);
        resetSaleForm();
        submitInFlightRef.current = false;
      },
      onError: (err) => {
        const status = (err as { response?: { status?: number } })?.response?.status;
        let recovery: Promise<void> | undefined;
        if (status === 409) {
          recovery = recoverDuplicateSale(salePayload);
        } else if (isNetworkFailure(err) && !redemptions) {
          recovery = queueSaleAndPrint(queuedPayload);
        } else {
          toast.error(getErrorMessage(err, 'Error al registrar la venta'));
        }
        // Hold the submit lock until the recovery finishes, so a second tap cannot
        // queue or print the same sale twice.
        void Promise.resolve(recovery).finally(() => {
          submitInFlightRef.current = false;
        });
      },
    });
  };

  const handleSubmit = async () => {
    if (!canRegister) {
      toast.error('Agrega al menos un producto o un canje');
      return;
    }

    if (pendingRewards.length > 0 && linkedCustomer) {
      // Show confirmation modal before processing redemptions
      setConfirmRedemptionOpen(true);
      return;
    }

    doRegisterSale();
  };

  return (
    <div className="space-y-4">
      <OfflineBanner isOnline={isOnline} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(360px,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(380px,1fr)]">
        {/* Left column: category filters + product grid */}
        <div className="space-y-4">
          <CategoryFilters
            categories={categories}
            selectedCategory={selectedCategory}
            onSelect={(id) => setSelectedCategory(selectedCategory === id ? null : id)}
          />
          <ProductGrid
            products={filteredProducts}
            isLoading={loadingProducts}
            onAddToCart={addItem}
          />
        </div>

        {/* Right column: sticky cart + carbopuntos */}
        <Card className="overflow-hidden lg:sticky lg:top-4 self-start">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Carrito de Compras</CardTitle>
              <p className="text-sm text-muted-foreground">
                {items.reduce((s, i) => s + i.quantity, 0)} articulos
              </p>
            </div>
            {lastSale && (
              <Button
                variant="outline"
                size="sm"
                title={`Reimprimir #${lastSale.saleNumber ?? ''}`}
                onClick={() => printOnce(lastSale)}
              >
                <Printer className="mr-2 h-4 w-4" />
                Reimprimir ticket
              </Button>
            )}
          </CardHeader>

          <CardContent className="p-0">
            {items.length === 0 && !isOnlyRedemption ? (
              <div className="py-6 text-center text-muted-foreground">Carrito vacio</div>
            ) : (
              <div className="px-4">
                <div className="divide-y">
                  {items.map((item) => (
                    <CartItemRow
                      key={item.product.id}
                      item={item}
                      onUpdateQuantity={updateQuantity}
                      onRemove={removeItem}
                    />
                  ))}
                </div>
              </div>
            )}
          </CardContent>

          <CardContent className="space-y-4">
            {/* CarboPuntos customer panel */}
            <CustomerPanel
              isOnline={isOnline}
              items={items}
              linkedCustomer={linkedCustomer}
              currentBalance={customerBalance}
              pendingRewards={pendingRewards}
              onCustomerLinked={(customer, balance) => {
                setLinkedCustomer(customer);
                setCustomerBalance(balance);
              }}
              onCustomerRemoved={() => {
                resetCarbopuntos();
              }}
              onOpenRewards={() => setRewardsOpen(true)}
              onRemoveReward={(idx) =>
                setPendingRewards((prev) => prev.filter((_, i) => i !== idx))
              }
            />

            {/* Payment form — hidden in solo-canje mode */}
            {!isOnlyRedemption && (
              <PaymentForm
                paymentMethods={paymentMethods}
                paymentMode={paymentMode}
                onPaymentModeChange={setPaymentMode}
                isMixedEnabled={isMixedEnabled}
                singleMethodId={singleMethodId}
                onSingleMethodChange={setSingleMethodId}
                singleCashReceived={singleCashReceived}
                onSingleCashReceivedChange={setSingleCashReceived}
                singleTransferTime={singleTransferTime}
                onSingleTransferTimeChange={setSingleTransferTime}
                mixedYapeAmount={mixedYapeAmount}
                onMixedYapeAmountChange={setMixedYapeAmount}
                mixedCashAmount={mixedCashAmount}
                onMixedCashAmountChange={setMixedCashAmount}
                mixedTransferTime={mixedTransferTime}
                onMixedTransferTimeChange={setMixedTransferTime}
                paymentSummary={paymentSummary}
                total={total}
                singleGrossAmount={singleGrossAmount}
                singleNetAmount={singleNetAmount}
                singleCommissionAmount={singleCommissionAmount}
                mixedYapeGrossAmount={mixedYapeGrossAmount}
                mixedYapeNetAmountValue={mixedYapeNetAmountValue}
                mixedYapeCommissionAmount={mixedYapeCommissionAmount}
                mixedCashAmountValue={mixedCashAmountValue}
                mixedTotalGross={mixedTotalGross}
                onRequestSubmit={() => void handleSubmit()}
              />
            )}

            <Textarea
              placeholder="Notas (opcional)"
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              className="resize-none text-sm"
              rows={2}
            />
          </CardContent>

          <CardFooter className="gap-3">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={isSubmitting}
              onClick={() => {
                clearCart();
                resetPayment();
                setNotesInput('');
                resetCarbopuntos();
              }}
            >
              Vaciar
            </Button>
            <Button
              className="flex-1"
              onClick={() => void handleSubmit()}
              disabled={isSubmitDisabled}
            >
              {isBusy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Guardando...
                </>
              ) : isOnlyRedemption ? (
                <>
                  <ShoppingCart className="mr-2 h-4 w-4" />
                  Registrar canje
                </>
              ) : (
                <>
                  <ShoppingCart className="mr-2 h-4 w-4" />
                  Registrar venta
                </>
              )}
            </Button>
          </CardFooter>
        </Card>
      </div>

      {/* Dialogs */}
      <TicketPreviewDialog
        isOpen={previewOpen}
        onOpenChange={setPreviewOpen}
        saleNumber={previewSale?.saleNumber}
        previewHtml={previewHtml}
        onPrint={handleConfirmPrint}
      />

      <RewardsModal
        open={rewardsOpen}
        onOpenChange={setRewardsOpen}
        rewards={rewards}
        currentBalance={customerBalance}
        pendingRewards={pendingRewards}
        onSelectReward={(r) => setPendingRewards((prev) => [...prev, r])}
      />

      {linkedCustomer && (
        <ConfirmRedemptionModal
          open={confirmRedemptionOpen}
          onOpenChange={setConfirmRedemptionOpen}
          customer={linkedCustomer}
          currentBalance={customerBalance}
          pendingRewards={pendingRewards}
          onConfirm={doRegisterSale}
          isSubmitting={isSubmitting}
        />
      )}
    </div>
  );
}

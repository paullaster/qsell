'use client';

import { useEffect, useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, Building, Check, CreditCard, Lock, LogIn, MapPin, Smartphone, User, UserPlus } from 'lucide-react';
import type { CustomerAccount, CustomerAddress, PaymentProvider } from '@/types/index';
import type { PaymentProviderCode } from '@/server/domains/payments/types';
import type { CartLine } from '@/lib/cart-lines';
import type { BasketItem } from '@/lib/basket-items';
import { cartTotals } from '@/lib/cartMoney';
import { readOptionalEmail } from '@/lib/guest-contact';
import { has, nth, orElse } from '@/lib/values';
import { paymentUsesPhone, resolvePaymentPhone } from '@/lib/payment-phone';
import { PAY_ON_DELIVERY, PAY_ON_DELIVERY_HELP, PAY_ON_DELIVERY_WORDS, offerPayOnDelivery, type PayOnDeliveryOffer } from '@/lib/pay-on-delivery';
import { payOnDeliveryOfferAction, type ShopPinPlace } from '@/server/domains/delivery/shop-actions';
import { PayFromField } from '@/components/store/checkout/PayFromField';
import { fetchCustomerAccountAction, listEnabledCheckoutProvidersAction, lookupCheckoutCustomerAction, addCustomerAddressAction, updateCustomerAddressAction } from '@/server/actions';
import { useStore } from '@/components/store/StoreContext';
import { OrderSummary } from '@/components/store/checkout/OrderSummary';
import { PackagingOptions } from '@/components/store/PackagingOptions';
import { DeliverySection, type Recipient } from '@/components/store/checkout/DeliverySection';
import { useShopDelivery, type PinEvent } from '@/components/store/checkout/useShopDelivery';
import { pinOfAddress, saveDecision } from '@/lib/saved-address';
import { useShopBasket } from '@/components/store/checkout/useShopBasket';
import { PromoCode } from '@/components/store/checkout/PromoCode';
import type { DeliveryInput } from '@/lib/checkout-input';

export interface CheckoutSubmission {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  /** Set when the customer chose to pay from a number other than the contact number. */
  paymentPhone?: string;
  buyerKraPin?: string;
  shippingAddress: { street: string; city: string; countyOrState: string; country: string };
  paymentMethod: PaymentProvider;
  /** Promo codes the shopper typed; the server decides which can be used. */
  couponCodes?: string[];
  /** Present when the shop works out delivery: where to, who receives it, and the charge the shopper was shown. */
  delivery?: DeliveryInput;
}

interface CheckoutFormProps {
  lines: CartLine[];
  /** Package lines in the cart: the choices (sent to the server) and what the shop priced them at. */
  packages?: { id: string; productId: string; picks: { slotId: string; optionId: string; count: number }[]; note?: string; servings: number; summary: string; total: number }[];
  defaultCountry: string;
  submitting: boolean;
  /** Why the last attempt failed, in words for the shopper. */
  error: string | null;
  onSubmit: (data: CheckoutSubmission) => Promise<void>;
}

const inputClass =
  'min-h-11 w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm text-fg-strong placeholder-fg-subtle focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40';

function Field({ label, hint, className = '', children }: { label: string; hint?: string; className?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-fg">{label}</label>
      {children(id)}
      {hint === undefined ? null : <p className="mt-1 text-xs text-fg-muted">{hint}</p>}
    </div>
  );
}

function SectionTitle({ number, icon, children }: { number: number; icon: ReactNode; children: string }) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-indigo-500 uppercase dark:text-indigo-400">
      {icon}
      <span>{number}. {children}</span>
    </h2>
  );
}

function addressToggleLabel(hasSaved: boolean, addingNew: boolean): string {
  if (!hasSaved) return 'Add your first delivery address';
  return addingNew ? 'Cancel and use a saved address' : 'Deliver to a new address';
}

function ProviderIcon({ code }: { code: PaymentProviderCode }) {
  if (code === 'mpesa_daraja' || code === 'kcb_buni') return <Smartphone className="h-4 w-4 text-emerald-600" aria-hidden="true" />;
  if (code === 'jenga_hq') return <Building className="h-4 w-4 text-amber-600" aria-hidden="true" />;
  return <CreditCard className="h-4 w-4 text-indigo-400" aria-hidden="true" />;
}

interface LookedUp {
  found: boolean;
  accountType: 'cash' | 'credit' | null;
  name: string | null;
  blocked: boolean;
  creditLimit: number;
  balance: number;
  creditAvailable: number;
  creditLimitDisplay: 'running' | 'static';
  allowOverCreditLimit: boolean;
  transmitInvoicesToKra: boolean;
}

/** Who is buying, where it goes, and how they pay, with the order beside it. The server checks all of it again. */
export function CheckoutForm({ lines, packages = [], defaultCountry, submitting, error, onSubmit }: CheckoutFormProps) {
  const { money } = useStore();
  const [customer, setCustomer] = useState<CustomerAccount | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  // Blank means "pay from my contact number"; anything typed is the number the payment is made from.
  const [payPhone, setPayPhone] = useState('');
  const [buyerKraPin, setBuyerKraPin] = useState('');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [countyOrState, setCountyOrState] = useState('');
  const [country, setCountry] = useState(defaultCountry);
  const [area, setArea] = useState('');
  const [recipient, setRecipient] = useState<Recipient>({ on: false, name: '', phone: '' });
  const [notes, setNotes] = useState('');
  const [chosenMethod, setPaymentMethod] = useState<PaymentProvider | ''>('');
  const [podOffer, setPodOffer] = useState<PayOnDeliveryOffer | null>(null);
  const [providers, setProviders] = useState<{ code: PaymentProviderCode; label: string; description: string }[] | null>(null);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [useNewAddress, setUseNewAddress] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lookedUp, setLookedUp] = useState<LookedUp | null>(null);
  const [couponCodes, setCouponCodes] = useState<string[]>([]);

  /** True once the shopper has typed or changed the written address themselves: their words are then never replaced by what the map calls a place. */
  const [typedByHand, setTypedByHand] = useState(false);
  const fillFrom = (place: ShopPinPlace) => {
    // Only what the map found is written: a part it could not name keeps what the shopper already has.
    const road = place.road ?? place.label.split(',')[0]?.trim() ?? '';
    if (road !== '') setStreet(road);
    if (place.town !== null) setCity(place.town);
    if (place.county !== null) setCountyOrState(place.county);
    if (place.area !== null) setArea(place.area);
  };
  // The charge is worked out for the place on the map, so the order must be addressed there too: choosing a new place leaves the saved
  // address that was picked (it describes somewhere else) and writes the address of the place, which the shopper can still correct.
  const followPin = (event: PinEvent) => {
    if (typedByHand) return;
    if (event.phase === 'chosen') {
      setUseNewAddress(true);
      setSelectedAddressId(null);
      setStreet('');
      setCity('');
      setCountyOrState('');
      setArea('');
      return;
    }
    fillFrom(event.place);
  };

  const items: BasketItem[] = [
    ...lines.map((l) => ({ productId: l.product.id, ...(l.unit === undefined ? {} : { unitId: l.unit.id }), ...(l.batch === undefined ? {} : { lotId: l.batch.id }), quantity: l.quantity })),
    ...packages.map((p) => ({ productId: p.productId, quantity: p.servings, package: { picks: p.picks, ...(p.note === undefined || p.note === '' ? {} : { note: p.note }) } })),
  ];
  const delivery = useShopDelivery({ items, county: countyOrState, town: city, area, country, couponCodes, onPin: followPin });

  const placeOnMap = delivery.setPin;
  const isSignedIn = customer !== null && has(customer.email);
  // A lookup answer only counts while the email field still holds an address.
  const accountCustomer = customerEmail.includes('@') ? lookedUp : null;

  useEffect(() => {
    const email = customerEmail.trim();
    if (!email.includes('@')) return;
    const handle = window.setTimeout(() => {
      lookupCheckoutCustomerAction(email)
        .then(setLookedUp)
        .catch(() => setLookedUp(null));
    }, 300);
    return () => window.clearTimeout(handle);
  }, [customerEmail]);

  // A signed-in shopper's saved details and addresses fill the form; the ways to pay come from the shop.
  useEffect(() => {
    // An answer that comes after this effect was run again (or after the page was left) must not undo what the shopper has chosen since.
    let live = true;
    fetchCustomerAccountAction()
      .then(({ customer: account }) => {
        if (!live) return;
        if (account === null) {
          setCustomer(null);
          setUseNewAddress(true);
          return;
        }
        setCustomer(account);
        setCustomerName(account.name);
        setCustomerEmail(account.email);
        setCustomerPhone(account.phone);
        setBuyerKraPin(account.buyerKraPin ?? '');
        if (account.addresses.length > 0) {
          const preferred = account.addresses.find((a) => a.isDefault) ?? nth(account.addresses, 0);
          setSelectedAddressId(preferred.id);
          setUseNewAddress(false);
          setStreet(preferred.street);
          setCity(preferred.city);
          setCountyOrState(preferred.countyOrState);
          setCountry(preferred.country);
          // An address saved with its place on the map brings that place, so the charge and the delivery are for the same place.
          placeOnMap(pinOfAddress(preferred), { restored: true });
        } else {
          setUseNewAddress(true);
        }
      })
      .catch(() => {
        if (!live) return;
        setCustomer(null);
        setUseNewAddress(true);
      });
    void payOnDeliveryOfferAction().then((r) => setPodOffer(r.ok ? r.data : null)).catch(() => setPodOffer(null));
    listEnabledCheckoutProvidersAction()
      .then((list) => {
        setProviders(list);
        setPaymentMethod((current) => (current !== '' && list.some((p) => p.code === current) ? current : (list[0]?.code ?? '')));
      })
      .catch(() => setProviders([]));
    return () => {
      live = false;
    };
  }, [placeOnMap]);

  const pickSaved = (address: CustomerAddress) => {
    setSelectedAddressId(address.id);
    setUseNewAddress(false);
    setStreet(address.street);
    setCity(address.city);
    setCountyOrState(address.countyOrState);
    setCountry(address.country);
    setArea('');
    setTypedByHand(false);
    // A saved address with a place on the map delivers to that place; one that was only written has none, and no pin from before is kept.
    delivery.setPin(pinOfAddress(address), { restored: true });
    if (has(address.recipientName)) setCustomerName(address.recipientName);
    if (has(address.recipientPhone)) setCustomerPhone(address.recipientPhone);
  };

  const packageSum = packages.reduce((n, p) => n + p.total, 0);
  const totals = { ...cartTotals(lines), totalAmount: cartTotals(lines).totalAmount + packageSum };
  const basketPhase = useShopBasket({ items, couponCodes, paymentMethod: chosenMethod });
  const basket = basketPhase.phase === 'ok' ? basketPhase.basket : null;
  const codeProblem = basket !== null && basket.promotions.couponProblems.length > 0;
  const deliveryOn = delivery.options !== null && delivery.options.methods.length > 0;
  /** Collecting from a branch: there is no delivery address, and the branch is where the order goes. */
  const collecting = deliveryOn && delivery.method === 'pickup';
  const deliveryQuote = delivery.quote.phase === 'ok' ? delivery.quote.quote : null;
  const payable = (basket === null ? totals.totalAmount : basket.goodsTotal) + (deliveryQuote?.gross ?? 0);
  const enabled = providers ?? [];
  const runningAvailable = accountCustomer?.accountType === 'credit' ? Math.max(0, accountCustomer.creditLimit - accountCustomer.balance) : 0;
  const canPayOnAccount = accountCustomer?.found === true && accountCustomer.accountType === 'credit' && !accountCustomer.blocked && (accountCustomer.allowOverCreditLimit || runningAvailable >= payable);
  // On account is open only to a credit customer with room; otherwise the first enabled provider stands.
  // Pay on delivery is open only for a delivery by the shop's own rider, within the company's limit: the server checks it again.
  const canPayOnDelivery = offerPayOnDelivery(podOffer, deliveryOn ? delivery.method : null, payable);
  let paymentMethod: PaymentProvider | '' = chosenMethod;
  if ((chosenMethod === 'on_account' && !canPayOnAccount) || (chosenMethod === PAY_ON_DELIVERY && !canPayOnDelivery)) paymentMethod = enabled[0]?.code ?? '';
  const payingOnDelivery = paymentMethod === PAY_ON_DELIVERY;
  const labelOf: Record<string, string | undefined> = { on_account: 'On account', [PAY_ON_DELIVERY]: PAY_ON_DELIVERY_WORDS };
  const payLabel = labelOf[paymentMethod] ?? enabled.find((provider) => provider.code === paymentMethod)?.label;
  const savedAddresses = customer?.addresses ?? [];
  const hasSavedAddresses = savedAddresses.length > 0;
  const showAddressFields = !isSignedIn || useNewAddress || !hasSavedAddresses;
  const shownError = formError ?? error;

  let paymentBody: ReactNode;
  if (providers === null) {
    paymentBody = (
            <p role="status" className="text-sm text-fg-muted">Loading the ways to pay…</p>
    );
  } else if (enabled.length === 0 && !canPayOnAccount && !canPayOnDelivery) {
    paymentBody = (
            <p className="rounded-lg border border-line bg-surface-raised px-3 py-3 text-sm text-fg-muted">Online payment is unavailable right now. Please try again later or contact us for help.</p>
    );
  } else {
    paymentBody = (
            <fieldset className="space-y-2.5">
              <legend className="sr-only">Choose how to pay</legend>
              {canPayOnAccount ? (
                <label className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-all ${paymentMethod === 'on_account' ? 'border-indigo-500/60 bg-indigo-500/10' : 'border-line bg-surface hover:border-line-strong'}`}>
                  <input type="radio" name="payment_provider" checked={paymentMethod === 'on_account'} onChange={() => setPaymentMethod('on_account')} className="mt-1 h-4 w-4 accent-indigo-600" />
                  <span>
                    <span className="block text-sm font-semibold text-fg-strong">On account</span>
                    <span className="mt-0.5 block text-xs text-fg-muted">
                      {accountCustomer.name} · {accountCustomer.creditLimitDisplay === 'static' ? `set credit limit ${money(accountCustomer.creditLimit)}` : `credit available ${money(accountCustomer.creditAvailable)}`}
                      {accountCustomer.transmitInvoicesToKra ? ' · invoice will be marked for KRA' : ' · invoice will not be sent to KRA'}
                    </span>
                  </span>
                </label>
              ) : null}
              {canPayOnDelivery ? (
                <label className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-all ${payingOnDelivery ? 'border-indigo-500/60 bg-indigo-500/10' : 'border-line bg-surface hover:border-line-strong'}`}>
                  <input type="radio" name="payment_provider" checked={payingOnDelivery} onChange={() => setPaymentMethod(PAY_ON_DELIVERY)} className="mt-1 h-4 w-4 accent-indigo-600" />
                  <span>
                    <span className="block text-sm font-semibold text-fg-strong">{PAY_ON_DELIVERY_WORDS}</span>
                    <span className="mt-0.5 block text-xs text-fg-muted">{PAY_ON_DELIVERY_HELP}</span>
                  </span>
                </label>
              ) : null}
              {enabled.map((provider) => (
                <label key={provider.code} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-all ${paymentMethod === provider.code ? 'border-indigo-500/60 bg-indigo-500/10' : 'border-line bg-surface hover:border-line-strong'}`}>
                  <input type="radio" name="payment_provider" checked={paymentMethod === provider.code} onChange={() => setPaymentMethod(provider.code)} className="mt-1 h-4 w-4 accent-indigo-600" />
                  <span className="flex-1">
                    <span className="flex items-center gap-2"><ProviderIcon code={provider.code} /><span className="text-sm font-semibold text-fg-strong">{provider.label}</span></span>
                    <span className="mt-1 block text-xs text-fg-muted">{provider.description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
    );
  }

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!has(customerName) || !has(customerPhone) || (!collecting && (!has(street) || !has(city)))) {
      const nearPin = !collecting && delivery.pin !== null && !has(street);
      let words = 'Please fill in your name, phone number and delivery address.';
      if (isSignedIn && !hasSavedAddresses) words = 'Add a delivery address to continue.';
      if (nearPin) words = 'Write the street or building next to your pin, so the rider can find you.';
      setFormError(words);
      return;
    }
    const email = readOptionalEmail(customerEmail);
    if (!email.ok) {
      setFormError(email.error);
      return;
    }
    if (paymentMethod === '') {
      setFormError('Online payment is unavailable right now. Please try again later or contact us for help.');
      return;
    }
    const payFrom = resolvePaymentPhone({ method: paymentMethod, contactPhone: customerPhone, paymentPhone: payPhone });
    if (!payFrom.ok) {
      setFormError(payFrom.error);
      return;
    }
    if (deliveryOn && deliveryQuote === null) {
      const missing = collecting ? 'Choose the branch you will collect from.' : 'Drop a pin or write your area, so we can work out what delivery costs.';
      setFormError(delivery.quote.phase === 'error' ? delivery.quote.error : missing);
      return;
    }
    if (deliveryOn && !collecting && recipient.on && (recipient.name.trim() === '' || recipient.phone.trim() === '')) {
      setFormError('Please enter the name and mobile number of the person who will receive the order.');
      return;
    }
    try {
      if (isSignedIn && !collecting && (useNewAddress || !hasSavedAddresses)) {
        // What was delivered to is kept for next time, with its place on the map when there is one; an address already in the book is not added twice.
        const place = delivery.pin;
        const decision = saveDecision(savedAddresses, { street, city }, place);
        const where = place === null ? {} : { latitude: place.latitude, longitude: place.longitude };
        let label = 'Primary';
        if (hasSavedAddresses) label = place === null ? 'Delivery' : 'Pinned location';
        if (decision.kind === 'add') {
          const { customer: updated } = await addCustomerAddressAction(customer.id, {
            label,
            recipientName: customerName,
            recipientPhone: customerPhone,
            street,
            city,
            countyOrState,
            country,
            ...where,
            isDefault: !hasSavedAddresses,
          });
          setCustomer(updated);
        } else if (decision.kind === 'attach') {
          const { customer: updated } = await updateCustomerAddressAction(customer.id, decision.id, where);
          setCustomer(updated);
        }
      }
    } catch {
      // The address could not be saved to the account; the order itself does not depend on it.
    }
    // How the order gets to the customer: collected from the branch they chose, or delivered to the place they gave.
    let deliveryInput: DeliveryInput | null = null;
    if (deliveryOn && deliveryQuote !== null) {
      if (collecting) {
        deliveryInput = { method: 'pickup', pickupBranchId: delivery.pickup.chosen, pin: null, address: null, recipient: null, notes: null, expectedCharge: deliveryQuote.gross, slot: null };
      } else {
        deliveryInput = {
          method: deliveryQuote.method === 'pickup' ? 'own_fleet' : deliveryQuote.method,
          pickupBranchId: null,
          pin: delivery.pin,
          address: { county: countyOrState.trim() === '' ? null : countyOrState.trim(), town: city.trim() === '' ? null : city.trim(), area: area.trim() === '' ? null : area.trim() },
          recipient: recipient.on ? { name: recipient.name.trim(), phone: recipient.phone.trim() } : null,
          notes: notes.trim() === '' ? null : notes.trim(),
          expectedCharge: deliveryQuote.gross,
          slot: delivery.slots.chosen,
        };
      }
    }
    await onSubmit({
      customerName,
      customerEmail: email.email,
      customerPhone,
      ...(paymentUsesPhone(paymentMethod) && payPhone.trim() !== '' ? { paymentPhone: payPhone.trim() } : {}),
      buyerKraPin: orElse(buyerKraPin.trim(), undefined),
      // An order to be collected is addressed to the branch by the server; no address of the customer's goes with it.
      shippingAddress: collecting ? { street: '', city: '', countyOrState: '', country } : { street, city, countyOrState, country },
      paymentMethod,
      ...(couponCodes.length === 0 ? {} : { couponCodes }),
      ...(deliveryInput === null ? {} : { delivery: deliveryInput }),
    });
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-12" aria-busy={submitting}>
      <div className="space-y-8 lg:col-span-7">
        {shownError === null ? null : (
          <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3.5 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            {shownError}
          </div>
        )}

        <section aria-label="Your details" className="space-y-4">
          <SectionTitle number={1} icon={<User className="h-4 w-4" aria-hidden="true" />}>Your details</SectionTitle>
          {isSignedIn ? (
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-sm font-semibold text-fg-strong">{customerName}</p>
              <p className="mt-0.5 text-sm text-fg-muted">{customerEmail}</p>
              <p className="mt-0.5 font-mono text-sm text-fg">{customerPhone}</p>
              {has(customer.customerNumber) ? <p className="mt-1 font-mono text-xs text-fg-muted">{customer.customerNumber}</p> : null}
              <Field label="Tax PIN (optional)" className="mt-3">
                {(id) => <input id={id} value={buyerKraPin} onChange={(e) => setBuyerKraPin(e.target.value)} autoComplete="off" className={`${inputClass} font-mono uppercase`} placeholder="KRA PIN" />}
              </Field>
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-indigo-500/30 bg-indigo-500/5 p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white"><UserPlus className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-fg-strong">Faster checkout next time</p>
                    <p className="mt-1 text-sm text-fg-muted">Sign in to use your saved details, or create an account to keep your addresses and orders together. You can also check out as a guest below.</p>
                    <div className="mt-3 grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
                      <Link href="/register?callbackUrl=%2Fcheckout" className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white hover:bg-indigo-500"><UserPlus className="h-4 w-4" aria-hidden="true" />Create account</Link>
                      <Link href="/login?callbackUrl=%2Fcheckout" className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line-strong bg-surface-raised px-4 text-sm font-semibold text-fg-strong hover:bg-hover"><LogIn className="h-4 w-4" aria-hidden="true" />Sign in</Link>
                    </div>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Full name">
                  {(id) => <input id={id} value={customerName} onChange={(e) => setCustomerName(e.target.value)} required autoComplete="name" className={inputClass} placeholder="Full name" />}
                </Field>
                <Field label="Email (optional)" hint="For your receipt. You can leave this empty.">
                  {(id) => <input id={id} type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} autoComplete="email" className={inputClass} placeholder="you@example.com" />}
                </Field>
                <Field label="Mobile phone" className="sm:col-span-2" hint="Used for delivery updates and, if you choose it, the M-Pesa prompt.">
                  {(id) => <input id={id} type="tel" inputMode="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} required autoComplete="tel" className={`${inputClass} font-mono`} placeholder="07XX XXX XXX" />}
                </Field>
                <Field label="Tax PIN (optional)" className="sm:col-span-2">
                  {(id) => <input id={id} value={buyerKraPin} onChange={(e) => setBuyerKraPin(e.target.value)} autoComplete="off" className={`${inputClass} font-mono uppercase`} placeholder="KRA PIN" />}
                </Field>
              </div>
            </>
          )}
        </section>

        <section aria-label={collecting ? 'Collection' : 'Delivery address'} className="space-y-4">
          <SectionTitle number={2} icon={<MapPin className="h-4 w-4" aria-hidden="true" />}>{collecting ? 'Collection' : 'Delivery address'}</SectionTitle>
          {hasSavedAddresses && !collecting ? (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label="Your saved addresses">
              {savedAddresses.map((address) => {
                const selected = !useNewAddress && selectedAddressId === address.id;
                return (
                  <li key={address.id}>
                    <button
                      type="button"
                      onClick={() => pickSaved(address)}
                      aria-pressed={selected}
                      className={`flex min-h-11 w-full cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left text-sm transition-all ${selected ? 'border-indigo-500 bg-indigo-600/10' : 'border-line bg-surface hover:border-line-strong'}`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 font-semibold text-fg-strong">
                          <span className="truncate">{address.label}</span>
                          {address.isDefault ? <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-700 dark:text-emerald-400">Default</span> : null}
                        </span>
                        <span className="mt-0.5 block truncate text-fg-muted">{address.street}</span>
                        <span className="block text-xs text-fg-muted">{address.city}, {address.countyOrState}</span>
                      </span>
                      {selected ? <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white"><Check className="h-3 w-3" aria-hidden="true" /></span> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {isSignedIn && !collecting ? (
            <button
              type="button"
              onClick={() => {
                if (useNewAddress && hasSavedAddresses) {
                  pickSaved(savedAddresses.find((a) => a.id === selectedAddressId) ?? savedAddresses.find((a) => a.isDefault) ?? nth(savedAddresses, 0));
                  return;
                }
                setUseNewAddress(true);
                setSelectedAddressId(null);
                setTypedByHand(false);
                setStreet('');
                setCity('');
                setCountyOrState('');
                setArea('');
                setCountry(defaultCountry);
                // A new address is a new place: the one from the saved address is not carried over.
                delivery.setPin(null);
              }}
              aria-pressed={useNewAddress}
              className={`min-h-11 w-full cursor-pointer rounded-xl border px-3 py-2 text-left text-sm transition-colors ${useNewAddress ? 'border-indigo-500 bg-indigo-600/10' : 'border-line bg-surface hover:border-line-strong'}`}
            >
              {addressToggleLabel(hasSavedAddresses, useNewAddress)}
            </button>
          ) : null}
          {showAddressFields && !collecting ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Street, building or office" className="sm:col-span-2">
                {(id) => <input id={id} value={street} onChange={(e) => { setStreet(e.target.value); setTypedByHand(true); }} required autoComplete="street-address" className={inputClass} placeholder="Street address" />}
              </Field>
              <Field label="City or town">
                {(id) => <input id={id} value={city} onChange={(e) => { setCity(e.target.value); setTypedByHand(true); }} required autoComplete="address-level2" className={inputClass} placeholder="City" />}
              </Field>
              <Field label="County or region">
                {(id) => <input id={id} value={countyOrState} onChange={(e) => { setCountyOrState(e.target.value); setTypedByHand(true); }} autoComplete="address-level1" className={inputClass} placeholder="Region" />}
              </Field>
              <Field label="Estate or area (optional)" className="sm:col-span-2" hint="Helps us find your delivery zone.">
                {(id) => <input id={id} value={area} onChange={(e) => { setArea(e.target.value); setTypedByHand(true); }} autoComplete="address-level3" className={inputClass} placeholder="Estate, neighbourhood or area" />}
              </Field>
              <Field label="Country" className="sm:col-span-2">
                {(id) => <input id={id} value={country} onChange={(e) => setCountry(e.target.value)} autoComplete="country-name" className={inputClass} />}
              </Field>
            </div>
          ) : null}
          <DeliverySection
            delivery={delivery}
            recipient={recipient}
            onRecipient={setRecipient}
            notes={notes}
            onNotes={setNotes}
            onUseNamed={() => {
              const place = delivery.named;
              if (place === null) return;
              setTypedByHand(false);
              setUseNewAddress(true);
              setSelectedAddressId(null);
              fillFrom(place);
            }}
          />
        </section>

        <section aria-label="Payment method" className="space-y-3">
          <SectionTitle number={3} icon={<CreditCard className="h-4 w-4" aria-hidden="true" />}>Payment method</SectionTitle>
          {paymentBody}
          {paymentUsesPhone(paymentMethod) ? <PayFromField value={payPhone} contactPhone={customerPhone} onChange={setPayPhone} label={`${payLabel ?? 'Mobile'} number to pay from`} /> : null}
        </section>
      </div>

      <aside aria-label="Order summary" className="space-y-5 self-start rounded-xl border border-line bg-surface p-4 sm:p-5 lg:sticky lg:top-24 lg:col-span-5">
        <h2 className="border-b border-line pb-2 text-base font-bold text-fg-strong">Order review ({lines.length + packages.length} {lines.length + packages.length === 1 ? 'item' : 'items'})</h2>
        <PackagingOptions />
        <PromoCode codes={couponCodes} onCodes={setCouponCodes} basket={basket} />
        <OrderSummary lines={lines} packages={packages} basket={basket} collecting={collecting} delivery={deliveryQuote === null ? null : { gross: deliveryQuote.gross, net: deliveryQuote.net, tax: deliveryQuote.tax, branchName: deliveryQuote.branchName }} />
        <button
          type="submit"
          disabled={submitting || providers === null || codeProblem || (deliveryOn && delivery.quote.phase === 'loading')}
          className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-600/20 transition-all hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden="true" />
              Placing your order…
            </>
          ) : (
            <>
              {payingOnDelivery ? 'Place my order' : `Pay ${money(payable)}`}
              {has(payLabel) && !payingOnDelivery ? ` with ${payLabel}` : ''}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </>
          )}
        </button>
        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-fg-muted"><Lock className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />Secure checkout</p>
      </aside>
    </form>
  );
}

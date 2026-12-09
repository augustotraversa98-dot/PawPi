// What the payer reads on the checkout page (MercadoPago / Binance Pay) for a PawPi order. Payers are in
// Argentina, so the label is Spanish — before this they saw the raw enum: "PawPi adoption_fee #123".
// order.kind is one of 0029's booking | product | adoption_fee | donation | subscription.
const KIND_ES = {
  booking: 'Turno',
  product: 'Compra',
  adoption_fee: 'Adopción',
  donation: 'Donación',
  subscription: 'Suscripción',
};

/** Pure: "Turno", "Adopción"… — an unknown kind reads as a generic "Pedido", never the raw value. */
export function orderKindLabel(kind) {
  return KIND_ES[kind] ?? 'Pedido';
}

/** Pure: the checkout item title, e.g. "PawPi · Turno #7". */
export function orderTitle(order) {
  return `PawPi · ${orderKindLabel(order?.kind)} #${order?.id}`;
}

/** Same text without accents, for rails that only document plain ASCII (Binance Pay goods fields). */
export const asciiOnly = (text) => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/·/g, '-');

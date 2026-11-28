// Who may use Smart Entry. The ONE server-side place Pro gating will go: every Smart Entry route asks this.
//
// Today: everyone, while the switch is on. No purchase path exists, so there is no plan to check, no upgrade card and no
// in-app purchase.
//
// TODO(pro-entitlement): when PawPi Pro exists, check the caller's entitlement (and any free uses per month, a decision still
// open) here, and keep the answer server-side.

import { isSmartEntryEnabled } from "./config";

export async function canUseSmartEntry(userId) {
  if (userId === null || userId === undefined) return false;
  return isSmartEntryEnabled();
}

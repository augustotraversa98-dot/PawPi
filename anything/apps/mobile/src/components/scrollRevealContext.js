import { createContext } from "react";

/**
 * `reveal(node)` from the nearest KeyboardAwareScrollView: scrolls just enough to bring `node` (a
 * host view) fully into the visible part of the scroll view (above the keyboard when it is up).
 * Used by inline pickers (iOS calendar / time wheel) that open BELOW their field and otherwise
 * landed off-screen at the bottom of a form. Null outside a KeyboardAwareScrollView.
 *
 * Its own module (not exported from KeyboardAwareScrollView) so tests that mock the scroll view
 * still give DateField / TimeField a real context.
 */
export const ScrollRevealContext = createContext(null);

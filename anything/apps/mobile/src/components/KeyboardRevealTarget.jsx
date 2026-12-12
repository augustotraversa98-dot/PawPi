import React, { useContext, useEffect, useRef } from "react";
import { Keyboard, View } from "react-native";
import { ScrollRevealContext } from "./scrollRevealContext";

// Wait for the keyboard padding of the surrounding KeyboardAwareScrollView to be committed (it is
// set on the same keyboard event) before measuring.
export const REVEAL_DELAY_MS = 250;

/**
 * Keeps its children (a form's main button) in view when the keyboard comes up. The surrounding
 * KeyboardAwareScrollView only scrolls the FOCUSED FIELD above the keyboard, so a button right
 * under a text box stayed hidden and the user had to close the keyboard to submit (QA 2026-12-12
 * R2-05: Carga rápida "Revisar"). Never scrolls the top of the target out of view, so the field
 * above it stays visible as far as the space allows. Outside a KeyboardAwareScrollView it renders
 * its children and does nothing else.
 */
export default function KeyboardRevealTarget({ children, style, testID }) {
  const scrollReveal = useContext(ScrollRevealContext);
  const nodeRef = useRef(null);

  useEffect(() => {
    if (!scrollReveal?.reveal) return undefined;
    let timer = null;
    const subscription = Keyboard.addListener("keyboardDidShow", () => {
      if (timer != null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        scrollReveal.reveal(nodeRef.current);
      }, REVEAL_DELAY_MS);
    });
    return () => {
      if (timer != null) clearTimeout(timer);
      subscription.remove();
    };
  }, [scrollReveal]);

  return (
    <View ref={nodeRef} collapsable={false} style={style} testID={testID}>
      {children}
    </View>
  );
}

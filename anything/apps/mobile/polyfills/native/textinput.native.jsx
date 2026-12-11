import React from 'react';
import flattenStyle from 'react-native/Libraries/StyleSheet/flattenStyle';
import RNTextInput from 'react-native/Libraries/Components/TextInput/TextInput';

// A single-line TextInput with a fixed lineHeight clips descenders on iOS (the bottom of the "q" in
// "Periquito", the bottom of large digits) and sits off-centre on Android. Most inputs take a type
// style (TYPE.title, TYPE.body…) that carries a lineHeight meant for Text, so drop it here, once, for
// every single-line field in the app and let the platform size the line to the font. Multiline
// fields keep it: there it spaces the lines and does not clip.
export function singleLineInputStyle(style, multiline) {
  if (multiline || !style) return style;
  const flat = flattenStyle(style);
  if (!flat || flat.lineHeight == null) return style;
  const { lineHeight: _lineHeight, ...rest } = flat;
  return rest;
}

const TextInput = React.forwardRef((props, ref) => {
  return (
    <RNTextInput
      ref={ref}
      placeholderTextColor={props.placeholderTextColor || 'black'}
      {...props}
      style={singleLineInputStyle(props.style, props.multiline)}
    />
  );
});

TextInput.displayName = 'TextInput';

// The wrapper must keep React Native's static API. `TextInput.State.currentlyFocusedInput()` is how
// KeyboardAwareScrollView finds the field to scroll above the keyboard; without this line it was
// `undefined` in the app (never in jest, which does not apply this Metro alias), the lookup threw
// inside a try/catch, and no focused field was ever scrolled into view on a device.
TextInput.State = RNTextInput.State;

export default TextInput;

import React, { useEffect, useRef, useState } from "react";
import { TextInput as NativeTextInput } from "react-native";

type Props = Omit<React.ComponentProps<typeof NativeTextInput>, "value"> & {
  value: string;
};

/**
 * iOS overwrites an in-progress IME composition with whatever `value` holds, so a
 * controlled field either commits the pinyin buffer ahead of the hanzi standing for it
 * or makes the candidate untappable. The native field keeps authority while it is
 * focused, and only takes text from the parent once the user is done with it — which is
 * also when programmatic edits (clears, prefills) actually happen.
 */
export function ImeTextInput({ value, onChangeText, onFocus, onBlur, editable, ...rest }: Props) {
  const [text, setText] = useState(value);
  const focused = useRef(false);

  useEffect(() => {
    // A disabled field cannot be composed in, so its parent text is authoritative.
    if (!focused.current || editable === false) setText(value);
  }, [value, editable]);

  return (
    <NativeTextInput
      {...rest}
      editable={editable}
      value={text}
      onChangeText={(t) => {
        setText(t);
        onChangeText?.(t);
      }}
      onFocus={(e) => {
        focused.current = true;
        onFocus?.(e);
      }}
      onBlur={(e) => {
        focused.current = false;
        onBlur?.(e);
      }}
    />
  );
}

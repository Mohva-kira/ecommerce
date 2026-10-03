/**
 * Text input. `rounded-xl` per ui-context.md, on a glass surface.
 *
 * `hasError` is a prop rather than derived from `errorMessage` being present, because a
 * field can be invalid before there is anything useful to say about it (an empty
 * required field on submit), and code-standards.md asks for the error state to be
 * explicit.
 */
import { forwardRef } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { TextInputProps } from 'react-native';
import { colors } from '@/theme/tokens';

export interface InputProps
  extends Pick<
    TextInputProps,
    | 'value'
    | 'onChangeText'
    | 'placeholder'
    | 'keyboardType'
    | 'autoCapitalize'
    | 'autoCorrect'
    | 'autoFocus'
    | 'maxLength'
    | 'secureTextEntry'
    | 'editable'
    | 'onSubmitEditing'
    | 'returnKeyType'
    | 'textContentType'
    | 'onBlur'
  > {
  label?: string;
  hasError?: boolean;
  errorMessage?: string;
  helperText?: string;
  /** Monospace rendering, for references and codes (ui-context.md typography). */
  mono?: boolean;
  /** Centers the text, for OTP and PIN entry. */
  centered?: boolean;
  className?: string;
  testID?: string;
}

export const Input = forwardRef<TextInput, InputProps>(function Input(
  {
    label,
    hasError = false,
    errorMessage,
    helperText,
    mono = false,
    centered = false,
    className = '',
    testID,
    ...textInputProps
  },
  ref,
): React.JSX.Element {
  return (
    <View className={`w-full ${className}`}>
      {label !== undefined ? (
        <Text className="mb-2 font-body-medium text-sm text-text-muted">{label}</Text>
      ) : null}

      <View
        className={`h-14 justify-center rounded-xl border bg-glass-surface px-4 ${
          hasError ? 'border-state-error' : 'border-border-glass'
        }`}
      >
        <TextInput
          ref={ref}
          testID={testID}
          // placeholderTextColor is a native prop with no class-name equivalent.
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.accentPrimary}
          accessibilityLabel={label}
          className={`${mono ? 'font-mono' : 'font-body'} text-base text-text-primary ${
            centered ? 'text-center' : ''
          }`}
          {...textInputProps}
        />
      </View>

      {hasError && errorMessage !== undefined ? (
        <Text className="mt-2 font-body text-xs text-state-error">{errorMessage}</Text>
      ) : helperText !== undefined ? (
        <Text className="mt-2 font-body text-xs text-text-muted">{helperText}</Text>
      ) : null}
    </View>
  );
});

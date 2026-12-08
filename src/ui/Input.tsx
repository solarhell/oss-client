import { Text, View, type JSX, type ViewStyle } from "nsh";
import { Input as BaseInput } from "nsh/base";
import { colors, focusRing, radius } from "../theme";
import { Icon } from "./Icon";

export function Input(props: {
  value: string;
  onChangeText: (val: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  password?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  mono?: boolean;
  autoFocus?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}) {
  return (
    <BaseInput
      testID={props.testID}
      value={props.value}
      onChange={(e) => props.onChangeText(e.value)}
      onSubmit={() => props.onSubmit?.()}
      placeholder={props.placeholder}
      masked={props.password}
      readonly={props.disabled}
      autoFocus={props.autoFocus}
      accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
      class="h-[30px] rounded-(--radius-control) border bg-field px-2.5 text-[13px] text-foreground placeholder:text-faint"
      style={[
        {
          borderColor: props.invalid ? colors.danger : colors.fieldBorder,
          borderRadius: radius.control,
          fontFamily: props.mono ? "monospace" : undefined,
        },
        props.disabled ? { opacity: 0.55 } : null,
        props.style ?? null,
      ]}
      focusStyle={{
        borderWidth: 2,
        borderColor: props.invalid ? colors.danger : colors.accent,
      }}
      focusVisibleStyle={focusRing()}
    />
  );
}

export function SearchInput(props: {
  value: string;
  onChangeText: (val: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}) {
  return (
    <View
      class="flex-row items-center gap-1.5 rounded-(--radius-control) border bg-field px-2.5"
      style={[
        {
          height: 28,
          borderColor: colors.fieldBorder,
          borderRadius: radius.control,
        },
        props.style ?? null,
      ]}
    >
      <Icon name="search" size={14} tint={colors.faint} />
      <BaseInput
        testID={props.testID}
        value={props.value}
        onChange={(e) => props.onChangeText(e.value)}
        onSubmit={() => props.onSubmit?.()}
        placeholder={props.placeholder}
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
        class="flex-1 text-[13px] text-foreground placeholder:text-faint"
        style={{ height: 26 }}
      />
    </View>
  );
}

export function Field(props: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  return (
    <View style={[{ gap: 5 }, props.style ?? null]}>
      <View class="flex-row items-center gap-1">
        <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{props.label}</Text>
        {props.required ? <Text style={{ fontSize: 12, color: colors.danger }}>*</Text> : null}
      </View>
      {props.children}
      {props.error ? (
        <Text style={{ fontSize: 11, color: colors.danger }}>{props.error}</Text>
      ) : props.hint ? (
        <Text style={{ fontSize: 11, color: colors.muted }}>{props.hint}</Text>
      ) : null}
    </View>
  );
}

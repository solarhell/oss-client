import { Text, View, type ViewStyle } from "nsh";
import {
  Checkbox as BaseCheckbox,
  Select as BaseSelect,
  Slider as BaseSlider,
  Switch as BaseSwitch,
  type SelectItem,
} from "nsh/base";
import { alpha, colors, finish, focusRing, hovered, radius } from "../theme";
import { Icon } from "./Icon";

export type SelectOption = SelectItem;

export function Select(props: {
  items: SelectOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  searchable?: boolean;
  cleanable?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}) {
  const selectedTitle = () =>
    props.items.find((it) => it.value === props.value)?.title ?? props.placeholder ?? "";

  return (
    <BaseSelect
      testID={props.testID}
      items={props.items}
      value={props.value}
      onChange={(e) => props.onChange(e.value)}
      placeholder={props.placeholder}
      searchable={props.searchable}
      cleanable={props.cleanable}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
      popupClass="min-w-[160px] rounded-(--radius) border border-border bg-popover p-1.5 shadow-lg"
      popupStartingClass="opacity-0 scale-97"
      itemClass="group rounded-[6px] px-2.5 py-1.5 hover:bg-hover focus:bg-brand-tint selected:bg-brand-tint"
      searchClass="mb-1 h-[28px] rounded-[6px] border border-input bg-field px-2 text-[12px] text-foreground placeholder:text-faint"
      trigger={
        <View
          class="flex-row items-center justify-between gap-2 rounded-(--radius-control) border px-2.5"
          style={[
            {
              height: 30,
              borderRadius: radius.control,
              borderWidth: 1,
              ...finish.raised,
            },
            props.disabled ? { opacity: 0.55 } : null,
            props.style ?? null,
          ]}
          hoverStyle={finish.hover}
          focusVisibleStyle={focusRing()}
        >
          <Text
            style={{
              flex: 1,
              fontSize: 13,
              color: props.value ? colors.text : colors.muted,
              numberOfLines: 1,
            }}
          >
            {selectedTitle()}
          </Text>
          <Icon name="chevron-down" size={13} tint={colors.muted} />
        </View>
      }
      renderItem={(entry) => (
        <View class="flex-row items-center justify-between gap-2">
          <Text
            style={{
              fontSize: 13,
              fontWeight: entry.value === props.value ? "500" : "400",
              color: colors.text,
              numberOfLines: 1,
            }}
          >
            {entry.title}
          </Text>
          {entry.value === props.value ? <Icon name="check" size={13} tint={colors.accent} /> : null}
        </View>
      )}
    />
  );
}

export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}) {
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      onChange={(e) => props.onChange(e.checked)}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class={`flex-row items-center gap-2 ${props.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
      style={props.style}
      trackClass="h-[20px] w-[36px] rounded-full border p-[2px] transition-colors duration-150"
      trackStyle={
        props.checked
          ? { backgroundColor: colors.primary, borderColor: colors.primary }
          : { backgroundColor: colors.track, ...finish.track }
      }
      thumbClass="h-[14px] w-[14px] rounded-full transition-transform duration-150 checked:translate-x-[16px]"
      thumbStyle={props.checked ? finish.knobOn : finish.knob}
    >
      {props.label ? <Text style={{ fontSize: 13, color: colors.text }}>{props.label}</Text> : undefined}
    </BaseSwitch>
  );
}

export function Checkbox(props: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}) {
  const filled = () => props.checked || props.indeterminate;
  return (
    <BaseCheckbox
      testID={props.testID}
      checked={props.checked}
      indeterminate={props.indeterminate}
      disabled={props.disabled}
      onChange={(e) => props.onChange(e.checked)}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class={`flex-row items-center gap-2 ${props.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
      style={props.style}
      indicatorClass="h-[16px] w-[16px] items-center justify-center rounded-[4px] border transition-colors duration-150"
      indicatorStyle={
        filled()
          ? { backgroundColor: colors.primary, borderColor: colors.primary }
          : { backgroundColor: colors.field, borderColor: colors.fieldBorder }
      }
      indicator={
        props.indeterminate ? (
          <View style={{ width: 8, height: 2, borderRadius: 1, backgroundColor: colors.onPrimary }} />
        ) : props.checked ? (
          <Icon name="check" size={12} tint={colors.onPrimary} weight={2.1} />
        ) : undefined
      }
    >
      {props.label ? <Text style={{ fontSize: 13, color: colors.text }}>{props.label}</Text> : undefined}
    </BaseCheckbox>
  );
}

export function Slider(props: {
  value: number | [number, number];
  min?: number;
  max?: number;
  step?: number;
  onChange: (val: number | [number, number]) => void;
  label?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: ViewStyle;
}) {
  return (
    <BaseSlider
      value={props.value}
      min={props.min ?? 0}
      max={props.max ?? 100}
      step={props.step ?? 1}
      disabled={props.disabled}
      onChange={(e) => props.onChange(e.value)}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      style={props.style}
      trackClass="h-5 justify-center px-[7px] cursor-pointer disabled:opacity-50"
      indicatorClass="h-1.5 rounded-full"
      indicatorStyle={{
        backgroundColor: colors.track,
        boxShadow: `inset 0 0 0 1px ${finish.track.borderColor}, ${finish.track.boxShadow}`,
      }}
      rangeClass="rounded-full"
      rangeStyle={{
        backgroundImage: finish.fill.backgroundImage,
        borderWidth: 1,
        borderColor: finish.fill.borderColor,
      }}
      thumbClass="rounded-full hover:brightness-105 focus-visible:outline-3 focus-visible:outline-ring/40"
      thumbStyle={{ width: 14, height: 14, borderWidth: 1, ...finish.knob }}
    >
      {props.label ? (
        <Text style={{ fontSize: 11, color: alpha(colors.text, 0.7), fontVariant: ["tabular-nums"] }}>
          {props.label}
        </Text>
      ) : undefined}
    </BaseSlider>
  );
}
